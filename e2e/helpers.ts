import { createHmac } from 'node:crypto';
import { type Browser, type Page, expect } from '@playwright/test';

export const APP = 'http://localhost:5173';
export const SITE = 'http://localhost:5174';

/** Clicks the button whose whole label is exactly this text. */
export async function press(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name, exact: true }).locator('visible=true').first().click();
}

/** Clicks the first button or link that contains the text. */
export async function tap(page: Page, text: string | RegExp): Promise<void> {
  await page.locator('button:visible, a:visible, [role=button]:visible, [role=radio]:visible').filter({ hasText: text }).first().click();
}

/** Types a code into its boxes (sign-in codes, guest codes). The last character sends it. */
export async function typeCode(page: Page, code: string): Promise<void> {
  await page.locator('.codes input').pressSequentially(code);
}

/** The newest sign-in code "emailed" to this address. The demo keeps emails in memory instead of sending them. */
export async function emailedCode(page: Page, email: string): Promise<string> {
  const { outbox } = await (await page.request.get(`${APP}/api/dev/outbox`)).json();
  const mail = [...outbox].reverse().find((m: { to: string }) => m.to === email);
  return mail.text.match(/\d{6}/)[0];
}

/** What only a signed-in host sees: the way to their account, on Home. */
export const atHome = (page: Page) => page.getByRole('link', { name: 'Account', exact: true });

export async function signIn(page: Page, email: string, open = true): Promise<void> {
  if (open) await page.goto(APP);
  await page.locator('input[type=email]').fill(email);
  await press(page, 'Continue');
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await typeCode(page, await emailedCode(page, email));
  // A new account is offered a password once.
  const skip = page.getByRole('button', { name: 'Skip', exact: true });
  await expect(skip.or(atHome(page))).toBeVisible();
  if (await skip.isVisible()) await skip.click();
  await expect(atHome(page)).toBeVisible();
}

/** The guest link shown on the host's screen. */
export async function linkOn(page: Page): Promise<string> {
  await expect(page.getByText('Copy link')).toBeVisible();
  return `http://${(await page.locator('body').innerText()).match(/localhost:5173\/j\/[A-Za-z0-9_-]+/)![0]}`;
}

export async function addPeople(page: Page, names: string[]): Promise<void> {
  await press(page, 'Add a person');
  for (const name of names) {
    await page.getByLabel('Their name').fill(name);
    await press(page, 'Add');
  }
}

/** Creates a fixed-date meetup, votes as host and shares it. Returns the guest link. */
export async function hostMeetup(page: Page, invitees: string[]): Promise<string> {
  await tap(page, 'New meetup');
  await page.getByLabel('Name', { exact: true }).fill('Midnight poetry party');
  await addPeople(page, invitees);
  await press(page, 'Create');
  await expect(page.getByRole('heading', { name: 'Your vote' })).toBeVisible();
  await tap(page, 'Pizza');
  await tap(page, 'Ramen');
  await press(page, 'Vote');
  await press(page, 'Share');
  return linkOn(page);
}

/** A guest in their own browser: picks a name and returns the page and their code. */
export async function joinAs(browser: Browser, link: string, name: string, at = { latitude: 1.305, longitude: 103.83 }): Promise<{ page: Page; code: string }> {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['geolocation'], geolocation: at, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.goto(link);
  await page.getByRole('radio', { name, exact: true }).click();
  await press(page, `I'm ${name}`);
  await expect(page.getByText('Your code')).toBeVisible();
  return { page, code: (await page.locator('[data-code]').innerText()).trim() };
}

/** A guest's first screen: the reply, where they start from, and on to the food vote. */
export async function reply(page: Page, answer: 'Going' | 'Maybe'): Promise<void> {
  await page.getByRole('radio', { name: answer }).click();
  await press(page, 'Use my location');
  await expect(page.getByText('From your location')).toBeVisible();
  await press(page, 'Continue');
  await expect(page.getByRole('heading', { name: 'Your vote' })).toBeVisible();
}
/** Votes for these foods. */
export async function voteFor(page: Page, ...foods: string[]): Promise<void> {
  for (const f of foods) await tap(page, f);
  await press(page, 'Vote');
  await expect(page.getByRole('heading', { name: /^(You're in|That's everyone)$/ })).toBeVisible();
}

