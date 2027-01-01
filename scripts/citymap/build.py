"""Builds the Singapore city map the app serves from apps/app/public/city/v1.

Run by hand when the map data changes; the output is committed, so deploys never run this.

    pip install numpy pillow shapely
    python3 scripts/citymap/build.py <folder with buildings_3d.gpkg and roads.gpkg> <NationalMapPolygon.geojson>

Sources:
- Buildings and streets: OpenStreetMap (ODbL), as packaged in github.com/QHS2020/assets_uam4dtrafficflow, commit 458e8c5,
  folder singapore/.
- Coast, inland water and runways: the Singapore Land Authority's National Map Polygon, from
  https://data.gov.sg/datasets/d_29f066d67df3eae91df8a42f443863c8/view (Singapore Open Data Licence).

Tile format (gzip, little endian), one file per square kilometre of Singapore, or of Johor where there are streets:
    "ZCT1", u16 buildings, u16 roads, u16 land polygons
    building: u16 height dm, u16 base dm, u8 kind (0 block, 1 pitched roof, 2 Sultan Mosque, 4 flat paving), u8 n, n points
    road:     u8 width dm, u8 n, n points
    land:     u8 rings, then per ring u16 n, n points (first ring is the outline, the rest are holes)
    point:    i16 x, i16 z in steps of 20 cm; the first from the tile's centre, the rest from the point before

flat.json is for the flat map: the whole country drawn simply, for when it's zoomed out, and every street's name.
    land [polygon [ring [x, z, x, z...]]], roads [[width, [x, z...]]], labels [[name, x, z, angle, length, rank]], in metres
"""
import gzip, json, math, os, random, shutil, sqlite3, struct, sys
from collections import defaultdict

import numpy as np
import shapely
from PIL import Image, ImageDraw, ImageFilter
from shapely.geometry import LineString, Polygon, box, shape
from shapely.ops import linemerge, unary_union
from shapely.prepared import prep
from shapely.strtree import STRtree

SRC = sys.argv[1]
OUT = os.path.join(os.path.dirname(__file__), '../../apps/app/public/city/v1')
LNG0, LAT0 = 103.83, 1.335  # must match packages/city/src/tile.ts
KX, KY = 111320 * math.cos(math.radians(LAT0)), 110574
TILE, STEP = 1000, 0.2  # metres
HALF_X, HALF_Z = 32000, 20000  # what the overview picture covers
xy = lambda p: ((p[0] - LNG0) * KX, -(p[1] - LAT0) * KY)

WIDTH = {'motorway': 13, 'trunk': 12, 'primary': 12, 'secondary': 10, 'tertiary': 8.5, 'residential': 6.5, 'unclassified': 6.5, 'living_street': 5,
         'motorway_link': 7, 'trunk_link': 7, 'primary_link': 6, 'secondary_link': 6, 'tertiary_link': 6}
# Heights missing from the data, for buildings people know.
KNOWN = {'Duo Tower': 186, 'Parkview Square': 144, 'The Concourse Office Tower': 175, 'The Concourse': 22, 'Golden Mile Complex': 60, 'Golden Mile Tower': 78,
         'Bugis Junction Tower': 70, 'Masjid Sultan': 13, 'Duo Galleria': 14, 'Guoco Midtown Office Tower': 140, 'Raffles Hospital': 55, 'The Gateway East': 150,
         'The Gateway West': 150, 'Shaw Tower': 120, 'South Beach Tower': 150, 'Swissotel The Stamford': 226, 'JW Marriott Hotel Singapore South Beach': 190}
HOUSES = ('house', 'terrace', 'semidetached_house', 'detached', 'bungalow')


