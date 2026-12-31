// What both map engines draw on top of the map: the markers, and what the view should frame.
import { AVATAR_ART, AVATAR_VIEWBOX, type Avatar, ICONS } from '@zorion/core';
import type { MapData } from './meetupmap';

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const venueOf = (data: MapData) => (data.dest?.kind === 'place' ? data.places.find((p) => p.chosen) : undefined);

export interface Mark { el: HTMLElement; lng: number; lat: number; anchor: 'center' | 'bottom' }

// The pig only ever means you, at your exact start. The middle is a neutral ring; places to vote on
// are numbered; where you're meeting gets the pink pin with the winning food's icon. Others who share their
// pin show an initial and their name; everyone else is a rough area drawn on the map itself.
export function marks(data: MapData): Mark[] {
  const out: Mark[] = [];
  const add = (html: string, lng: number, lat: number, anchor: Mark['anchor'], label: string) => {
    const el = document.createElement('div');
    el.className = 'mk';
    el.innerHTML = html;
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', label);
    out.push({ el, lng, lat, anchor });
  };
  const venue = venueOf(data);
  const voting = !venue && data.places.length > 0;
  // Each marker's own box is the round part, centred on its point; labels hang outside it (see theme.css).
  if (data.middle && !venue) add(`<span class="mk-mid${voting ? ' small' : ''}"></span>${voting ? '' : '<span class="mk-tag light below">Middle</span>'}`, data.middle.lng, data.middle.lat, 'center', 'The middle');
  if (venue) {
    const icon = data.icon && ICONS[data.icon] ? `<svg x="9" y="7" width="22" height="22" viewBox="0 0 24 24">${ICONS[data.icon]}</svg>` : '<circle cx="20" cy="18" r="5" fill="#0b0b0d"></circle>';
    add(`<svg class="mk-venue" viewBox="0 0 40 50" width="44" height="55" aria-hidden="true"><path d="M20 48 C20 48 4 31 4 18 A16 16 0 1 1 36 18 C36 31 20 48 20 48 Z" fill="#ffa6fc" stroke="#0b0b0d" stroke-width="3" stroke-linejoin="round"></path>${icon}</svg><span class="mk-tag above">${esc(venue.name)}</span>`, venue.lng, venue.lat, 'bottom', `Meeting at ${venue.name}`);
  } else {
    for (const p of data.places) add(`<span class="mk-num">${p.n}</span>`, p.lng, p.lat, 'center', `${p.n}. ${p.name}`);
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

/** What the view frames: the place and you once it's set; the places while voting; otherwise everyone. */
export function framed(data: MapData): [number, number][] {
  const at = (p: { lng: number; lat: number }): [number, number] => [p.lng, p.lat];
  const venue = venueOf(data);
  const you = data.people.filter((p) => p.kind === 'you');
  if (venue) return [at(venue), ...(you.length ? you : data.people).map(at)];
  if (data.places.length) return [...data.places.map(at), ...(data.middle ? [at(data.middle)] : [])];
  return [...data.people.map(at), ...(data.middle ? [at(data.middle)] : [])];
}
