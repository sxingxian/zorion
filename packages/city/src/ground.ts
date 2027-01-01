// Where a map's shapes come from. Singapore's are this app's own files (see scripts/citymap). Everywhere else they're
// read from OpenFreeMap's open map data, which the browser fetches itself: that service sees the person's network
// address and which squares they look at, and nothing about the meetup.
import type { CityTile, Label, Road, XZ } from './tile';
import { CLOSER, HALF, TILE, loadTile, toXZ } from './tile';

/** The country around, drawn simply, for when the map is zoomed out. Coordinates are from the ground's origin. */
export interface Overview { land: XZ[][][] | null; water: XZ[][][]; green: XZ[][][]; town: XZ[][][]; roads: Road[]; labels: Label[] }

export interface Ground {
  sg: boolean;
  toXZ(lng: number, lat: number): XZ;
  /** Gets ready to answer `has` and `load`. */
  open(): Promise<void>;
  has(tile: string): boolean;
  /** `plain` is enough from further away: abroad it's a fraction of the size, with only the larger buildings. */
  load(tile: string, signal: AbortSignal, plain?: boolean): Promise<CityTile>;
  /** `closer` shows more streets, for about 16 km each way. */
  overview(signal: AbortSignal, closer?: boolean): Promise<Overview>;
}

const FILES = '/city/v1';
const json = async (url: string, signal?: AbortSignal): Promise<unknown> => { const r = await fetch(url, { signal }); if (!r.ok) throw new Error(`map: ${r.status}`); return r.json(); };
const pairs = (v: number[]): XZ[] => { const out: XZ[] = []; for (let i = 0; i < v.length; i += 2) out.push([v[i]! / 10, v[i + 1]! / 10]); return out; };
/** Keeps what worked; what failed can be asked for again. */
const once = <T>(get: () => Promise<T>): (() => Promise<T>) => { let p: Promise<T> | undefined; return () => (p ??= get().catch((e: unknown) => { p = undefined; throw e; })); };

// ---------- Singapore ----------
let have: ReadonlySet<string> = new Set();
const list = once(async () => { have = new Set(((await json(`${FILES}/index.json`)) as { tiles: string[] }).tiles); });
const flatFile = once(async (): Promise<Overview> => {
  const f = (await json(`${FILES}/flat.json`)) as { land: number[][][]; roads: [number, number[]][]; labels: [string, number, number, number, number, number][] };
  return { land: f.land.map((p) => p.map(pairs)), water: [], green: [], town: [], roads: f.roads.map(([w, p]) => ({ w: w / 10, p: pairs(p) })), labels: f.labels.map(([name, x, z, turn, room, rank]) => ({ name, at: [x / 10, z / 10], turn, room: room / 10, rank })) };
});
export const singapore: Ground = {
  sg: true,
  toXZ,
  open: list,
  // Without built-in gzip (Safari before 16.4) the tiles can't be unpacked, and the simple drawing serves at every size.
  has: (name) => have.has(name) && typeof DecompressionStream !== 'undefined',
  load: (name, signal) => loadTile(`${FILES}/${name}.zct`, signal),
  overview: flatFile,
};

