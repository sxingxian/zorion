// Reads OpenFreeMap's squares (Mapbox vector tiles in the OpenMapTiles layout) into the shapes our own map files hold.
// Loaded only for a meetup outside Singapore. The data is public and not ours, so nothing in it is trusted to be tidy.
import { VectorTile, type VectorTileFeature } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import type { Overview } from './ground';
import { type Building, type CityTile, type Label, TILE, type XZ, tileCentre } from './tile';

type Place = (px: number, py: number, extent: number) => XZ;
const WIDTH: Record<string, number> = { motorway: 1.3, trunk: 1.2, primary: 1.2, secondary: 1, tertiary: 0.85, minor: 0.65, busway: 0.6, service: 0.36 };
const RANK = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'];
const GREEN = new Set(['wood', 'grass', 'farmland', 'wetland']);
const TOWN = new Set(['residential', 'suburb', 'quarter', 'neighbourhood', 'commercial', 'industrial', 'retail']);
const MOST = 6000; // buildings in one square kilometre; the densest real ones have about that

const area = (p: readonly XZ[]) => p.reduce((s, [x, z], i) => { const [u, v] = p[(i + 1) % p.length]!; return s + (x * v - u * z) / 2; }, 0);
const unit = (x: number, z: number) => { const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return s - Math.floor(s); };

/** A building's courtyards, joined to its outline by a cut of no width, since a building here is one line around. */
function withYards(outer: XZ[], yards: XZ[][]): XZ[] {
  let ring = outer;
  for (const y of yards) {
    let best = Infinity, a = 0, b = 0;
    ring.forEach(([x, z], i) => y.forEach(([u, v], k) => { const d = (x - u) ** 2 + (z - v) ** 2; if (d < best) { best = d; a = i; b = k; } }));
    ring = [...ring.slice(0, a + 1), ...y.slice(b), ...y.slice(0, b + 1), ...ring.slice(a)];
  }
  return ring;
}

/** The data gives 5 m when it doesn't know: then something likely for the size, the same every time. */
function height(f: VectorTileFeature, size: number, at: XZ): number {
  const h = Number(f.properties.render_height), r = unit(...at);
  if (Number.isFinite(h) && h > 0 && h !== 5) return Math.min(h, 900) / 10;
  const m2 = size * 100;
  return m2 < 130 ? 0.6 + r * 0.3 : m2 < 600 ? 0.8 + r * 0.9 : m2 < 2600 ? 1.1 + r * 1.3 : 0.9 + r * 0.8;
}

export function* buildingsOf(f: VectorTileFeature, place: Place): Generator<Building & { size: number }> {
  if (f.type !== 3 || f.properties.hide_3d === true) return;
  let outer: XZ[] | null = null, yards: XZ[][] = [];
  const made = function* () {
    if (!outer) return;
    const size = -area(outer), p = withYards(outer, yards.filter((y) => area(y) > 0.6));
    if (size < 0.15 || p.length < 3 || p.length > 500) return;
    const h = height(f, size, p[0]!), base = Math.min(Math.max(0, Number(f.properties.render_min_height) || 0) / 10, h - 0.1);
    yield { h, base: base > 0.25 ? base : 0, kind: p.length === 4 && h < 1.4 && size < 4.2 ? 1 : 0, p, size };
  };
  for (const ring of f.loadGeometry()) {
    const p = ring.map((q) => place(q.x, q.y, f.extent));
    if (p.length > 1 && p[0]![0] === p[p.length - 1]![0] && p[0]![1] === p[p.length - 1]![1]) p.pop();
    // In these files an outline runs one way and a hole the other. Ours run the opposite way, so walls face out.
    const s = area(p);
    p.reverse();
    if (s > 0) { yield* made(); outer = p; yards = []; } else if (s < 0) yards.push(p);
  }
  yield* made();
}

