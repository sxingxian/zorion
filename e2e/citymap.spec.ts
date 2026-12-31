import { type Page, expect, test } from '@playwright/test';
import { hostMeetup, joinAs, press, signIn } from './helpers';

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

test("when the city can't load, the ring is drawn flat and the usual map takes over", async ({ page }) => {
  await page.route('**/city/v1/index.json', (r) => r.fulfill({ status: 503, body: 'down' }));
  await signIn(page, 'host-city-down@example.com');
  await expect(page.locator('.flatring svg.ring')).toBeVisible();
  await hostMeetup(page, ['Mia']);
  await press(page, 'Use my location');
  await expect(page.locator('.stage .maplibregl-map, .stage svg.flatmap').first()).toBeVisible({ timeout: 25_000 });
  await expect(page.locator('canvas.city-canvas')).toHaveCount(0);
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
