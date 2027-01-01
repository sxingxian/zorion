// What both map engines draw on top of the map: the markers, and what the view should frame.
import { AVATAR_ART, AVATAR_VIEWBOX, type Avatar, ICONS } from '@zorion/core';

/** What the server sends for the crew map (see worker/crewmap.ts). */
export interface MapData {
  avatar?: string; // your pig
  icon?: string | null; // the winning food option's icon
  people: Array<{ id: string; kind: 'you' | 'shared' | 'rough'; name: string | null; lat: number; lng: number; host: boolean }>;
  middle: { lat: number; lng: number } | null;
  places: Array<{ id: string; n: number; name: string; lat: number; lng: number; chosen: boolean }>;
  dest: { kind: 'middle' | 'place'; lat: number; lng: number } | null;
  routes: Array<{ id: string; kind: 'you' | 'shared' | 'rough'; line: [number, number][]; source: string }>;
  centre: { lat: number; lng: number } | null;
  roughRadius: number;
  singapore: boolean;
}

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const venueOf = (data: MapData) => (data.dest?.kind === 'place' ? data.places.find((p) => p.chosen) : undefined);

export interface Mark { el: HTMLElement; lng: number; lat: number; anchor: 'center' | 'bottom'; place?: string }

// The pig only ever means you, at your exact start. Places to vote on
// are numbered; where you're meeting gets the pink pin with the winning food's icon. Others who share their
// pin show an initial and their name; everyone else is a rough area drawn on the map itself.
// Zorion's ring, which the map draws, is the middle, so it only needs its name.
export function marks(data: MapData): Mark[] {
  const out: Mark[] = [];
  const add = (html: string, lng: number, lat: number, anchor: Mark['anchor'], label: string, place?: string) => {
    const el = document.createElement('div');
    el.className = 'mk';
    el.innerHTML = html;
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', label);
    out.push({ el, lng, lat, anchor, place });
  };
  const venue = venueOf(data);
  const voting = !venue && data.places.length > 0;
  // Each marker's own box is the round part, centred on its point; labels hang outside it (see theme.css).
  if (data.middle && !venue) add(`<span class="mk-spot"></span>${voting ? '' : '<span class="mk-tag light below">Middle</span>'}`, data.middle.lng, data.middle.lat, 'center', 'The middle');
  if (venue) {
    const icon = data.icon && ICONS[data.icon] ? `<svg x="9" y="7" width="22" height="22" viewBox="0 0 24 24" color="#0b0b0d">${ICONS[data.icon]}</svg>` : '<circle cx="20" cy="18" r="5" fill="#0b0b0d"></circle>';
    add(`<svg class="mk-venue" viewBox="0 0 40 50" width="44" height="55" aria-hidden="true"><path d="M20 48 C20 48 4 31 4 18 A16 16 0 1 1 36 18 C36 31 20 48 20 48 Z" fill="currentColor" stroke="#0b0b0d" stroke-width="3" stroke-linejoin="round"></path>${icon}</svg><span class="mk-tag above">${esc(venue.name)}</span>`, venue.lng, venue.lat, 'bottom', `Meeting at ${venue.name}`);
  } else {
    for (const p of data.places) add(`<span class="mk-num">${p.n}</span>`, p.lng, p.lat, 'center', `${p.n}. ${p.name}`, p.id);
  }
  for (const p of data.people) {
    if (p.kind === 'shared') add(`<span class="mk-ini">${esc([...(p.name ?? '?')][0]!.toUpperCase())}</span><span class="mk-tag light right">${esc(p.name ?? '')}</span>`, p.lng, p.lat, 'center', p.name ?? '');
  }
  const you = data.people.find((p) => p.kind === 'you');
  if (you) {
    const pig = (data.avatar && data.avatar in AVATAR_ART ? data.avatar : 'plain') as Avatar;
    add(`<span class="mk-you"><svg viewBox="${AVATAR_VIEWBOX}" width="38" height="38" aria-hidden="true">${AVATAR_ART[pig]}</svg></span><span class="mk-tag below">You</span>`, you.lng, you.lat, 'center', 'You');
  }
  return out;
}

/** Hides the word "Middle" while your pig stands on it: half a word behind the pig reads as a mistake. */
export function untangle(shown: Mark[], at: (m: Mark) => readonly [number, number]): void {
  const word = shown[0]?.el.querySelector<HTMLElement>('.mk-spot + .mk-tag'), you = shown.find((m) => m.el.querySelector('.mk-you'));
  if (!word) return;
  const [x, y] = at(shown[0]!), [u, v] = you ? at(you) : [Infinity, Infinity];
  word.style.visibility = Math.abs(x - u) < 62 && v - y > -50 && v - y < 44 ? 'hidden' : '';
}

/** What the view frames: the place and you once it's set; the places while voting; otherwise everyone. */
export function framed(data: MapData): [number, number][] {
  const at = (p: { lng: number; lat: number }): [number, number] => [p.lng, p.lat];
  const venue = venueOf(data);
  const you = data.people.filter((p) => p.kind === 'you');
  if (venue) return [at(venue), ...(you.length ? you : data.people).map(at)];
  if (data.places.length) return [...data.places.map(at), ...(data.middle ? [at(data.middle)] : [])];
  return [...data.people.map(at), ...(data.middle ? [at(data.middle)] : [])];
}