// ---------- cutting to squares ----------
type Box = readonly [number, number, number, number];
/** The part of a line inside a box, which can be several pieces. */
export function cutLine(p: readonly XZ[], [x0, z0, x1, z1]: Box): XZ[][] {
  const out: XZ[][] = [];
  let run: XZ[] = [];
  for (let i = 1; i < p.length; i++) {
    const [ax, az] = p[i - 1]!, [bx, bz] = p[i]!, dx = bx - ax, dz = bz - az;
    let a = 0, b = 1;
    for (const [d, q] of [[-dx, ax - x0], [dx, x1 - ax], [-dz, az - z0], [dz, z1 - az]] as const) {
      if (d === 0) { if (q < 0) b = -1; } else if (d < 0) a = Math.max(a, q / d); else b = Math.min(b, q / d);
    }
    if (a > b) { if (run.length > 1) out.push(run); run = []; continue; }
    if (!run.length || a > 0) { if (run.length > 1) out.push(run); run = [[ax + dx * a, az + dz * a]]; }
    run.push([ax + dx * b, az + dz * b]);
  }
  if (run.length > 1) out.push(run);
  return out;
}
/** The part of an outline inside a box. */
export function cutRing(p: readonly XZ[], [x0, z0, x1, z1]: Box): XZ[] {
  let ring = [...p];
  for (const [k, edge, sign] of [[0, x0, 1], [0, x1, -1], [1, z0, 1], [1, z1, -1]] as const) {
    const next: XZ[] = [];
    ring.forEach((b, i) => {
      const a = ring[(i + ring.length - 1) % ring.length]!, [ia, ib] = [(a[k] - edge) * sign >= 0, (b[k] - edge) * sign >= 0];
      if (ia !== ib) { const t = (edge - a[k]) / (b[k] - a[k]); next.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
      if (ib) next.push(b);
    });
    ring = next;
  }
  return ring.length > 2 ? ring : [];
}
const bounds = (p: readonly XZ[]): Box => { let [a, b, c, d] = [Infinity, Infinity, -Infinity, -Infinity]; for (const [x, z] of p) { a = Math.min(a, x); b = Math.min(b, z); c = Math.max(c, x); d = Math.max(d, z); } return [a, b, c, d]; };

function* features(t: VectorTile, layer: string): Generator<VectorTileFeature> {
  const l = t.layers[layer];
  for (let i = 0; l && i < l.length; i++) yield l.feature(i);
}
const rings = (f: VectorTileFeature, place: Place) => f.loadGeometry().map((r) => r.map((q) => place(q.x, q.y, f.extent)));
function* streets(t: VectorTile, place: Place): Generator<{ w: number; rail: boolean; p: XZ[] }> {
  for (const f of features(t, 'transportation')) {
    const { class: kind, brunnel, ramp, service } = f.properties;
    if (f.type !== 2 || brunnel === 'tunnel') continue;
    const rail = kind === 'rail' || kind === 'transit', w = ramp ? 0.6 : WIDTH[String(kind)];
    if (!rail && (!w || (kind === 'service' && service))) continue; // driveways and parking aisles are left out
    for (const p of rings(f, place)) if (p.length > 1) yield { w: w ?? 0, rail, p };
  }
}
function* names(t: VectorTile, place: Place): Generator<Label> {
  for (const f of features(t, 'transportation_name')) {
    const name = String(f.properties['name:latin'] || f.properties.name || '').trim().slice(0, 48), rank = RANK.indexOf(String(f.properties.class));
    if (f.type !== 2 || !name || f.properties.class === 'path' || f.properties.class === 'rail') continue;
    for (const p of rings(f, place)) {
      const steps = p.slice(1).map((q, i) => Math.hypot(q[0] - p[i]![0], q[1] - p[i]![1])), long = steps.reduce((a, b) => a + b, 0), half = Math.min(long / 2, 9);
      const along = (d: number): XZ => { let i = 0; while (i < steps.length - 1 && d > steps[i]!) d -= steps[i++]!; const k = steps[i] ? Math.min(1, d / steps[i]!) : 0; return [p[i]![0] + (p[i + 1]![0] - p[i]![0]) * k, p[i]![1] + (p[i + 1]![1] - p[i]![1]) * k]; };
      if (p.length < 2) continue;
      const [a, b] = [along(long / 2 - half), along(long / 2 + half)], room = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (room > 2.5) yield { name, at: along(long / 2), turn: Math.atan2(b[1] - a[1], b[0] - a[0]), room, rank: rank < 0 ? 5 : rank };
    }
  }
}
function* planted(t: VectorTile): Generator<VectorTileFeature> {
  for (const f of features(t, 'landcover')) if (f.type === 3 && GREEN.has(String(f.properties.class))) yield f;
  for (const f of features(t, 'landuse')) if (f.type === 3 && (f.properties.class === 'cemetery' || f.properties.class === 'pitch')) yield f;
}
const builtUp = function* (t: VectorTile) { for (const f of features(t, 'landuse')) if (f.type === 3 && TOWN.has(String(f.properties.class))) yield f; };
const wet = function* (t: VectorTile) { for (const f of features(t, 'water')) if (f.type === 3 && f.properties.brunnel !== 'tunnel' && !f.properties.intermittent) yield f; };
const open = (b: ArrayBuffer) => new VectorTile(new PbfReader(new Uint8Array(b)));

/** One of the service's closest squares, as the squares of a kilometre it touches. Coordinates are from each one's centre. */
export function cut(buf: ArrayBuffer, place: Place): Map<string, CityTile> {
  const t = open(buf), out = new Map<string, CityTile>(), [ox, oz] = place(0, 0, 1), [ex, ez] = place(1, 1, 1);
  const cells: Array<{ name: string; box: Box; at: XZ; t: CityTile; sizes: number[] }> = [];
  for (let i = Math.floor(ox / TILE); i * TILE < ex; i++) for (let j = Math.floor(oz / TILE); j * TILE < ez; j++) {
    const name = `${i}_${j}`, tile: CityTile = { buildings: [], roads: [], land: [], more: { water: [], green: [], rails: [], labels: [] } };
    out.set(name, tile);
    // Our square where the service's own one covers it: what lies over the edge belongs to its neighbour.
    cells.push({ name, at: tileCentre(name), t: tile, sizes: [], box: [Math.max(ox, i * TILE), Math.max(oz, j * TILE), Math.min(ex, (i + 1) * TILE), Math.min(ez, (j + 1) * TILE)] });
  }
  const near = ([a, b, c, d]: Box) => cells.filter(({ box: [x0, z0, x1, z1] }) => a < x1 && c > x0 && b < z1 && d > z0);
  const holds = (x: number, z: number) => cells.find(({ box: [x0, z0, x1, z1] }) => x >= x0 && x < x1 && z >= z0 && z < z1);
  const from = (p: readonly XZ[], [x, z]: XZ): XZ[] => p.map(([a, b]) => [a - x, b - z]);

  for (const f of features(t, 'building')) for (const { size, ...b } of buildingsOf(f, place)) {
    const [x0, z0, x1, z1] = bounds(b.p), c = holds((x0 + x1) / 2, (z0 + z1) / 2);
    if (c && Math.max(x1 - x0, z1 - z0) < TILE * 0.9) { c.t.buildings.push({ ...b, p: from(b.p, c.at) }); c.sizes.push(size); }
  }
  for (const c of cells) if (c.sizes.length > MOST) { const least = [...c.sizes].sort((a, b) => b - a)[MOST]!; c.t.buildings = c.t.buildings.filter((_, i) => c.sizes[i]! > least); }
  for (const { w, rail, p } of streets(t, place)) for (const c of near(bounds(p))) for (const q of cutLine(p, c.box)) { if (rail) c.t.more!.rails.push(from(q, c.at)); else c.t.roads.push({ w, p: from(q, c.at) }); }
  const shapes = (list: Iterable<VectorTileFeature>, key: 'water' | 'green') => {
    for (const f of list) {
      const rs = rings(f, place);
      for (const c of near(bounds(rs.flat()))) { const r = rs.map((q) => cutRing(q, c.box)).filter((q) => q.length); if (r.length) c.t.more![key].push(r.map((q) => from(q, c.at))); }
    }
  };
  shapes(wet(t), 'water');
  shapes(planted(t), 'green');
  for (const l of names(t, place)) { const c = holds(...l.at); if (c) c.t.more!.labels.push({ ...l, at: [l.at[0] - c.at[0], l.at[1] - c.at[1]] }); }
  return out;
}

/** One of the service's wide squares, drawn simply. */
export function simple(buf: ArrayBuffer, place: Place): Overview {
  const t = open(buf), box: Box = [...place(0, 0, 1), ...place(1, 1, 1)];
  const shapes = (list: Iterable<VectorTileFeature>) => [...list].map((f) => rings(f, place).map((q) => cutRing(q, box)).filter((q) => q.length)).filter((r) => r.length);
  return { land: null, water: shapes(wet(t)), green: shapes(planted(t)), town: shapes(builtUp(t)), roads: [...streets(t, place)].filter((s) => !s.rail && s.w >= 1).flatMap(({ w, p }) => cutLine(p, box).map((q) => ({ w, p: q }))), labels: [...names(t, place)].filter((l) => l.rank < 4) };
}
