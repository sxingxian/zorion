// Zorion's own Singapore map: how its files are read. scripts/citymap/build.py writes them; the two must agree.
// One unit is 10 metres. x runs east and z runs south from ORIGIN.
export const ORIGIN = { lng: 103.83, lat: 1.335 };
export const TILE = 100;
/** What the picture of the whole island covers, from the origin to each edge. */
export const HALF = { x: 3200, z: 2000 };
/** How far the closer overview of a city abroad reaches each way. */
export const CLOSER = { x: 1600, z: 1300 };
const PER_LNG = (111_320 * Math.cos((ORIGIN.lat * Math.PI) / 180)) / 10;
const PER_LAT = 110_574 / 10;

export type XZ = [number, number];
export const toXZ = (lng: number, lat: number): XZ => [(lng - ORIGIN.lng) * PER_LNG, -(lat - ORIGIN.lat) * PER_LAT];

export interface Building { h: number; base: number; kind: number; p: XZ[] }
export interface Road { w: number; p: XZ[] }
/** A street's name: where its middle is, which way it runs, and how much straight room it has. Rank 0 is an expressway. */
export interface Label { name: string; at: XZ; turn: number; room: number; rank: number }
export interface CityTile {
  buildings: Building[];
  roads: Road[];
  land: XZ[][][];
  /** Only abroad: what's cut out of the land, what's planted, railways and names. In Singapore the land has its water cut out, and what isn't built is green. */
  more?: { water: XZ[][][]; green: XZ[][][]; rails: XZ[][]; labels: Label[] };
}

/** Reads one unpacked tile. Throws on anything that isn't a tile, such as an error page served in its place. */
export function decodeTile(buf: ArrayBuffer): CityTile {
  const d = new DataView(buf);
  if (buf.byteLength < 10 || d.getUint32(0) !== 0x5a435431) throw new Error('not a map tile'); // "ZCT1"
  const [nb, nr, nl] = [d.getUint16(4, true), d.getUint16(6, true), d.getUint16(8, true)];
  let o = 10;
  const points = (n: number): XZ[] => {
    const out: XZ[] = [];
    let x = 0, z = 0;
    for (let i = 0; i < n; i++, o += 4) {
      x += d.getInt16(o, true);
      z += d.getInt16(o + 2, true);
      out.push([x / 50, z / 50]);
    }
    return out;
  };
  const buildings: Building[] = [];
  for (let i = 0; i < nb; i++) {
    const h = d.getUint16(o, true) / 100, base = d.getUint16(o + 2, true) / 100, kind = d.getUint8(o + 4), n = d.getUint8(o + 5);
    o += 6;
    buildings.push({ h, base, kind, p: points(n) });
  }
  const roads: Road[] = [];
  for (let i = 0; i < nr; i++) {
    const w = d.getUint8(o) / 100, n = d.getUint8(o + 1);
    o += 2;
    roads.push({ w, p: points(n) });
  }
  const land: XZ[][][] = [];
  for (let i = 0; i < nl; i++) {
    const rings: XZ[][] = [];
    for (let k = d.getUint8(o++); k > 0; k--) {
      const n = d.getUint16(o, true);
      o += 2;
      rings.push(points(n));
    }
    land.push(rings);
  }
  if (o !== buf.byteLength) throw new Error('damaged map tile');
  return { buildings, roads, land };
}

/** The tiles under a set of points on the ground, nearest to `at` first, at most `cap`. */
export function tilesUnder(points: readonly XZ[], at: XZ, have: { has(name: string): boolean }, cap: number): string[] {
  const names = new Set(points.map(([x, z]) => `${Math.floor(x / TILE)}_${Math.floor(z / TILE)}`));
  const far = (name: string) => { const [x, z] = tileCentre(name); return Math.hypot(x - at[0], z - at[1]); };
  return [...names].filter((n) => have.has(n)).sort((a, b) => far(a) - far(b)).slice(0, cap);
}

/** The middle of a tile, from its name. */
export function tileCentre(name: string): XZ {
  const [i, j] = name.split('_').map(Number) as [number, number];
  return [(i + 0.5) * TILE, (j + 0.5) * TILE];
}

/** Fetches and unpacks one tile. */
export async function loadTile(url: string, signal: AbortSignal): Promise<CityTile> {
  const r = await fetch(url, { signal });
  if (!r.ok || !r.body) throw new Error(`map tile: ${r.status}`);
  return decodeTile(await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}

/** Whether this device can draw the city: WebGL 2, built-in gzip (Safari 16.4 and later), and no request to save data. */
export const canDraw = (): boolean => {
  if (typeof DecompressionStream === 'undefined' || (navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return false;
  const gl = document.createElement('canvas').getContext('webgl2');
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return !!gl;
};
