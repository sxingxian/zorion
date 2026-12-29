"""An estimated coast, for when there is no land file: land is wherever streets and buildings are, closed up, less the
strait and the central bay, which were traced by hand (shore.json, longitude/latitude)."""
import json, os

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd
from shapely.geometry import Polygon
from shapely.ops import unary_union
from skimage.measure import find_contours

TRACED = json.load(open(os.path.join(os.path.dirname(__file__), 'shore.json')))


def estimated_land(buildings, roads, xy, half_x, half_z, cell=60):
    w, h = int(2 * half_x / cell), int(2 * half_z / cell)
    at = lambda pts, k=1: [((x + half_x) / cell * k, (z + half_z) / cell * k) for x, z in pts]
    fine = Image.new('L', (w * 6, h * 6))
    d = ImageDraw.Draw(fine)
    for r in roads:
        d.line(at(r.coords, 6), fill=255, width=5)
    for b in buildings:
        d.polygon(at(b.exterior.coords, 6), fill=255)
    used = np.array(fine.resize((w, h), Image.BOX)) > 8

    north = Image.new('L', (w, h))
    ImageDraw.Draw(north).polygon(at([xy(p) for p in TRACED['strait']]) + [(w + 9, -9), (-9, -9)], fill=255)
    north = np.array(north) > 0

    def close(a, r):
        e = nd.binary_fill_holes(nd.distance_transform_edt(~a) <= r)
        return nd.distance_transform_edt(e) > r - 1.2
    island = close(used & ~north, 13)
    island = nd.binary_opening(island, iterations=2) | nd.binary_dilation(used & ~north, iterations=1)
    mainland = nd.binary_fill_holes(north & (nd.distance_transform_edt(~nd.binary_dilation(~north, iterations=1)) > 9))
    channel = Image.new('L', (w, h))
    ImageDraw.Draw(channel).line(at([xy(p) for p in TRACED['channel']]), fill=255, width=11, joint='curve')
    island &= ~((np.array(channel) > 0) & ~nd.binary_dilation(used, iterations=2))

    soft = np.pad(nd.gaussian_filter((island | mainland).astype(float), 1.6), 1)
    rings = [Polygon([((x - .5) * cell - half_x, (z - .5) * cell - half_z) for z, x in c]).buffer(0) for c in find_contours(soft, .5) if len(c) > 12]
    rings = sorted((r for r in rings if r.area > 40000), key=lambda r: -r.area)
    land = Polygon()
    for r in rings:  # outlines are nested: a ring inside land is a hole in it
        land = land.difference(r) if land.contains(r.representative_point()) else land.union(r)
    bay = unary_union([Polygon([xy(p) for p in o], [[xy(p) for p in q] for q in holes]).buffer(0) for o, holes in TRACED['bay']])
    return land.difference(bay).buffer(0)
