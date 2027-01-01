import { afterEach, describe, expect, it, vi } from 'vitest';
import { groundFor, singapore } from './ground';
import { cut, cutLine, cutRing, simple } from './mvt';
import { type Shape, vectorTile } from './testing';
import { TILE, type XZ, tileCentre } from './tile';

const buf = (layers: Record<string, Shape[]>) => { const b = vectorTile(layers); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
// A square of the service's that covers exactly four of ours, so one of its 4096 steps is 200 / 4096 units.
const place = (x: number, y: number, extent: number): XZ => [(x / extent) * 2 * TILE, (y / extent) * 2 * TILE];
const box = (x: number, y: number, w: number, h = w): [number, number][] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]; // the way outlines run in these files
const shoelace = (p: XZ[]) => p.reduce((s, [x, z], i) => { const [u, v] = p[(i + 1) % p.length]!; return s + (x * v - u * z) / 2; }, 0);
const house = (x: number, y: number, w: number, is: Shape['is'] = { render_height: 30 }): Shape => ({ type: 3, rings: [box(x, y, w)], is });

describe('map data from other countries', () => {
  it('puts each building in the square its middle is in, facing the way our own files do', () => {
    const t = cut(buf({ building: [house(400, 400, 200), house(2500, 400, 200, { render_height: 60, render_min_height: 20 })] }), place);
    expect([...t.keys()].sort()).toEqual(['0_0', '0_1', '1_0', '1_1']);
    const [a] = t.get('0_0')!.buildings, [b] = t.get('1_0')!.buildings;
    expect(a).toMatchObject({ h: 3, base: 0 });
    expect(b).toMatchObject({ h: 6, base: 2 });
    expect(shoelace(a!.p)).toBeLessThan(0);
    const [cx] = tileCentre('0_0'), xs = a!.p.map((q) => q[0] + cx);
    expect(Math.min(...xs)).toBeCloseTo((400 / 4096) * 200, 3);
  });

  it('keeps courtyards open, guesses a height the data lacks, and skips outlines drawn in parts', () => {
    const yard = box(600, 600, 400).reverse() as [number, number][];
    const t = cut(buf({ building: [{ type: 3, rings: [box(400, 400, 800), yard], is: { render_height: 20 } }, house(100, 100, 120, { render_height: 5 }), house(1400, 1400, 300, { render_height: 50, hide_3d: true })] }), place).get('0_0')!;
    expect(t.buildings).toHaveLength(2);
    const k = (200 / 4096) ** 2;
    expect(-shoelace(t.buildings[0]!.p)).toBeCloseTo((800 ** 2 - 400 ** 2) * k, 1);
    expect(t.buildings[1]!.h).toBeGreaterThan(0.55);
    expect(t.buildings[1]!.h).not.toBe(0.5);
  });

  it('cuts streets at the edges, and leaves out tunnels, driveways and footpaths', () => {
    const road = (is: Shape['is']): Shape => ({ type: 2, rings: [[[0, 1000], [4096, 1000]]], is });
    const t = cut(buf({ transportation: [road({ class: 'primary' }), road({ class: 'primary', brunnel: 'tunnel' }), road({ class: 'service', service: 'driveway' }), road({ class: 'path' }), road({ class: 'rail' })] }), place);
    for (const name of ['0_0', '1_0']) {
      const { roads, more } = t.get(name)!;
      expect(roads).toHaveLength(1);
      expect(roads[0]!.w).toBe(1.2);
      expect(roads[0]!.p.map((q) => q[0])).toEqual([-TILE / 2, TILE / 2]);
      expect(more!.rails).toHaveLength(1);
    }
    expect(t.get('0_1')!.roads).toHaveLength(0);
  });

  it('reads water, planting and names', () => {
    const t = cut(buf({
      water: [{ type: 3, rings: [box(0, 0, 4096, 1000)], is: { class: 'lake' } }, { type: 3, rings: [box(0, 0, 4096)], is: { class: 'river', brunnel: 'tunnel' } }],
      landcover: [{ type: 3, rings: [box(0, 3000, 500)], is: { class: 'grass' } }, { type: 3, rings: [box(0, 3000, 500)], is: { class: 'sand' } }],
      transportation_name: [{ type: 2, rings: [[[200, 2500], [1400, 2500]]], is: { class: 'secondary', name: '銀座通り', 'name:latin': 'Ginza-dori' } }],
    }), place);
    expect(t.get('0_0')!.more!.water).toHaveLength(1);
    expect(t.get('0_1')!.more!.water).toHaveLength(0);
    expect(t.get('0_1')!.more!.green).toHaveLength(1);
    const [l] = t.get('0_1')!.more!.labels;
    expect(l).toMatchObject({ name: 'Ginza-dori', rank: 3, turn: 0 });
    expect(l!.room).toBeGreaterThan(10);
  });

  it('draws the country around with its towns and only its big roads', () => {
    const line = (kind: string, y: number): Shape => ({ type: 2, rings: [[[0, y], [4096, y]]], is: { class: kind } });
    const o = simple(buf({ transportation: [line('motorway', 100), line('minor', 200), line('rail', 300)], landuse: [{ type: 3, rings: [box(0, 0, 900)], is: { class: 'residential' } }, { type: 3, rings: [box(0, 0, 90)], is: { class: 'school' } }] }), place);
    expect(o.roads.map((r) => r.w)).toEqual([1.3]);
    expect(o.town).toHaveLength(1);
  });

  it('cuts lines and outlines cleanly', () => {
    const b = [0, 0, 10, 10] as const;
    expect(cutLine([[-5, 5], [15, 5]], b)).toEqual([[[0, 5], [10, 5]]]);
    expect(cutLine([[2, 2], [4, 20], [6, 2]], b)).toHaveLength(2); // out and back in again
    expect(cutLine([[20, 20], [30, 30]], b)).toEqual([]);
    expect(Math.abs(shoelace(cutRing([[-5, -5], [5, -5], [5, 5], [-5, 5]], b)))).toBe(25);
    expect(cutRing([[20, 20], [30, 20], [30, 30]], b)).toEqual([]);
  });
});

