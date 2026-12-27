import { beforeAll, expect, it } from 'vitest';
import { testDb } from '@zorion/db/testing';
import type { Deps, Env } from './core';
import { createApp } from './index';

const env: Env = { DATABASE_URL: '', APP_ORIGIN: 'http://localhost:5173', SITE_ORIGIN: 'http://localhost:5174', PEPPER: 'test-pepper', TOTP_KEY: btoa('0123456789abcdef0123456789abcdef'), ENVIRONMENT: 'development' };
let deps: Partial<Deps>; let app: ReturnType<typeof createApp>;
const cookies = new Map<string, string>();
/** As a signed-in person (their email), or as Superior Niko's server (a token, or nothing). */
async function call(method: string, path: string, as: { email?: string; token?: string }, json?: unknown) {
  const res = await app.request(path, {
    method, body: json === undefined ? undefined : JSON.stringify(json),
    headers: { 'content-type': 'application/json', ...(as.token ? { authorization: `Bearer ${as.token}` } : {}), ...(as.email ? { 'x-zorion': '1', cookie: cookies.get(as.email) ?? '' } : {}) },
  });
  const cookie = res.headers.getSetCookie()[0]; if (as.email && cookie) cookies.set(as.email, cookie.split(';')[0]!);
  return { status: res.status, body: (await res.json()) as any };
}
const HOST = { email: 'host@example.com' }; const GUEST = { email: 'guest@example.com' };
const db = () => deps.db!;
async function signIn(who: { email: string }) {
  await call('POST', '/api/auth/email-code', who, who);
  await call('POST', '/api/auth/email-code/verify', who, { ...who, code: deps.outbox!.at(-1)!.text.match(/\d{6}/)![0] });
}
async function link(who: { email: string }) {
  const { code } = (await call('POST', '/api/account/niko', who, {})).body;
  return { code, token: (await call('POST', '/api/niko/exchange', {}, { code: `${code.slice(0, 4)}-${code.slice(4)}`.toLowerCase() })).body.token as string };
}
const ask = async (token: string, q: string, name?: string) => (await call('POST', '/api/niko/ask', { token }, { ask: q, name, tz: -480 })).body;

beforeAll(async () => {
  deps = { db: await testDb(), env, fetch: (async () => { throw new Error('no fetch'); }) as unknown as typeof fetch, now: () => new Date(), outbox: [] };
  app = createApp(deps);
  await signIn(HOST); await signIn(GUEST);
});

it('links with a code that works once and runs out, keeping only hashes', async () => {
  const { code, token } = await link(HOST);
  expect(code).toMatch(/^[2-9A-HJKMNP-Z]{8}$/); expect(token).toMatch(/^[\w-]{43}$/);
  expect(JSON.stringify(await db().query('select * from niko_links'))).not.toMatch(new RegExp(`${code}|${token}`));
  expect((await call('POST', '/api/niko/exchange', {}, { code })).status).toBe(400);
  const again = (await call('POST', '/api/account/niko', HOST, {})).body.code;
  expect((await call('POST', '/api/niko/ask', { token }, { ask: 'coming' })).status).toBe(200); // the old link holds until the new code is used
  await db().query("update niko_links set code_expires_at = now() - interval '1 second'");
  expect((await call('POST', '/api/niko/exchange', {}, { code: again })).status).toBe(400);
  expect((await call('GET', '/api/account/niko', HOST)).body).toEqual({ linked: true });
  expect((await call('GET', '/api/account/niko', GUEST)).body).toEqual({ linked: false });
  expect((await call('POST', '/api/account/niko', {}, {})).status).toBe(403);
});

