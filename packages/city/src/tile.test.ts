import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { DEFAULT_MAP_SETTINGS, TILE_SOURCES, tidyMapSettings } from '@zorion/core';
import { TILE, type XZ, decodeTile, tileCentre, tilesUnder, toXZ } from './tile';

const dir = fileURLToPath(new URL('../../../apps/app/public/city/v1/', import.meta.url));
const open = (name: string) => { const b = gunzipSync(readFileSync(`${dir}${name}.zct`)); return decodeTile(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer); };
const names = (JSON.parse(readFileSync(`${dir}index.json`, 'utf8')) as { tiles: string[] }).tiles;
const nameAt = (lng: number, lat: number) => toXZ(lng, lat).map((v) => Math.floor(v / TILE)).join('_');

describe("Zorion's Singapore map", () => {
  it('ships every tile it lists, and each one reads cleanly to its last byte', () => {
    expect(readdirSync(dir).filter((f) => f.endsWith('.zct')).map((f) => f.slice(0, -4)).sort()).toEqual([...names].sort());
    let buildings = 0, roads = 0;
    for (const name of names) {
      const t = open(name);
      buildings += t.buildings.length;
      roads += t.roads.length;
      let reach = 0;
      for (const x of [...t.buildings, ...t.roads]) for (const [a, b] of x.p) reach = Math.max(reach, Math.abs(a), Math.abs(b));
      expect(reach, name).toBeLessThan(TILE * 1.6); // nothing strays far from its own square
    }
    expect(buildings).toBeGreaterThan(120_000);
    expect(roads).toBeGreaterThan(80_000);
  });

  it('puts known places where they are', () => {
    // Sultan Mosque is its own kind of building; it must sit at its real position to within 30 m.
    const name = nameAt(103.859, 1.30222), [cx, cz] = tileCentre(name), [x, z] = toXZ(103.859, 1.30222);
    const mosque = open(name).buildings.find((b) => b.kind === 2)!;
    const mean = (k: 0 | 1) => mosque.p.reduce((s, p) => s + p[k], 0) / mosque.p.length;
    expect(Math.hypot(mean(0) + cx - x, mean(1) + cz - z)).toBeLessThan(3);
    // Tampines, Jurong East, Woodlands and Changi Airport all have streets.
    for (const [lng, lat] of [[103.9445, 1.3535], [103.743, 1.333], [103.7865, 1.4367], [103.987, 1.357]] as const) expect(open(nameAt(lng, lat)).roads.length, `${lng},${lat}`).toBeGreaterThan(5);
  });

  it('has the reservoirs, the coast and dry land where they should be', () => {
    const inside = ([x, z]: XZ, ring: XZ[]) => ring.reduce((hit, [ax, az], i) => { const [bx, bz] = ring[(i + 1) % ring.length]!; return az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax ? !hit : hit; }, false);
    const dry = (lng: number, lat: number) => { const name = nameAt(lng, lat), [cx, cz] = tileCentre(name), [x, z] = toXZ(lng, lat); return open(name).land.some(([outer, ...holes]) => inside([x - cx, z - cz], outer!) && !holes.some((h) => inside([x - cx, z - cz], h))); };
    for (const [name, lng, lat] of [['MacRitchie Reservoir', 103.824, 1.3449], ['Bedok Reservoir', 103.9252, 1.3427], ['Marina Bay', 103.8563, 1.2846]] as const) expect(dry(lng, lat), name).toBe(false);
    for (const [name, lng, lat] of [['Tampines', 103.9445, 1.3535], ['Orchard', 103.832, 1.304], ['Gardens by the Bay', 103.8655, 1.2815]] as const) expect(dry(lng, lat), name).toBe(true);
  });

  it('refuses anything that is not a tile', () => {
    expect(() => decodeTile(new TextEncoder().encode('<!doctype html><title>Zorion</title>').buffer as ArrayBuffer)).toThrow('not a map tile');
    expect(() => decodeTile(new ArrayBuffer(0))).toThrow();
    const b = gunzipSync(readFileSync(`${dir}${names[0]}.zct`));
    expect(() => decodeTile(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength - 3) as ArrayBuffer)).toThrow();
  });

  it('asks only for tiles that exist, nearest first, up to a limit', () => {
    const grid: XZ[] = [];
    for (let x = -300; x <= 300; x += 40) for (let z = -300; z <= 300; z += 40) grid.push([x, z]);
    const have = new Set(['0_0', '1_0', '2_2', '-1_-1']);
    expect(tilesUnder(grid, [50, 50], have, 9)).toEqual(['0_0', '1_0', '-1_-1', '2_2']);
    expect(tilesUnder(grid, [50, 50], have, 2)).toEqual(['0_0', '1_0']);
  });
});

describe('the map setting', () => {
  it('is our own city unless an admin picks another', () => {
    expect(DEFAULT_MAP_SETTINGS.sg).toBe('zorion');
    expect(tidyMapSettings({}).sg).toBe('zorion');
    expect(tidyMapSettings({ sg: 'onemap' }).sg).toBe('onemap');
    expect(tidyMapSettings({ world: 'zorion', backup: ['zorion', 'versatiles'] })).toMatchObject({ world: 'openfreemap', backup: ['versatiles'] });
  });
  it('needs no outside address', () => { expect(TILE_SOURCES.zorion.origins).toEqual([]); });
});
