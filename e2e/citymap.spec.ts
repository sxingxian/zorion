import { type Page, expect, test } from '@playwright/test';
import { hostMeetup, joinAs, press, signIn } from './helpers';
import { serveTown } from './town';

const city = (page: Page) => page.locator('.layer.city.on canvas.city-canvas');

test("the city stands behind every screen, from the app's own address, and becomes the crew's map", async ({ page }) => {
  const outside: string[] = [], errors: string[] = [], tiles: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.hostname !== 'localhost' && u.protocol.startsWith('http')) outside.push(r.url()); if (u.pathname.endsWith('.zct')) tiles.push(u.pathname); });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(city(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('link', { name: '© OpenStreetMap' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'SLA', exact: true })).toBeVisible();
  await city(page).evaluate((el) => { (el as HTMLElement).dataset.mark = 'same'; });
  await signIn(page, 'host-city@example.com', false);
  await hostMeetup(page, ['Mia']);
  await press(page, 'Use my location');
  await expect(page.getByText('From your location')).toBeVisible();
  await expect(page.getByRole('img', { name: 'You', exact: true })).toBeVisible();
  await expect.poll(() => tiles.length, { timeout: 20_000 }).toBeGreaterThan(3);
  await expect(page.locator('canvas[data-mark=same]')).toBeVisible(); // one city the whole way, never started again
  // Following the device from light to dark starts the city again, once.
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('.app')).toHaveAttribute('data-mode', 'dark', { timeout: 20_000 }); // the city is still loading, in software
  await expect(page.locator('canvas.city-canvas')).toHaveCount(1, { timeout: 20_000 });
  expect(errors).toEqual([]);
  expect(outside).toEqual([]);
});

/** How many different colours the flat map's picture has: plain ground has a few, a town has many. */
const colours = (page: Page) => page.locator('canvas.city-canvas').evaluate((el) => {
  const c = el as HTMLCanvasElement, d = c.getContext('2d')!.getImageData(0, 0, c.width, Math.floor(c.height / 3)).data, seen = new Set<number>();
  for (let i = 0; i < d.length; i += 64) seen.add((d[i]! << 16) | (d[i + 1]! << 8) | d[i + 2]!);
  return seen.size;
});

test("when the city can't load, the ring and the crew's map are drawn flat, in Zorion's own style", async ({ page }) => {
  const outside: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.hostname !== 'localhost' && u.protocol.startsWith('http')) outside.push(r.url()); });
  await page.route('**/city/v1/index.json', (r) => r.fulfill({ status: 503, body: 'down' }));
  await signIn(page, 'host-city-down@example.com');
  await expect(page.locator('.flatring svg.ring')).toBeVisible();
  await hostMeetup(page, ['Mia']);
  await press(page, 'Use my location');
  await expect(page.locator('.stage .layer:not(.city) canvas.city-canvas')).toBeVisible({ timeout: 25_000 });
  await expect(page.getByRole('img', { name: 'You', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: '© OpenStreetMap' })).toBeVisible();
  // The map can be slid by hand, and put back.
  await page.mouse.move(200, 150);
  await page.mouse.down();
  await page.mouse.move(120, 190, { steps: 4 });
  await page.mouse.up();
  await press(page, 'Recentre');
  await expect(page.getByRole('button', { name: 'Recentre' })).toHaveCount(0);
  expect(outside).toEqual([]);
});

test('abroad, the city is drawn from open map data', async ({ page, context }) => {
  const errors: string[] = [], asked = await serveTown(context);
  page.on('pageerror', (e) => errors.push(e.message));
  await context.setGeolocation({ latitude: 60.171, longitude: 24.944 });
  await signIn(page, 'host-abroad@example.com');
  await hostMeetup(page, ['Mia']);
  expect(asked).toEqual([]); // nothing is asked for before there's a meetup to show there
  await press(page, 'Use my location');
  await expect(page.getByRole('link', { name: 'OpenFreeMap' })).toBeVisible({ timeout: 25_000 });
  await expect(page.getByRole('link', { name: 'SLA', exact: true })).toHaveCount(0);
  await expect(page.getByRole('img', { name: 'You', exact: true })).toBeVisible();
  await expect(city(page)).toBeVisible();
  await expect.poll(() => asked.filter((u) => u.includes('/14/')).length, { timeout: 30_000 }).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test("abroad, a phone that can't show 3D gets the same town drawn flat", async ({ page, context }) => {
  const asked = await serveTown(context);
  await context.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, kind: string, ...more: unknown[]) => unknown;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...more: unknown[]) { return kind.startsWith('webgl') ? null : real.call(this, kind, ...more); } as typeof HTMLCanvasElement.prototype.getContext;
  });
  await context.setGeolocation({ latitude: 60.171, longitude: 24.944 });
  await signIn(page, 'host-abroad-flat@example.com');
  await hostMeetup(page, ['Mia']);
  await press(page, 'Use my location');
  await expect(page.getByRole('link', { name: 'OpenFreeMap' })).toBeVisible();
  await expect.poll(() => asked.filter((u) => /\/1[34]\//.test(u)).length, { timeout: 20_000 }).toBeGreaterThan(0);
  await expect.poll(() => colours(page), { timeout: 20_000 }).toBeGreaterThan(40);
});

test('a small phone, or one with its keyboard up, still shows the field and the button together', async ({ page, browser }) => {
  await page.setViewportSize({ width: 360, height: 460 });
  await page.goto('/');
  const seen = async (p: Page, ...what: string[]) => { for (const w of what) await expect(p.locator(w).first()).toBeInViewport({ ratio: 0.99 }); };
  await page.locator('input[type=email]').focus();
  await seen(page, 'input[type=email]', '.actions .btn');
  await signIn(page, 'host-small@example.com');
  const link = await hostMeetup(page, ['Mia']);
  const { page: mia } = await joinAs(browser, link, 'Mia');
  await mia.setViewportSize({ width: 320, height: 568 });
  await seen(mia, '.actions .btn');
  expect(await mia.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320); // nothing runs off the side
});
