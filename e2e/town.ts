// A made-up town in the layout OpenFreeMap serves, so a meetup abroad can be tested without calling that service.
import type { BrowserContext } from '@playwright/test';
import { type Shape, vectorTile } from '../packages/city/src/testing';

const box = (x: number, y: number, w: number, h = w): [number, number][] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const line = (a: [number, number], b: [number, number], is: Shape['is']): Shape => ({ type: 2, rings: [[a, b]], is });
const steps = [...Array(8).keys()].map((i) => i * 512);
const square = vectorTile({
  building: steps.flatMap((x) => steps.map((y): Shape => ({ type: 3, rings: [box(x + 120, y + 120, 260)], is: { render_height: 12 + ((x + y) % 7) * 6 } }))),
  transportation: steps.flatMap((v) => [line([0, v], [4096, v], { class: 'minor' }), line([v, 0], [v, 4096], { class: v % 1024 ? 'minor' : 'primary' })]),
  transportation_name: [line([0, 1024], [4096, 1024], { class: 'primary', name: 'Test Street' })],
  water: [{ type: 3, rings: [box(0, 3700, 4096, 250)], is: { class: 'river' } }],
});

/** Answers for the map service in every page of this context. Returns the addresses asked for. */
export async function serveTown(context: BrowserContext): Promise<string[]> {
  const asked: string[] = [], headers = { 'access-control-allow-origin': '*' };
  await context.route('https://tiles.openfreemap.org/**', (r) => {
    asked.push(r.request().url());
    return r.request().url().endsWith('/planet') ? r.fulfill({ json: { tiles: ['https://tiles.openfreemap.org/planet/test/{z}/{x}/{y}.pbf'] }, headers }) : r.fulfill({ body: Buffer.from(square), headers });
  });
  return asked;
}