it('says which meetups are coming and who is coming, and no more than their own screens show', async () => {
  const [host, guest] = await Promise.all([HOST, GUEST].map(async (w) => (await db().query('select id from users where email = $1', [w.email]))[0]!.id));
  const meet = async (name: string, status: string, startsAt: string | null) => (await db().query(
    "insert into meetups (host_id, link_token, name, time_zone, status, starts_at) values ($1, $2, $2, 'Asia/Singapore', $3, $4::timestamptz) returning id", [host, name, status, startsAt]))[0]!.id;
  const join = (m: string, name: string, rsvp: string, user: string | null, isHost = false) => db().query('insert into participants (meetup_id, name, is_host, user_id, rsvp, lat, lng) values ($1, $2, $3, $4, $5, 1.3521, 103.8198)', [m, name, isHost, user, rsvp]);
  const pizza = await meet('Pizza night', 'confirmed', '2036-01-05T11:30:00Z'); const over = await meet('Old one', 'ended', '2025-01-05T11:30:00Z'); const someday = await meet('Ramen someday', 'date_vote', null);
  for (const m of [pizza, over, someday]) await join(m, 'Hana', 'going', host, true);
  await join(pizza, 'Ben', 'going', guest); await join(pizza, 'Chidi', 'maybe', null); await join(pizza, 'Dee', 'none', null); await join(someday, 'Ben', 'no', guest);
  const place = (await db().query("insert into places (meetup_id, provider, provider_ref, name, lat, lng, longest_min, position) values ($1, 'osm', '1', 'Pizza 1', 1.3, 103.8, 10, 0) returning id", [pizza]))[0]!.id;
  await db().query('update meetups set chosen_place = $2 where id = $1', [pizza, place]);

  const h = (await link(HOST)).token; const g = (await link(GUEST)).token;
  expect(await ask(h, 'coming')).toEqual({
    say: 'Your next meetup is Pizza night, Sat 5 Jan, 7:30 pm at Pizza 1.',
    rows: [['Pizza night', 'Sat 5 Jan, 7:30 pm, Pizza 1, 2 going, you host'], ['Ramen someday', 'date to be set, 1 going, you host']],
  });
  expect((await ask(g, 'coming')).rows).toEqual([['Pizza night', 'Sat 5 Jan, 7:30 pm, Pizza 1, 2 going, you said going']]);
  expect(await ask(h, 'who', 'pizza')).toEqual({ say: 'Pizza night, Sat 5 Jan, 7:30 pm: 2 going, 1 maybe, 1 yet to reply.', rows: [['Going', 'You, Ben'], ['Maybe', 'Chidi'], ['No reply yet', 'Dee']] });
  expect(await ask(g, 'who', 'pizza')).toEqual({ say: '2 people are going to Pizza night. Only its host sees who.', rows: [] });
  expect((await ask(g, 'who', 'ramen')).say).toMatch(/can’t find a meetup/); // said no to it
  expect(await ask(h, 'trip', 'pizza')).toEqual({ say: expect.stringMatching(/^Your trip to Pizza 1 is about \d+ min \(.+\)\.$/), rows: [] });
  await db().query('update meetups set middle_lat = 1.31, middle_lng = 103.82 where id = $1', [pizza]);
  expect((await ask(h, 'trip', 'pizza')).rows.map((r: string[]) => [r[0], /^about \d+ min to the middle, /.test(r[1]!)])).toEqual([['Ben', true], ['Chidi', true], ['Dee', true]]);
  expect((await ask(g, 'trip')).rows).toEqual([]); // never anyone else's
  await db().query("insert into meetup_categories (meetup_id, key, name, icon, own, position) values ($1, 'ramen', 'Ramen', 'bowl', false, 0), ($2, 'pizza', 'Pizza', 'pizza', false, 0)", [someday, pizza]);
  await db().query("insert into date_options (meetup_id, starts_at) values ($1, '2036-02-01T11:00:00Z')", [someday]);
  expect(await ask(h, 'votes', 'ramen')).toMatchObject({ say: expect.stringMatching(/^Ramen someday is choosing its date\. 1 person answered/), rows: [[expect.stringContaining('1 Feb'), '1 vote: you']] });
  expect((await ask(g, 'votes', 'pizza')).say).toMatch(/^The vote for Pizza night is over: Pizza 1, /);
  expect(JSON.stringify(await Promise.all(['coming', 'who', 'votes', 'trip'].map((q) => ask(h, q))))).not.toMatch(/1\.35|103\.8/);
  await db().query('update niko_links set everything = false'); // as links from before are
  for (const q of ['votes', 'trip']) expect((await ask(h, q)).say).toMatch(/new code/);
  expect((await ask(h, 'who')).rows.length).toBe(3);
});

it('takes only a live token, only so often, and ends with the link, the account or a suspension', async () => {
  const { token } = await link(HOST);
  for (const t of ['x'.repeat(43), 'short']) expect((await call('POST', '/api/niko/ask', { token: t }, { ask: 'coming' })).status).toBe(401);
  expect((await call('POST', '/api/niko/ask', { token }, { ask: 'delete' })).status).toBe(422);
  expect((await call('GET', '/api/meetups', { token })).status).toBe(401); // it opens nothing else
  await db().query('update niko_links set asked = 120'); expect((await call('POST', '/api/niko/ask', { token }, { ask: 'coming' })).status).toBe(429);
  await db().query("update niko_links set hour = now() - interval '1 hour'"); expect((await call('POST', '/api/niko/ask', { token }, { ask: 'coming' })).status).toBe(200);
  await db().query("update users set status = 'suspended' where email = $1", [HOST.email]); expect((await call('POST', '/api/niko/ask', { token }, { ask: 'coming' })).status).toBe(401);
  await db().query("update users set status = 'active'");
  expect((await call('DELETE', '/api/niko', { token })).status).toBe(200); expect((await call('POST', '/api/niko/ask', { token }, { ask: 'coming' })).status).toBe(401);
  const guest = (await link(GUEST)).token;
  expect((await call('POST', '/api/account/niko/end', GUEST, {})).status).toBe(200); expect((await call('POST', '/api/niko/ask', { token: guest }, { ask: 'coming' })).status).toBe(401);
  await link(GUEST); await call('POST', '/api/account/delete', GUEST, GUEST); expect(await db().query('select 1 as x from niko_links')).toEqual([]);
});
