import { expect, it } from 'vitest';
import type { CityTile } from '@zorion/city/tile';
import { streets } from './streets';

const tile = (...roads: Array<[number, number][]>): CityTile => ({ buildings: [], land: [], roads: roads.map((p) => ({ w: 0.6, p })) });

it('walks along the streets, joins them where they cross, and ignores streets nobody can reach', () => {
  // A cross, in two tiles that meet at x = 50, and a stray street far away.
  const net = streets([{ at: [0, 0], t: tile([[-50, 0], [50, 0]], [[0, -50], [0, 50]], [[-40, 45], [-30, 45]]) }, { at: [100, 0], t: tile([[-50, 0], [30, 0]]) }]);
  const a = net.snap(0, 50), b = net.snap(130, 0), walk = net.from(a);
  expect(walk.dist[b]!).toBeGreaterThan(178); // 50 down and 130 along; straight across would be 139
  expect(walk.dist[b]!).toBeLessThan(184);
  const path = walk.path(b);
  expect([path[0], path.at(-1)]).toEqual([[130, 0], [0, 50]]);
  expect(net.at(net.snap(-35, 46))).not.toEqual([-35, 45]); // snapped to the part everyone can reach
  expect(walk.dist[net.snap(-35, 46)]).toBeLessThan(Infinity);
});

it('leaves expressways out', () => {
  const fast = tile([[-50, 0], [50, 0]]);
  fast.roads[0]!.w = 1.5;
  expect(streets([{ at: [0, 0], t: fast }]).count).toBe(0);
});
