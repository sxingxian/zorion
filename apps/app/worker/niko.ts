import { Hono } from 'hono';
import { z } from 'zod';
import { type Db, type Row, one } from '@zorion/db';
import { type App, type C, Fail, body, requireUser } from './core';
import { hmac, randomBytes, randomToken, sha256 } from './crypto';
import { whenText } from './mail';

/**
 * Superior Niko's questions about someone's meetups, for a person who linked it (0013_superior_niko.sql). Look only,
 * and never more than their own screens show: a host hears who replied what; a guest hears only how many are going.
 * Never anyone's starting point, trip time, email or meetup link.
 */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // no 0/O, 1/I/L
const HOURLY = 120;
interface Answer { say: string; rows: Array<[string, string]>; /** What Superior Niko may offer next, by a name it knows. */ next?: 'new' }

const codeHash = (c: C, code: string) => hmac(c.get('deps').env.PEPPER, `niko-code:${code}`);
function makeCode(): string {
  let out = '';
  while (out.length < 8) for (const b of randomBytes(16)) if (b < 248 && out.length < 8) out += ALPHABET[b % 31]; // 248 = 8 × 31, so every letter is equally likely
  return out;
}

/** From the person's own account: make a code, see whether it is linked, end it. */
export const accountNiko = new Hono<App>();
accountNiko.get('/', async (c) => {
  const user = requireUser(c);
  return c.json({ linked: !!(await one(c.get('deps').db, 'select 1 as x from niko_links where user_id = $1 and token_hash is not null', [user.id])) });
});
accountNiko.post('/', async (c) => {
  const user = requireUser(c);
  const code = makeCode();
  await c.get('deps').db.query(
    `insert into niko_links (user_id, code_hash, code_expires_at) values ($1, $2, now() + interval '10 minutes')
     on conflict (user_id) do update set code_hash = excluded.code_hash, code_expires_at = excluded.code_expires_at`,
    [user.id, await codeHash(c, code)],
  );
  return c.json({ code }); // shown once
});
accountNiko.post('/end', async (c) => {
  const user = requireUser(c);
  await c.get('deps').db.query('delete from niko_links where user_id = $1', [user.id]);
  return c.json({ ok: true });
});

/** Superior Niko's server, with its own token: not a session, and no other route takes it. */
export const niko = new Hono<App>();
niko.post('/exchange', async (c) => {
  const code = (await body(c, z.object({ code: z.string().max(40) }))).code.toUpperCase().replace(/[^0-9A-Z]/g, '');
  const token = randomToken();
  // One statement, so a code can't be used twice. Tries aren't counted: a limit for all would let anyone block everyone,
  // and guessing one of 31^8 codes within its ten minutes is hopeless.
  const [row] = await c.get('deps').db.query(
    `update niko_links set code_hash = null, code_expires_at = null, token_hash = $2, linked_at = now(), hour = null, asked = 0
     where code_hash = $1 and code_expires_at > now() returning user_id`,
    [await codeHash(c, code), await sha256(token)],
  );
  if (!row) throw new Fail(400, 'wrong_code', "That code isn't right, or it has run out.");
  return c.json({ token }, 201);
});
niko.post('/ask', async (c) => {
  const userId = await holder(c);
  const { ask, name } = await body(c, z.object({ ask: z.enum(['coming', 'who']), name: z.string().max(80).default('') }));
  const { db } = c.get('deps');
  const mine = await comingUp(db, userId);
  return c.json(ask === 'coming' ? list(mine) : await who(db, mine, name));
});
niko.delete('/', async (c) => {
  await c.get('deps').db.query('delete from niko_links where user_id = $1', [await holder(c)]);
  return c.json({ ok: true });
});

async function holder(c: C): Promise<string> {
  const token = /^Bearer ([\w-]{43})$/.exec(c.req.header('authorization') ?? '')?.[1];
  const [row] = token
    ? await c.get('deps').db.query(
      `update niko_links n set asked = case when n.hour = date_trunc('hour', now()) then n.asked + 1 else 1 end, hour = date_trunc('hour', now())
       from users u where n.token_hash = $1 and u.id = n.user_id and u.status = 'active' returning n.user_id, n.asked`,
      [await sha256(token)],
    )
    : [];
  if (!row) throw new Fail(401, 'ended', 'This link has ended.');
  if (row.asked > HOURLY) throw new Fail(429, 'too_many', 'Too many questions this hour.');
  return row.user_id;
}

// ---------- the answers ----------
/** Meetups they host or joined while signed in, that aren't over and that they haven't said no to; soonest first. */
const comingUp = (db: Db, userId: string): Promise<Row[]> => db.query(
  `select m.id, m.name, m.status, m.starts_at, m.time_zone, p.is_host, p.rsvp,
     (select count(*)::int from participants x where x.meetup_id = m.id and x.rsvp = 'going') as going,
     (select pl.name from places pl where pl.id = m.chosen_place and m.status = 'confirmed') as place
   from participants p join meetups m on m.id = p.meetup_id
   where p.user_id = $1 and m.status <> 'ended' and p.rsvp <> 'no' and (m.starts_at is null or m.starts_at > now() - interval '3 hours')
   order by m.starts_at nulls last, m.created_at desc limit 20`,
  [userId],
);
const whenOf = (m: Row) => whenText(m.starts_at, m.time_zone);

function list(all: Row[]): Answer {
  const next = all[0];
  if (!next) return { say: 'You have no meetups coming up.', rows: [], next: 'new' };
  const say = next.starts_at ? `Your next meetup is ${next.name}, ${whenOf(next)}${next.place ? ` at ${next.place}` : ''}.` : `${next.name} has no date yet.`;
  return { say, rows: all.map((m) => [m.name, [whenOf(m), m.place, `${m.going} going`, m.is_host ? 'you host' : m.rsvp === 'none' ? 'you haven’t replied' : `you said ${m.rsvp}`].filter(Boolean).join(', ')]) };
}

const plain = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
async function who(db: Db, all: Row[], name: string): Promise<Answer> {
  if (!all.length) return { say: 'You have no meetups coming up.', rows: [], next: 'new' };
  const want = plain(name);
  const m = want ? (all.find((x) => plain(x.name) === want) ?? all.find((x) => plain(x.name).includes(want))) : all[0];
  if (!m) return { say: `I can’t find a meetup coming up called “${name.trim()}”.`, rows: [] };
  if (!m.is_host) return { say: `${m.going} ${m.going === 1 ? 'person is' : 'people are'} going to ${m.name}. Only its host sees who.`, rows: [] };
  const people = await db.query('select name, is_host, rsvp from participants where meetup_id = $1 order by is_host desc, created_at, name', [m.id]);
  const those = (rsvp: string) => people.filter((p) => p.rsvp === rsvp).map((p) => (p.is_host ? 'You' : p.name));
  const rows = ([['Going', 'going'], ['Maybe', 'maybe'], ['Can’t come', 'no'], ['No reply yet', 'none']] as const).map(([label, rsvp]): [string, string] => [label, those(rsvp).join(', ')]).filter(([, who]) => who);
  return { say: `${m.name}, ${whenOf(m)}: ${those('going').length} going, ${those('maybe').length} maybe, ${those('none').length} yet to reply.`, rows };
}
