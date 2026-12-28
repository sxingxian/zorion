import { Hono } from 'hono';
import { z } from 'zod';
import { TRAVEL_LABEL, travelMinutes } from '@zorion/core';
import { type Db, type Row, one } from '@zorion/db';
import { type App, type C, Fail, body, requireUser } from './core';
import { hmac, randomBytes, randomToken, sha256 } from './crypto';
import { whenText } from './mail';
import { type Loaded, load, modeOf, summarise, tripMinutes } from './meetups';

/**
 * Superior Niko's questions about someone's meetups, for a person who linked it (0013_superior_niko.sql). Look only,
 * and never more than their own screens show: a host hears who replied and voted what, and how far each person is from
 * the middle; a guest hears how many are going, and their own trip. Votes and trips only for a link made with a code that
 * said so (`everything`); Superior Niko keeps those apart from its AI unless the person says otherwise there. Never a
 * guest's starting point, their time to a known place, an email or a meetup link.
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
    `update niko_links set code_hash = null, code_expires_at = null, token_hash = $2, linked_at = now(), hour = null, asked = 0, everything = true
     where code_hash = $1 and code_expires_at > now() returning user_id`,
    [await codeHash(c, code), await sha256(token)],
  );
  if (!row) throw new Fail(400, 'wrong_code', "That code isn't right, or it has run out.");
  return c.json({ token }, 201);
});
niko.post('/ask', async (c) => {
  const { userId, everything } = await holder(c);
  const { ask, name } = await body(c, z.object({ ask: z.enum(['coming', 'who', 'votes', 'trip']), name: z.string().max(80).default('') }));
  const { db } = c.get('deps');
  const mine = await comingUp(db, userId);
  if (ask === 'coming') return c.json(list(mine));
  if (ask !== 'who' && !everything) return c.json(OLDER);
  if (!mine.length) return c.json(NONE);
  const m = meant(mine, name);
  if (!m) return c.json({ say: `I can’t find a meetup coming up called “${name.trim()}”.`, rows: [] });
  if (ask === 'who') return c.json(await who(db, m));
  const L = (await load(db, { id: m.id }))!;
  const me = L.people.find((p) => p.user_id === userId && p.is_host === m.is_host)!;
  return c.json(ask === 'votes' ? votes(L, m, me) : trip(L, m, me));
});
niko.delete('/', async (c) => {
  await c.get('deps').db.query('delete from niko_links where user_id = $1', [(await holder(c)).userId]);
  return c.json({ ok: true });
});

async function holder(c: C): Promise<{ userId: string; everything: boolean }> {
  const token = /^Bearer ([\w-]{43})$/.exec(c.req.header('authorization') ?? '')?.[1];
  const [row] = token
    ? await c.get('deps').db.query(
      `update niko_links n set asked = case when n.hour = date_trunc('hour', now()) then n.asked + 1 else 1 end, hour = date_trunc('hour', now())
       from users u where n.token_hash = $1 and u.id = n.user_id and u.status = 'active' returning n.user_id, n.asked, n.everything`,
      [await sha256(token)],
    )
    : [];
  if (!row) throw new Fail(401, 'ended', 'This link has ended.');
  if (row.asked > HOURLY) throw new Fail(429, 'too_many', 'Too many questions this hour.');
  return { userId: row.user_id, everything: row.everything === true };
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
const NONE: Answer = { say: 'You have no meetups coming up.', rows: [], next: 'new' };
const OLDER: Answer = { say: 'This link only covers your meetups and who is coming. To let me see votes and trips too, end it on Zorion’s page here, then link again with a new code from Zorion.', rows: [] };
const whenOf = (m: Row) => whenText(m.starts_at, m.time_zone);

function list(all: Row[]): Answer {
  const next = all[0];
  if (!next) return NONE;
  const say = next.starts_at ? `Your next meetup is ${next.name}, ${whenOf(next)}${next.place ? ` at ${next.place}` : ''}.` : `${next.name} has no date yet.`;
  return { say, rows: all.map((m) => [m.name, [whenOf(m), m.place, `${m.going} going`, m.is_host ? 'you host' : m.rsvp === 'none' ? 'you haven’t replied' : `you said ${m.rsvp}`].filter(Boolean).join(', ')]) };
}

const plain = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const meant = (all: Row[], name: string): Row | undefined => {
  const want = plain(name);
  return want ? (all.find((x) => plain(x.name) === want) ?? all.find((x) => plain(x.name).includes(want))) : all[0];
};
async function who(db: Db, m: Row): Promise<Answer> {
  if (!m.is_host) return { say: `${m.going} ${m.going === 1 ? 'person is' : 'people are'} going to ${m.name}. Only its host sees who.`, rows: [] };
  const people = await db.query('select name, is_host, rsvp from participants where meetup_id = $1 order by is_host desc, created_at, name', [m.id]);
  const those = (rsvp: string) => people.filter((p) => p.rsvp === rsvp).map((p) => (p.is_host ? 'You' : p.name));
  const rows = ([['Going', 'going'], ['Maybe', 'maybe'], ['Can’t come', 'no'], ['No reply yet', 'none']] as const).map(([label, rsvp]): [string, string] => [label, those(rsvp).join(', ')]).filter(([, who]) => who);
  return { say: `${m.name}, ${whenOf(m)}: ${those('going').length} going, ${those('maybe').length} maybe, ${those('none').length} yet to reply.`, rows };
}

const n = (count: number, what: string) => `${count} ${what}${count === 1 ? '' : 's'}`;
/** What is being voted on. The host sees the counts, and who can make which date; a guest sees the choices and their own pick. */
function votes(L: Loaded, m: Row, me: Row): Answer {
  const s = summarise(L);
  const short = L.places.filter((p) => p.shortlisted);
  const count = (tally: Array<{ key: string; votes: number }>, key: string) => tally.find((t) => t.key === key)?.votes ?? 0;
  if (L.m.status === 'date_vote' || (L.dates.length && !L.m.starts_at)) {
    const rows = L.dates.map((d): [string, string] => [whenText(d.starts_at, L.m.time_zone), m.is_host ? `${n(count(s.dateTally, d.id), 'vote')}: ${L.people.filter((p) => p.is_host || p.dates.includes(d.id)).map((p) => (p.is_host ? 'you' : p.name)).join(', ')}` : me.dates.includes(d.id) ? 'you can make it' : 'you haven’t picked it']);
    return { say: `${m.name} is choosing its date. ${n(s.dateAnswered, 'person').replace('persons', 'people')} answered so far.`, rows };
  }
  if (L.m.status === 'confirmed') return { say: `The vote for ${m.name} is over: ${m.place ?? 'the plan is set'}, ${whenOf(m)}.`, rows: [] };
  if (short.length && (m.is_host || L.m.status === 'place_vote')) return {
    say: `${m.name} is choosing its place, from ${short.length}.`,
    rows: short.map((p) => [p.name, m.is_host ? n(count(s.placeTally, p.id), 'vote') : me.place === p.id ? 'your pick' : 'not your pick']),
  };
  if (L.cats.length < 2) return { say: `Nothing is being voted on for ${m.name} right now.`, rows: [] };
  return { say: `${m.name} is choosing what kind of place.`, rows: L.cats.map((k) => [k.name, m.is_host ? n(count(s.categoryTally, k.key), 'vote') : me.categories.includes(k.key) ? 'you picked it' : 'you didn’t pick it']) };
}

