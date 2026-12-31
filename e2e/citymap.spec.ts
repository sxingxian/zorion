import { type Page, expect, test } from '@playwright/test';
import { hostMeetup, signIn, tap } from './helpers';

/** The app as it is once an admin has picked Zorion's own map, without changing the setting for the other tests. */
async function withZorionMap(page: Page) {
  await page.route('**/api/config', async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    await route.fulfill({ response: res, json: { ...json, maps: { ...json.maps, sg: 'zorion' } } });
  });
}

test("Zorion's own Singapore map draws from the app's own address, in light and dark", async ({ page }) => {
  const outside: string[] = [], errors: string[] = [], tiles: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.hostname !== 'localhost' && u.protocol.startsWith('http')) outside.push(r.url()); if (u.pathname.endsWith('.zct')) tiles.push(u.pathname); });
  page.on('pageerror', (e) => errors.push(e.message));
  await withZorionMap(page);
  await signIn(page, 'host-city@example.com');
  await hostMeetup(page, ['Mia']);
  await page.reload();
  await tap(page, 'Use my location');
  await expect(page.getByText('From your location')).toBeVisible();
  const map = page.locator('.mapwrap:visible').first();
  await map.scrollIntoViewIfNeeded();
  await expect(map.locator('canvas.city-canvas')).toBeVisible({ timeout: 20_000 });
  outside.length = 0; // until someone has a start, the meetup isn't in Singapore yet and the world map shows
  await expect(map.getByRole('link', { name: '© OpenStreetMap' })).toBeVisible();
  await expect(map.getByRole('link', { name: 'SLA', exact: true })).toBeVisible();
  await expect(map.getByRole('img', { name: 'You', exact: true })).toBeVisible();
  await expect.poll(() => tiles.length, { timeout: 20_000 }).toBeGreaterThan(3);
  // Following the device from light to dark starts the city again, once.
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('.app')).toHaveAttribute('data-mode', 'dark');
  await expect(map.locator('canvas.city-canvas')).toHaveCount(1, { timeout: 20_000 });
  expect(errors).toEqual([]);
  expect(outside).toEqual([]);
});

test("when Zorion's map can't load, the usual map takes over", async ({ page }) => {
  await withZorionMap(page);
  await page.route('**/city/v1/index.json', (r) => r.fulfill({ status: 503, body: 'down' }));
  await signIn(page, 'host-city-down@example.com');
  await hostMeetup(page, ['Mia']);
  await page.reload();
  await tap(page, 'Use my location');
  const map = page.locator('.mapwrap:visible').first();
  await map.scrollIntoViewIfNeeded();
  await expect(map.locator('.maplibregl-map, svg.flatmap').first()).toBeVisible({ timeout: 25_000 });
  await expect(map.locator('canvas.city-canvas')).toHaveCount(0);
});