describe('which ground a meetup stands on', () => {
  afterEach(() => vi.unstubAllGlobals());
  const at = (lng: number, lat: number) => groundFor({ singapore: false, centre: { lng, lat } });

  it("is the app's own for Singapore, and stays the same while a meetup stays in its area", () => {
    expect(groundFor({ singapore: true, centre: { lng: 103.8, lat: 1.3 } })).toBe(singapore);
    expect(groundFor({ singapore: false, centre: null })).toBe(singapore);
    const g = at(139.767, 35.681);
    expect(at(139.77, 35.69)).toBe(g);
    expect(at(135.5, 34.7)).not.toBe(g);
  });

  it('measures true distances wherever it is', () => {
    const g = at(24.94, 60.17), [x, z] = g.toXZ(24.95, 60.18);
    expect(x * 10).toBeCloseTo(0.01 * 111_320 * Math.cos((60.17 * Math.PI) / 180), 0);
    expect(z * 10).toBeCloseTo(-1105.74, 0);
  });

  it('asks only the map service, and treats a missing square as open sea', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => { asked.push(String(url)); return String(url).endsWith('/planet') ? Response.json({ tiles: ['https://tiles.openfreemap.org/planet/week/{z}/{x}/{y}.pbf'] }) : new Response(null, { status: 404 }); });
    const g = at(-0.12, 51.5), t = await g.load('0_0', new AbortController().signal);
    expect(t).toMatchObject({ buildings: [], roads: [] });
    expect(t.more!.water).toEqual(t.land); // water from edge to edge
    expect(asked.every((u) => u.startsWith('https://tiles.openfreemap.org/'))).toBe(true);
    expect(asked.some((u) => /\/14\/8\d{3}\/5\d{3}\.pbf$/.test(u))).toBe(true); // London
  });

  it('refuses tiles from any other address', async () => {
    vi.resetModules();
    vi.stubGlobal('fetch', async () => Response.json({ tiles: ['https://elsewhere.example/{z}/{x}/{y}.pbf'] }));
    const fresh = await import('./ground');
    await expect(fresh.groundFor({ singapore: false, centre: { lng: 2.35, lat: 48.86 } }).load('0_0', new AbortController().signal)).rejects.toThrow('unexpected address');
  });
});

describe("Singapore's flat map", () => {
  it('has land, big roads and street names where they belong', async () => {
    const { readFileSync } = await import('node:fs');
    vi.stubGlobal('fetch', async () => new Response(readFileSync(new URL('../../../apps/app/public/city/v1/flat.json', import.meta.url))));
    const o = await singapore.overview(new AbortController().signal);
    vi.unstubAllGlobals();
    expect(o.land!.length).toBeGreaterThan(10);
    expect(o.roads.length).toBeGreaterThan(1000);
    const [x, z] = singapore.toXZ(103.8597, 1.3007), near = o.labels.filter((l) => Math.hypot(l.at[0] - x, l.at[1] - z) < 40).map((l) => l.name);
    expect(near).toContain('Beach Road');
    expect(near).toContain('Arab Street');
  });
});