def rings(blob):
    """Rings of a GeoPackage geometry: a list of polygons, each a list of rings; a line is one polygon of one ring."""
    env = [0, 32, 48, 48, 64][(blob[3] >> 1) & 7]
    pos = 8 + env

    def read(pos):
        e = '<' if blob[pos] else '>'
        kind = struct.unpack_from(e + 'I', blob, pos + 1)[0]
        dims = 2 + (1 if kind // 1000 in (1, 2) else 2 if kind // 1000 == 3 else 0)
        kind %= 1000
        pos += 5

        def line(pos):
            n = struct.unpack_from(e + 'I', blob, pos)[0]
            v = struct.unpack_from(f'{e}{n * dims}d', blob, pos + 4)
            return [(v[i], v[i + 1]) for i in range(0, n * dims, dims)], pos + 4 + n * dims * 8
        if kind == 2:
            q, pos = line(pos)
            return [[q]], pos
        count = struct.unpack_from(e + 'I', blob, pos)[0]
        pos += 4
        if kind == 3:
            out = []
            for _ in range(count):
                q, pos = line(pos)
                out.append(q)
            return [out], pos
        out = []
        for _ in range(count):
            g, pos = read(pos)
            out += g
        return out, pos
    return read(pos)[0]


def guessed_height(rng, area, kind, x, z):
    """A plausible height where the data has none: low houses, HDB slabs, shophouses in the centre."""
    central = math.hypot(x - 3100, z - 3700) < 3000
    if kind in HOUSES:
        return rng.choice([8, 9, 10, 11])
    if central:
        return rng.choice([8.5, 9.5, 10, 11, 12.5]) if area < 330 else rng.uniform(12, 21) if area < 900 else rng.choice([18, 24, 32, 40, 14]) if area < 2600 else rng.choice([14, 18, 22, 28])
    return rng.choice([7, 8.5, 10]) if area < 260 else rng.choice([12, 30, 36]) if area < 520 else rng.choice([30, 33, 36, 42]) if area < 2600 else rng.choice([12, 15, 18])


def national_map():
    """Land with its inland water cut out, and the airports' runways, in metres."""
    layers, home = defaultdict(list), []
    for f in json.load(open(sys.argv[2]))['features']:
        if f['geometry']:
            layers[f['properties']['FOLDERPATH'].split('/')[-1]].append(shapely.transform(shape(f['geometry']), lambda q: (q - [LNG0, LAT0]) * [KX, -KY]).buffer(0))
            if 'Coastal' in f['properties']['FOLDERPATH'] and 'JOHOR' not in (f['properties']['NAME'] or ''):
                home.append(layers['Coastal_Outlines'][-1])
    land = unary_union([g.buffer(0.5) for g in layers['Coastal_Outlines']]).difference(unary_union(layers['Hydrographic']))
    return land.simplify(1.5).buffer(0), unary_union(layers['Airport_Runway']), unary_union(home)


def load_buildings():
    out = []
    for i, (g, h, src, name, kind) in enumerate(sqlite3.connect(f'{SRC}/buildings_3d.gpkg').execute('select geom,height_m,height_source,name,building from buildings order by osm_id')):
        for poly in rings(g):
            p = Polygon([xy(q) for q in poly[0]]).buffer(0)
            if p.is_empty:
                continue
            if p.geom_type != 'Polygon':
                p = max(p.geoms, key=lambda k: k.area)
            if p.area < 22:
                continue
            c, rng, base = p.centroid, random.Random(i), 0
            guessed = 'fill' in src
            if name in KNOWN:
                h = KNOWN[name]
            elif guessed:
                h = guessed_height(rng, p.area, kind, c.x, c.y)
            if name == 'SkyPark':
                base, h = 192, 203
            q = p.simplify(0.6)
            if q.is_empty or q.geom_type != 'Polygon' or len(q.exterior.coords) > 250:
                continue
            pts = list(q.exterior.coords)[:-1]
            if q.exterior.is_ccw:
                pts.reverse()
            style = 2 if name == 'Masjid Sultan' else 1 if len(pts) == 4 and h < 14 and p.area < 420 and guessed else 0
            out.append((c.x, c.y, max(3.5, h), base, style, pts, q))
    return out


def load_roads(land):
    out, dry = [], prep(land)
    for g, kind, name in sqlite3.connect(f'{SRC}/roads.gpkg').execute('select geom,highway,name from roads order by osm_id'):
        for poly in rings(g):
            line = LineString([xy(q) for q in poly[0]]).simplify(0.8)
            # Expressway tunnels under the sea would look like bridges; the data does not mark tunnels.
            name = name or ''
            if 'Marina Coastal' in name or ('Paya Lebar Expressway' in name and line.centroid.y > (LAT0 - 1.36) * KY):
                continue
            if kind == 'motorway_link' and not name and not dry.contains(line):
                line = line.intersection(land)
            for part in getattr(line, 'geoms', [line]):
                if part.geom_type == 'LineString' and part.length > 2:
                    out.append((WIDTH.get(kind, 6), kind, part, name))
    return out


def points(pts, cx, cz):
    out, px, pz = b'', 0, 0
    for x, z in pts:
        x, z = round((x - cx) / STEP), round((z - cz) / STEP)
        out += struct.pack('<hh', x - px, z - pz)
        px, pz = x, z
    return out


def write_tiles(buildings, roads, land, runways, home):
    tiles = defaultdict(lambda: ([], []))
    key = lambda x, z: (math.floor(x / TILE), math.floor(z / TILE))
    for b in buildings:
        tiles[key(b[0], b[1])][0].append(b)
    for r in roads:
        x0, z0, x1, z1 = r[2].bounds
        for i in range(math.floor(x0 / TILE), math.floor(x1 / TILE) + 1):
            for j in range(math.floor(z0 / TILE), math.floor(z1 / TILE) + 1):
                cut = r[2].intersection(box(i * TILE - 1, j * TILE - 1, (i + 1) * TILE + 1, (j + 1) * TILE + 1))
                for part in getattr(cut, 'geoms', [cut]):
                    if part.geom_type == 'LineString' and part.length > 2:
                        tiles[(i, j)][1].append((r[0], list(part.coords)))
    x0, z0, x1, z1 = home.bounds
    for i in range(math.floor(x0 / TILE), math.floor(x1 / TILE) + 1):  # forest and islands with no streets
        for j in range(math.floor(z0 / TILE), math.floor(z1 / TILE) + 1):
            if home.intersection(box(i * TILE, j * TILE, (i + 1) * TILE, (j + 1) * TILE)).area > 2000:
                tiles[(i, j)]
    names, total, largest = [], 0, 0
    for (i, j), (bs, rs) in sorted(tiles.items()):
        cx, cz, square = (i + .5) * TILE, (j + .5) * TILE, box(i * TILE, j * TILE, (i + 1) * TILE, (j + 1) * TILE)
        ground = land.intersection(square)
        polys = [g for g in getattr(ground, 'geoms', [ground]) if g.geom_type == 'Polygon' and g.area > 200]
        if len(bs) + len(rs) + len(polys) == 0:
            continue
        body, nr = b'', 0
        for _, _, h, base, style, pts, _ in bs:
            body += struct.pack('<HHBB', round(h * 10), round(base * 10), style, len(pts)) + points(pts, cx, cz)
        paved = runways.intersection(square)
        paved = [list(g.simplify(1).exterior.coords)[:-1] for g in getattr(paved, 'geoms', [paved]) if g.geom_type == 'Polygon' and g.area > 100]
        paved = [q for q in paved if len(q) <= 250]
        for pts in paved:
            body += struct.pack('<HHBB', 0, 0, 4, len(pts)) + points(pts, cx, cz)
        for w, pts in rs:
            for k in range(0, len(pts) - 1, 250):
                s = pts[k:k + 251]
                body += struct.pack('<BB', round(w * 10), len(s)) + points(s, cx, cz)
                nr += 1
        for g in polys:
            rr = [g.exterior, *[q for q in g.interiors if Polygon(q).area > 150]]
            body += struct.pack('<B', len(rr))
            for q in rr:
                pts = list(q.coords)[:-1]
                body += struct.pack('<H', len(pts)) + points(pts, cx, cz)
        data = gzip.compress(b'ZCT1' + struct.pack('<HHH', len(bs) + len(paved), nr, len(polys)) + body, 9, mtime=0)
        # Not named .gz: some servers would then unpack it on the way, and the app unpacks it itself.
        open(f'{OUT}/{i}_{j}.zct', 'wb').write(data)
        names.append(f'{i}_{j}')
        total, largest = total + len(data), max(largest, len(data))
    print(len(names), 'tiles', round(total / 1e6, 2), 'MB, largest', largest // 1024, 'KB')
    return names


def overview(buildings, roads, land, runways, night, scale=0.08):
    """The whole island as one picture, for when the camera is far out. The sea is see-through."""
    w, h = int(2 * HALF_X * scale), int(2 * HALF_Z * scale)
    at = lambda pts: [((x + HALF_X) * scale, (z + HALF_Z) * scale) for x, z in pts]
    rng = np.random.default_rng(2)
    noise = lambda k: np.array(Image.fromarray((rng.random((h // k + 2, w // k + 2)) * 255).astype('uint8')).resize((w, h), Image.BICUBIC), 'float32')[..., None] / 255
    f = .6 * noise(24) + .4 * noise(6)
    lo, hi = (np.array([24, 36, 27]), np.array([36, 50, 37])) if night else (np.array([66, 98, 48]), np.array([106, 138, 76]))
    col = lo * (1 - f) + hi * f
    built = Image.new('L', (w, h))
    d = ImageDraw.Draw(built)
    for b in buildings:
        d.polygon(at(b[5]), fill=255)
    near = np.clip(np.array(built.filter(ImageFilter.GaussianBlur(4)), 'float32')[..., None] / 255 * 2.2, 0, .8)
    col = col * (1 - near) + np.array([46, 45, 50] if night else [176, 170, 158]) * near
    im = Image.fromarray(col.clip(0, 255).astype('uint8'))
    d = ImageDraw.Draw(im)
    for g in getattr(runways, 'geoms', [runways]):
        d.polygon(at(g.exterior.coords), fill=(52, 52, 58) if night else (158, 156, 152))
    big = lambda k: k.startswith(('motorway', 'trunk', 'primary'))
    if not night:
        r = random.Random(1)
        for b in buildings:
            t = r.choice([(206, 200, 190), (188, 176, 164), (170, 120, 96), (216, 210, 200)])
            d.polygon(at(b[5]), fill=t)
        for _, k, line, _ in sorted(roads, key=lambda q: big(q[1])):
            d.line(at(line.coords), fill=(232, 226, 212) if big(k) else (150, 148, 144), width=3 if big(k) else 1)
    else:
        glow = np.array(im, 'float32')
        for width, blur, power, only in ((6, 5, .7, False), (2, .8, .8, False), (3, .7, 1.3, True)):
            t = Image.new('L', (w, h))
            d = ImageDraw.Draw(t)
            for _, k, line, _ in roads:
                if not only or big(k):
                    d.line(at(line.coords), fill=255 if big(k) else 130, width=width)
            glow += np.array(t.filter(ImageFilter.GaussianBlur(blur)), 'float32')[..., None] / 255 * np.array([255, 178, 106]) * power * .42
        im = Image.fromarray((255 * (1 - np.exp(-glow / 255 * 1.25))).clip(0, 255).astype('uint8'))
    mask = Image.new('L', (w * 2, h * 2))
    d = ImageDraw.Draw(mask)
    for g in getattr(land, 'geoms', [land]):
        d.polygon([(x * 2, z * 2) for x, z in at(g.exterior.coords)], fill=255)
        for q in g.interiors:
            d.polygon([(x * 2, z * 2) for x, z in at(q.coords)], fill=0)
    im.putalpha(mask.resize((w, h), Image.BOX))
    im.resize((3072, 1920), Image.LANCZOS).save(f'{OUT}/{"night" if night else "day"}.webp', quality=68, alpha_quality=70, method=6)


RANK = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary']


def flat(roads, land):
    """What the flat map needs beyond the tiles. A name sits at the middle of each stretch, along the street."""
    ints = lambda pts: [round(v) for q in pts for v in q]
    out = {'land': [], 'roads': [], 'labels': []}
    far = land.simplify(18)
    for g in getattr(far, 'geoms', [far]):
        if g.area > 8000:
            out['land'].append([ints(list(q.coords)[:-1]) for q in [g.exterior, *[h for h in g.interiors if Polygon(h).area > 12000]]])
    named, big = defaultdict(list), defaultdict(list)
    for w, kind, line, name in roads:
        if name:
            named[(name, RANK.index(kind) if kind in RANK else 5)].append(line)
        if kind in RANK[:4]:
            big[w].append(line)
    for w, lines in sorted(big.items()):
        for line in getattr(linemerge(lines), 'geoms', [linemerge(lines)]):
            if line.length > 60:
                out['roads'].append([w, ints(line.simplify(12).coords)])
    for (name, rank), lines in sorted(named.items()):
        for line in getattr(linemerge(lines), 'geoms', [linemerge(lines)]):
            n = max(1, round(line.length / 900))  # a long road says its name again
            for k in range(n):
                at, half = line.length * (k + .5) / n, min(line.length / n / 2, 90)
                (x, z), (ax, az), (bx, bz) = [line.interpolate(at + d).coords[0] for d in (0, -half, half)]
                span = math.hypot(bx - ax, bz - az)
                if span > 25:
                    out['labels'].append([name, round(x), round(z), round(math.atan2(bz - az, bx - ax), 2), round(span), rank])
    json.dump(out, open(f'{OUT}/flat.json', 'w'), separators=(',', ':'), ensure_ascii=False)
    print(len(out['labels']), 'names,', len(out['roads']), 'big roads, flat.json', os.path.getsize(f'{OUT}/flat.json') // 1024, 'KB')


def main():
    buildings = load_buildings()
    print(len(buildings), 'buildings')
    land, runways, home = national_map()
    # No building stands in the water, whatever the coast says.
    edge = land.boundary
    tree = STRtree([b[6] for b in buildings])
    wet = [buildings[k][6].buffer(6) for k in tree.query(edge.buffer(8)) if buildings[k][3] == 0]
    land = unary_union([land, *wet]).buffer(0)
    roads = load_roads(land)
    shutil.rmtree(OUT, ignore_errors=True)
    os.makedirs(OUT)
    names = write_tiles(buildings, roads, land, runways, home)
    for night in (False, True):
        overview(buildings, roads, land, runways, night)
    flat(roads, land)
    json.dump({'v': 1, 'tiles': names}, open(f'{OUT}/index.json', 'w'), separators=(',', ':'))
    open(f'{OUT}/NOTICE.txt', 'w').write(
        'Map data (c) OpenStreetMap contributors, https://www.openstreetmap.org/copyright\n'
        'These files are a database derived from OpenStreetMap and are available under the Open Database License (ODbL) 1.0,\n'
        'https://opendatacommons.org/licenses/odbl/1-0/. Some building heights are estimated.\n\n'
        'The coast, inland water and runways contain information from National Map Polygon (Singapore Land Authority), accessed on\n'
        '30 December 2026 from https://data.gov.sg/datasets/d_29f066d67df3eae91df8a42f443863c8/view, which is made available under\n'
        'the terms of the Singapore Open Data Licence version 1.0, https://data.gov.sg/open-data-licence\n')
    print('all files', round(sum(os.path.getsize(f'{OUT}/{f}') for f in os.listdir(OUT)) / 1e6, 2), 'MB')


main()