/** The person's own trip; for the host also how far each person is from the middle, as their screen has it, and nothing nearer. */
function trip(L: Loaded, m: Row, me: Row): Answer {
  const by = (p: Row) => TRAVEL_LABEL[modeOf(L, p)].toLowerCase();
  const seen = L.m.chosen_place && (m.is_host || L.m.status === 'confirmed') ? L.places.filter((p) => p.id === L.m.chosen_place) : m.is_host || L.m.status === 'place_vote' ? L.places.filter((p) => p.shortlisted) : [];
  const middle = L.m.middle_lat === null ? null : { lat: L.m.middle_lat as number, lng: L.m.middle_lng as number };
  const own = seen.map((p): [string, string] => [p.name, `about ${tripMinutes(L, me, p)} min`]);
  const say = me.lat === null ? `You haven’t said where you start from for ${m.name}.`
    : !own.length ? `${m.name} has no place yet, so there is no trip to work out.`
      : own.length === 1 ? `Your trip to ${own[0]![0]} is ${own[0]![1]} (${by(me)})${me.start_label ? `, from ${me.start_label}` : ''}.` : `Your trip for ${m.name}, ${by(me)}, depends on the place.`;
  const others = m.is_host && middle ? L.people.filter((p) => !p.is_host && p.lat !== null).map((p): [string, string] => [p.name, `about ${travelMinutes({ lat: p.lat, lng: p.lng }, middle, modeOf(L, p))} min to the middle, ${by(p)}`]) : [];
  return { say, rows: [...(me.lat !== null && own.length > 1 ? own : []), ...others] };
}