// ---------- everywhere else ----------
const WORLD = 'https://tiles.openfreemap.org/';
/** The address of this week's tiles. */
const address = once(async () => {
  const url = ((await json(`${WORLD}planet`)) as { tiles?: unknown[] }).tiles?.[0];
  if (typeof url !== 'string' || !url.startsWith(WORLD)) throw new Error('map: unexpected address');
  return url;
});
const mercX = (lng: number, n: number) => ((lng + 180) / 360) * n;
const mercY = (lat: number, n: number) => ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n;
const unLng = (x: number, n: number) => (x / n) * 360 - 180;
const unLat = (y: number, n: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;

/** The ground around a point outside Singapore. */
function abroad(lng0: number, lat0: number): Ground {
  const kx = (111_320 * Math.cos((lat0 * Math.PI) / 180)) / 10, kz = 110_574 / 10;
  const to = (lng: number, lat: number): XZ => [(((lng - lng0 + 540) % 360) - 180) * kx, -(lat - lat0) * kz];
  const back = ([x, z]: XZ): XZ => [lng0 + x / kx, lat0 - z / kz];
  /** The service's tiles that touch a box on the ground. */
  const over = (x0: number, z0: number, x1: number, z1: number, zoom: number) => {
    const n = 2 ** zoom, [w, north] = back([x0, z0]), [e, south] = back([x1, z1]), out: Array<{ x: number; y: number }> = [];
    for (let x = Math.floor(mercX(w, n)); x <= Math.floor(mercX(e, n) - 1e-9); x++) for (let y = Math.max(0, Math.floor(mercY(north, n))); y <= Math.min(n - 1, Math.floor(mercY(south, n) - 1e-9)); y++) out.push({ x: ((x % n) + n) % n, y });
    return out;
  };
  async function read<T>(zoom: number, x: number, y: number, use: (m: typeof import('./mvt'), b: ArrayBuffer, place: (px: number, py: number, extent: number) => XZ) => T): Promise<T | null> {
    const url = (await address()).replace('{z}', `${zoom}`).replace('{x}', `${x}`).replace('{y}', `${y}`);
    const [mvt, r] = await Promise.all([import('./mvt'), fetch(url, { signal: AbortSignal.timeout(20_000) })]);
    if (r.status === 404 || r.status === 204) return null; // open sea
    if (!r.ok) throw new Error(`map: ${r.status}`);
    const n = 2 ** zoom, [x0, z0] = to(unLng(x, n), unLat(y, n)), [x1, z1] = to(unLng(x + 1, n), unLat(y + 1, n));
    return use(mvt, await r.arrayBuffer(), (px, py, extent) => [x0 + ((x1 - x0) * px) / extent, z0 + ((z1 - z0) * py) / extent]);
  }
  // One of the service's squares covers several of ours, so each is kept for its neighbours. The oldest go first.
  const kept = new Map<string, Promise<Map<string, CityTile> | null>>();
  const square = (zoom: number, x: number, y: number) => {
    const key = `${zoom}/${x}/${y}`;
    let p = kept.get(key);
    if (!p) {
      p = read(zoom, x, y, (m, b, place) => m.cut(b, place));
      p.catch(() => kept.delete(key));
      kept.set(key, p);
      if (kept.size > 40) kept.delete(kept.keys().next().value!);
    }
    return p;
  };
  const wide = (zoom: number, rx: number, rz: number) => once(async (): Promise<Overview> => {
    const all = await Promise.all(over(-rx, -rz, rx, rz, zoom).map(({ x, y }) => read(zoom, x, y, (m, b, place) => m.simple(b, place)).catch(() => null)));
    const got = all.filter((o) => o !== null);
    if (!got.length) throw new Error('map: nothing came');
    return { land: null, water: got.flatMap((o) => o.water), green: got.flatMap((o) => o.green), town: got.flatMap((o) => o.town), roads: got.flatMap((o) => o.roads), labels: got.flatMap((o) => o.labels) };
  });
  const whole = wide(8, HALF.x, HALF.z), closer = wide(10, CLOSER.x, CLOSER.z);
  return {
    sg: false,
    toXZ: to,
    open: async () => { await address(); },
    has: (name) => { const [i, j] = name.split('_').map(Number) as [number, number]; return Math.abs(i + 0.5) * TILE < HALF.x && Math.abs(j + 0.5) * TILE < HALF.z; },
    async load(name, signal, plain = false) { // a square the service doesn't have is open sea
      const [i, j] = name.split('_').map(Number) as [number, number], h = TILE / 2, zoom = plain ? 13 : 14;
      const got = await Promise.all(over(i * TILE, j * TILE, (i + 1) * TILE, (j + 1) * TILE, zoom).map(({ x, y }) => square(zoom, x, y))), parts = got.map((m) => m?.get(name)).filter((t) => t !== undefined);
      signal.throwIfAborted();
      const all = <K extends 'water' | 'green' | 'rails' | 'labels'>(k: K) => parts.flatMap((t) => t.more![k] as unknown[]) as NonNullable<CityTile['more']>[K];
      const edge: XZ[][] = [[[-h, -h], [-h, h], [h, h], [h, -h]]];
      return { buildings: parts.flatMap((t) => t.buildings), roads: parts.flatMap((t) => t.roads), land: [edge], more: { water: got.some((m) => m) ? all('water') : [edge], green: all('green'), rails: all('rails'), labels: all('labels') } };
    },
    overview: (_, near) => (near ? closer() : whole()),
  };
}

let last: { ground: Ground; lng: number; lat: number } | null = null;
/** The ground for a meetup. Stays the same one while the meetup stays in the area, so nothing loads twice. */
export function groundFor(m: { singapore: boolean; centre: { lng: number; lat: number } | null }): Ground {
  if (m.singapore || !m.centre) return singapore;
  const { lng, lat } = m.centre;
  if (!last || Math.hypot((lng - last.lng) * Math.cos((lat * Math.PI) / 180), lat - last.lat) > 0.06) last = { ground: abroad(lng, lat), lng, lat };
  return last.ground;
}