/** A 6-digit authenticator code for a base32 key (RFC 6238, 30 seconds, SHA-1). */
export function totp(base32: string, at = Date.now()): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of base32.replace(/=+$/, '')) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => Number.parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const mac = createHmac('sha1', key).update(counter).digest();
  const o = mac[mac.length - 1]! & 15;
  return String((mac.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** Emails the demo "sent" to an address, oldest first. */
export async function mailsTo(page: Page, email: string): Promise<Array<{ subject: string; text: string }>> {
  const { outbox } = await (await page.request.get(`${APP}/api/dev/outbox`)).json();
  return outbox.filter((m: { to: string }) => m.to === email);
}

/** Plays Telegram's part: the person opens the bot link and presses Start in a private chat. */
export async function pressStartInTelegram(page: Page, botLink: string, chatId: number): Promise<void> {
  const start = new URL(botLink).searchParams.get('start');
  const res = await page.request.post(`${APP}/api/webhooks/telegram`, {
    headers: { 'x-telegram-bot-api-secret-token': 'demo-telegram-secret' },
    data: { update_id: chatId, message: { message_id: 1, text: `/start ${start}`, chat: { id: chatId, type: 'private' } } },
  });
  expect(res.status()).toBe(200);
}

/** Messages the demo "sent" to a Telegram chat, oldest first. */
export async function telegramTo(page: Page, chatId: number): Promise<Array<{ subject: string; text: string }>> {
  const { outbox } = await (await page.request.get(`${APP}/api/dev/outbox`)).json();
  return outbox.filter((m: { to: string }) => m.to === `telegram:${chatId}`);
}

/**
 * Fails when two framed boxes (buttons, fields, cards, switches...) are stacked with less than 6px between them.
 * Rows of a list (divided by lines) and the sticky action bar over scrolling content are meant to touch.
 */
export async function expectRoomBetween(page: Page, where: string) {
  await page.waitForTimeout(500);
  const found = await page.evaluate(() => {
    const sel = 'button, a, input, select, textarea, [class*="card"], .switch, .confirm, .chip, .note, .pick, .opt, .kpi, .box, .panel, .banner, .tile, .chips, .grid2 > *, .copyrow, .consent';
    const framed = (e: Element) => {
      const cs = getComputedStyle(e); const r = e.getBoundingClientRect();
      if (r.width < 8 || r.height < 8 || cs.visibility === 'hidden' || cs.display === 'none') return false;
      return parseFloat(cs.borderTopWidth) > 0 || parseFloat(cs.borderBottomWidth) > 0 || (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent') || cs.boxShadow !== 'none';
    };
    const skip = '.seg button, .parts, .days, .stage, .city-credit, .head, .tbl, nav, .pager, .list > *, .r, .actions';
    // With a dialog open, only what is in it counts: the page underneath is covered.
    const root = document.querySelector('[role=dialog][aria-modal=true]') ?? document;
    const els = [...root.querySelectorAll(sel)].filter((e) => framed(e) && !e.closest(skip));
    const name = (e: Element) => `${e.tagName.toLowerCase()} "${(e.textContent || (e as HTMLInputElement).placeholder || '').trim().slice(0, 24)}"`;
    const out: string[] = [];
    for (const a of els) for (const b of els) {
      if (a === b || a.contains(b) || b.contains(a)) continue;
      const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
      const gap = rb.top - ra.bottom;
      if (Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left) > 12 && gap > -1.5 && gap < 6) out.push(`${name(a)} above ${name(b)}: ${gap.toFixed(1)}px`);
    }
    return [...new Set(out)];
  });
  expect(found, `boxes with no room between them on ${where}`).toEqual([]);
}

