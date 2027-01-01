import { type CSSProperties, type KeyboardEvent, type PointerEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type Lenis from 'lenis';
import { canDraw } from '@zorion/city/tile';
import { ART, AVATAR_ART, AVATAR_VIEWBOX, DEFAULT_PLANS, ICONS, type Plans, TRAVEL_LABEL, formatPrice } from '@zorion/core';
import type { Options, Plan, mount } from './landingcity';
import './landing.css';

// The landing page is a meetup you can play: eight scenes over the app's own 3D Singapore, one camera that follows the
// scroll. Built to the approved mockup. The city (landingcity.ts) loads after the words; until then, and on devices
// that can't draw it, each scene shows a picture of itself (stills/, made by scripts/landing-stills.mjs).

const FOOD = [['ramen', 'Ramen'], ['izakaya', 'Izakaya'], ['pizza', 'Pizza'], ['tacos', 'Tacos'], ['cocktail', 'Cocktails'], ['bar', 'Bar']] as const;
/** What the made-up friends vote for; the first vote is the visitor's own. */
const VOTES = [['ramen', 'pizza'], ['ramen', 'tacos', 'cocktail'], ['izakaya', 'pizza', 'bar']];
/** Where everyone starts, in tens of metres from Kampong Glam. The visitor comes first. Four, as many as a Free meetup holds (Plans, 1 Jan 2027). */
const PEOPLE = [['You', -62, -34], ['Mia', 52, -44], ['Jun', -14, 84], ['Ana', 64, 22]] as const;
const CREW: Options['people'] = PEOPLE.map(([, dx, dz]) => ({ dx, dz }));
/** What the city works out for those starts, shown until it has loaded. */
const PLAN: Plan = { longest: 12, you: 11, places: [[0, 'Lucky Trotter', 11, 13], [1, 'Midnight Oven', 9, 13], [3, 'Fair Middle', 13, 14], [6, 'Poetry Corner', 12, 16], [4, 'Star Table', 6, 16]].map(([id, name, you, longest]) => ({ id, name, you, longest }) as Plan['places'][number]) };
const STEPS = [['Invite', 1], ['Food', 2], ['Place', 3], ['Confirmed', 5]] as const;
const STEP_AT = [-1, 0, 1, 2, 2, 3, 4, 4];
const LAST = 7;
const NIGHT_FROM = 2; // the scene where night falls, once every vote is in
const UPRIGHT = '(max-width: 899px), (max-aspect-ratio: 21/20)'; // the same line as landing.css

const STILLS = import.meta.glob<string>('./stills/*.webp', { eager: true, query: '?url&no-inline', import: 'default' });
const still = (name: string) => STILLS[`./stills/${name}.webp`];
/** Which part of a wide picture to keep when the window is narrower, in %: where its ring or map is. */
const KEEP = [50, 69, 69, 67, 68, 69, 25, 50];

const SEG = (2 * Math.PI * 35) / PEOPLE.length;
const dash = (n: number) => `${`${SEG - 5} 5 `.repeat(n)}0 300`;
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const draw = (inner: string, viewBox: string, w: number, h = w) => <svg viewBox={viewBox} width={w} height={h} aria-hidden="true" dangerouslySetInnerHTML={{ __html: inner }} />;
const icon = (name: string, size = 28) => draw(ICONS[name]!, '0 0 24 24', size);

/** The made-up meetup is always a week or so away: "Fri 8 Jan, 8:00 PM". */
function friday(now = new Date()) {
  const d = new Date(now);
  d.setDate(d.getDate() + (((5 - d.getDay() + 7) % 7) || 7));
  const part = (o: Intl.DateTimeFormatOptions) => d.toLocaleDateString('en-GB', o);
  return `${part({ weekday: 'short' })} ${d.getDate()} ${part({ month: 'short' })}, 8:00 PM`;
}

/** What Free and Pro include, as set in the admin portal. */
function planRows({ free, pro, price }: Plans): Array<[string, string, string]> {
  const yes = (v: boolean) => (v ? 'Yes' : 'No');
  const travel = (m: Plans['free']['travel']) => m.map((x, i) => (i ? TRAVEL_LABEL[x].toLowerCase() : TRAVEL_LABEL[x])).join(', ');
  const meetups = (n: number) => (n ? `${n} at a time` : 'No limit');
  const rows: Array<[string, string, string] | false> = [
    ['Ads', free.ads ? 'Shown' : 'None', pro.ads ? 'Shown' : 'None'],
    ['Group size', `Up to ${free.groupSize}`, `Up to ${pro.groupSize}`],
    (free.activeMeetups > 0 || pro.activeMeetups > 0) && ['Meetups', meetups(free.activeMeetups), meetups(pro.activeMeetups)],
    ['Trip times', travel(free.travel), travel(pro.travel)],
    ['Guests pick how they travel', yes(free.guestTravel), yes(pro.guestTravel)],
    ['Your own food options', yes(free.ownCategories), yes(pro.ownCategories)],
    ['Gold theme', yes(free.goldTheme), yes(pro.goldTheme)],
    (price.monthly > 0 || price.yearly > 0) && ['Price', 'S$0', [price.monthly && `${formatPrice(price.monthly)} a month`, price.yearly && `${formatPrice(price.yearly)} a year`].filter(Boolean).join(' or ')],
  ];
  return rows.filter((r) => r !== false);
}

interface Config { appUrl: string; contactEmail: string | null; plans: Plans }

export function Landing() {
  const [config, setConfig] = useState<Config | null>(null);
  useEffect(() => { fetch('/api/public/config').then((r) => (r.ok ? r.json() : null)).then(setConfig).catch(() => {}); }, []);
  const app = config?.appUrl ?? 'https://zorionapp.midnightpoetry.studio';

  const [at, setAt] = useState(0); // the scene in view
  const [view, setView] = useState<'loading' | 'live' | 'pictures'>('loading');
  const [dark, setDark] = useState(false);
  const [keys, setKeys] = useState<string[]>(['ramen', 'izakaya']);
  const [voted, setVoted] = useState(1);
  const [plan, setPlan] = useState(PLAN);
  const [picked, setPicked] = useState<number | null>(null);

  const all = voted >= PEOPLE.length;
  const night = at > NIGHT_FROM || (at === NIGHT_FROM && all);
  const places = plan.places;
  const spot = places.find((q) => q.id === picked) ?? places[0]!;
  const count = (k: string, friends = VOTES.length) => (keys.includes(k) ? 1 : 0) + VOTES.slice(0, friends).filter((v) => v.includes(k)).length;
  const [winKey, winName] = FOOD.reduce((a, b) => (count(b[0]) > count(a[0]) || (count(b[0]) === count(a[0]) && keys.includes(b[0]) && !keys.includes(a[0])) ? b : a));

  const root = useRef<HTMLDivElement>(null);
  const sky = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const pins = useRef<HTMLDivElement>(null);
  const city = useRef<ReturnType<typeof mount>>(undefined);
  const lenis = useRef<Lenis>(undefined);
  const all$ = useCallback((q: string) => [...(root.current?.querySelectorAll<HTMLElement>(q) ?? [])], []);

  // ---------- what the scroll moves directly, without redrawing the page ----------
  const fade = useCallback(() => {
    const scenes = all$('.lp-scene'), h = window.innerHeight, y = window.scrollY;
    // How far each scene is from filling the window, in windows. One taller than the window counts as here until its end.
    const away = scenes.map((n) => { const into = y - n.offsetTop; return Math.max(0, -into, into - Math.max(0, n.offsetHeight - h)) / h; });
    const show = (i: number, from: number, to: number) => clamp((to - away[i]!) / (to - from));
    all$('.lp-col').forEach((n, i) => { n.style.opacity = String(i ? show(i, 0.25, 0.5) : show(0, 0.1, 0.28)); }); // the first ones rise towards the headline, so they leave sooner
    // What keeps the words readable goes only after they have.
    const back = (i: number) => show(i, 0.4, 0.65), story = y >= scenes[1]!.offsetTop && y <= scenes[5]!.offsetTop;
    for (const [q, v] of [['left', story ? 1 : Math.max(back(1), back(5))], ['right', back(6)], ['low', Math.max(back(0), back(LAST))]] as const) for (const n of all$(`.lp-scrim.${q}`)) n.style.opacity = String(v);
  }, [all$]);
  /** The headline sets behind the skyline as you leave, and the name rises behind it at the end. */
  const words = useCallback((p: number, shift: readonly [number, number] = [0, 0]) => {
    const [title] = all$('.lp-stage > h1'), [sign] = all$('.lp-sign'), rise = clamp((p - 6.35) / 0.65);
    if (title) Object.assign(title.style, { transform: `translateY(${shift[0]}px)`, opacity: String(clamp(1 - (p - 0.12) / 0.4)) });
    if (sign) Object.assign(sign.style, { transform: `translateY(calc(${shift[1]}px + ${(1 - rise) ** 3 * 75}%))`, opacity: rise ? '1' : '0' });
  }, [all$]);

  const scrolled = useCallback((jump = false) => {
    const tops = all$('.lp-scene').map((n) => n.offsetTop), y = window.scrollY;
    let i = 0;
    while (i < LAST && y >= tops[i + 1]!) i++;
    const p = i === LAST ? LAST : i + (y - tops[i]!) / Math.max(1, tops[i + 1]! - tops[i]!);
    fade();
    if (city.current) city.current.scroll(p, jump); else words(p);
    setAt(Math.round(p));
  }, [all$, fade, words]);
  useEffect(() => {
    const move = () => scrolled();
    move();
    window.addEventListener('scroll', move, { passive: true });
    window.addEventListener('resize', move);
    return () => { window.removeEventListener('scroll', move); window.removeEventListener('resize', move); };
  }, [scrolled]);

  // ---------- the city, once the words have painted ----------
  useEffect(() => {
    if (!canDraw()) { setView('pictures'); return; }
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    let gone = false;
    const stop = () => { city.current?.destroy(); city.current = undefined; };
    const onFail = () => { stop(); setView('pictures'); scrolled(); };
    const put = (n: Element | undefined, pos: { x: number; y: number; on: boolean } | null, show: number) => {
      if (!(n instanceof HTMLElement)) return;
      const on = !!pos?.on && show > 0.02;
      n.style.visibility = on ? 'visible' : 'hidden';
      if (on) { n.style.transform = `translate(${pos.x}px, ${pos.y}px)`; n.style.opacity = String(show); }
    };
    const timer = setTimeout(() => import('./landingcity').then((m) => {
      if (gone) return;
      city.current = m.mount(stage.current!, {
        people: CREW, sky: sky.current!, still: calm.matches,
        onPlan: setPlan,
        onReady: () => setView('live'),
        onFail,
        onFrame: (project, s) => {
          words(s.p, [s.horizon - s.from[0], s.horizon - s.from[1]]);
          const near = (i: number) => clamp(1.9 - Math.abs(s.p - i) * 3.4), kids = [...pins.current!.children];
          const [who, rest] = [kids.slice(0, PEOPLE.length), kids.slice(PEOPLE.length)];
          who.forEach((n, i) => put(n, project(s.people[i]!), near(3)));
          put(rest[0], project(s.hub), near(3));
          s.places.forEach((q, i) => put(rest[1 + i], project(q.at, 3), near(4)));
          put(rest[6], s.spot && project(s.spot, 2.2), near(5));
        },
      });
      scrolled(true);
    }).catch(() => { if (!gone) onFail(); }), 350);
    const onCalm = () => city.current?.setStill(calm.matches);
    calm.addEventListener('change', onCalm);
    return () => { gone = true; clearTimeout(timer); calm.removeEventListener('change', onCalm); stop(); };
  }, [words, scrolled]);

  // Smooth wheel scrolling, loaded last and left out for reduced motion.
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let gone = false;
    import('lenis').then(({ default: Smooth }) => { if (!gone) lenis.current = new Smooth({ autoRaf: true }); }).catch(() => {});
    return () => { gone = true; lenis.current?.destroy(); lenis.current = undefined; };
  }, []);
  const go = (i: number) => {
    const n = all$('.lp-scene')[i]!;
    if (lenis.current) lenis.current.scrollTo(n); else n.scrollIntoView();
  };

  // ---------- the story ----------
  useEffect(() => { // friends vote one by one while their scene is in view
    if (at < NIGHT_FROM) { setVoted(1); return; }
    if (at > NIGHT_FROM) { setVoted(PEOPLE.length); return; }
    if (all) return;
    const t = setTimeout(() => setVoted((n) => n + 1), 520);
    return () => clearTimeout(t);
  }, [at, voted, all]);
  useEffect(() => {
    city.current?.set({ lit: at === 1 ? Math.min(1, keys.length) : at === NIGHT_FROM ? voted : PEOPLE.length, night, gold: at === 6, chosen: spot.id });
  }, [at, keys, voted, night, spot.id, view]);
  useEffect(() => { // the words change colour as the edge of the night passes them, not before
    const t = setTimeout(() => setDark(night), view !== 'live' || matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : night ? 820 : 520);
    return () => clearTimeout(t);
  }, [night, view]);

  const flip = (k: string) => setKeys((was) => (was.includes(k) ? was.filter((x) => x !== k) : [...was.slice(was.length < 3 ? 0 : 1), k]));
  const grab = (i: number) => (e: PointerEvent<HTMLButtonElement>) => {
    const n: HTMLButtonElement = e.currentTarget, id = e.pointerId, from = stage.current!.getBoundingClientRect(), off = new AbortController();
    if (e.button !== 0) return;
    e.preventDefault();
    n.setPointerCapture(id);
    n.focus({ preventScroll: true });
    const to = (x: globalThis.PointerEvent, done: boolean) => { if (x.pointerId === id) city.current?.drag(i, x.clientX - from.left, x.clientY - from.top, done); };
    n.addEventListener('pointermove', (x) => to(x, false), { signal: off.signal });
    for (const end of ['pointerup', 'pointercancel'] as const) n.addEventListener(end, (x) => { if (x.pointerId !== id) return; off.abort(); if (end === 'pointerup') to(x, true); }, { signal: off.signal });
  };
  const nudge = (i: number) => (e: KeyboardEvent) => {
    const d = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key];
    if (d) { e.preventDefault(); city.current?.nudge(i, ...d); }
  };

  const rows = useMemo(() => planRows(config?.plans ?? DEFAULT_PLANS), [config]);
  const top = Math.max(...places.map((q) => q.longest)) * 1.08;
  const picture = (name: string, keep: number, first = false) => (
    <picture key={name}><source media={UPRIGHT} srcSet={still(`tall-${name}`)} /><img src={still(`wide-${name}`)} alt="" fetchPriority={first ? 'high' : 'auto'} style={{ '--keep': `${keep}%` } as CSSProperties} /></picture>
  );

  return (
    <div className="lp" ref={root} data-at={at} data-dark={dark || undefined} data-view={view}>
      <header className="lp-head">
        <div className="lp-brand">{draw(ART.headChefRim!, '-6 -14 132 126', 40, 39)}<span className="lp-t">Zorion</span></div>
        <ol className="lp-steps" aria-label="How a meetup goes">{STEPS.map(([name, i], k) => <li key={name} className={k < STEP_AT[at]! ? 'on' : k === STEP_AT[at] ? 'on now' : ''}><button onClick={() => go(i)} aria-current={k === STEP_AT[at] ? 'step' : undefined}><i />{name}</button></li>)}</ol>
        <a className="lp-btn small" href={app}>Start a meetup</a>
      </header>

      <main>
        <div className="lp-stage">
          {view !== 'live' && (at === 0 || at === LAST) && picture(at ? 'nightsky' : 'daysky', 50)}
          <div ref={sky} aria-hidden="true" />
          <h1 className="lp-t lp-word">Meet in <br />the middle.</h1>
          <div className="lp-t lp-word lp-sign" aria-hidden="true">Zorion</div>
          {view !== 'live' && picture(String(at), KEEP[at]!, at === 0)}
          <div ref={stage} role="img" aria-label="A 3D map of Singapore. Zorion, a black pig in a chef's hat, stands in a ring of light." />
          <div className="lp-scrim left"><i /><i /></div>
          <div className="lp-scrim right" />
          <div className="lp-shade" />
          <div className="lp-scrim low"><i /><i /></div>
        </div>

        <div className="lp-pins"><div ref={pins}>
          {PEOPLE.map(([name], i) => (
            <button key={name} className="lp-pin who" aria-label={`${name}: drag, or use the arrow keys, to change the starting point`} onPointerDown={grab(i)} onKeyDown={nudge(i)}>
              {i ? <span className="lp-ini">{name[0]}</span> : <span className="lp-me">{draw(AVATAR_ART.plain, AVATAR_VIEWBOX, 38, 37)}</span>}<span className="lp-tag">{name}</span>
            </button>
          ))}
          <div className="lp-pin mid" aria-hidden="true"><span className="lp-tag">Middle</span></div>
          {[0, 1, 2, 3, 4].map((i) => <div key={i} className="lp-pin" aria-hidden="true"><span className={`lp-num${places[i]?.id === spot.id ? ' on' : ''}`}>{i + 1}</span></div>)}
          <div className="lp-pin venue" aria-hidden="true">
            <svg viewBox="0 0 40 50" width="48" height="60"><path d="M20 48 C20 48 4 31 4 18 A16 16 0 1 1 36 18 C36 31 20 48 20 48 Z" fill="currentColor" stroke="#0b0b0d" strokeWidth="3" strokeLinejoin="round" /><svg x="9" y="7" width="22" height="22" viewBox="0 0 24 24" color="#0b0b0d" dangerouslySetInnerHTML={{ __html: ICONS[winKey]! }} /></svg>
            <span className="lp-tag">{spot.name}</span>
          </div>
        </div></div>

        <section className="lp-scene first"><div className="lp-col">
          <p className="lp-p"><strong>Good fortune, fair walk.</strong> Zorion finds a place to eat that's a fair walk for everyone in your group.</p>
          <div className="lp-btns"><a className="lp-btn" href={app}>Start a meetup</a><button className="lp-btn two" onClick={() => go(1)}>Try it here</button></div>
          <p className="lp-m">Free to host. Friends join from a link.</p>
        </div></section>

        <section className="lp-scene"><div className="lp-col">
          <h2 className="lp-t lp-h2">Pick the food. Send one link.</h2>
          <p className="lp-p">Offer up to six options and vote first. Go on, pick up to three.</p>
          <div className="lp-plates">{FOOD.map(([k, name]) => <button key={k} className="lp-plate" aria-pressed={keys.includes(k)} onClick={() => flip(k)}><span className="lp-rim"><span>{icon(k)}</span></span>{name}</button>)}</div>
        </div></section>

        <section className="lp-scene"><div className="lp-col">
          <h2 className="lp-t lp-h2">Friends vote from the link.</h2>
          <p className="lp-p">They tap their name and vote in the browser. No account, no app.</p>
          <div className="lp-plates">{FOOD.map(([k, name]) => {
            const n = count(k, voted - 1);
            return <div key={k} className={`lp-plate${all && k === winKey ? ' won' : ''}`}><span className="lp-rim"><svg viewBox="0 0 76 76" aria-hidden="true"><circle cx="38" cy="38" r="35" strokeDasharray={dash(PEOPLE.length)} /><circle cx="38" cy="38" r="35" strokeDasharray={dash(n)} /></svg><span>{icon(k)}</span></span><span>{name} <b>{n}</b></span></div>;
          })}</div>
          <p className="lp-p lp-status" role="status">{all ? `${winName} wins with ${count(winKey)} votes.` : `${voted} of ${PEOPLE.length} voted`}</p>
        </div></section>

        <section className="lp-scene"><div className="lp-col">
          <h2 className="lp-t lp-h2">Zorion finds the fair middle.</h2>
          <p className="lp-p">He keeps the longest walk as short as he can.{view !== 'pictures' && ' Drag anyone and the middle moves.'}</p>
          <div className="lp-walks" role="status">
            <div><div className="lp-m">Longest walk</div><div className="lp-t">{plan.longest} min</div></div>
            <div><div className="lp-m">You</div><div className="lp-t">{plan.you} min</div></div>
          </div>
          <p className="lp-m">In a real meetup, friends show as rough areas unless they share their pin. Starting points are deleted when it ends.</p>
        </div></section>

        <section className="lp-scene"><div className="lp-col">
          <h2 className="lp-t lp-h2">Pick a place nearby.</h2>
          <p className="lp-p">The fairest walk comes first. Choose one, or shortlist a few and let everyone vote.</p>
          <div className="lp-places">{places.map((q, i) => (
            <button key={q.id} className="lp-row" aria-pressed={q.id === spot.id} aria-label={`${q.name}. Longest walk ${q.longest} minutes, you ${q.you}`} onClick={() => setPicked(q.id)}>
              <span className="lp-dot">{i + 1}</span><span>{q.name}</span><span className="lp-trip"><i /><b style={{ left: `${(q.longest / top) * 100}%` }} /><b className="me" style={{ left: `${(q.you / top) * 100}%` }} /></span><span>{q.longest} min</span>
            </button>
          ))}</div>
          <p className="lp-m lp-key"><span><b className="me" />You</span><span><b />Longest walk</span></p>
        </div></section>

        <section className="lp-scene"><div className="lp-col">
          <h2 className="lp-t lp-h2">It's on.</h2>
          <p className="lp-p">The same link now shows the plan and the way there.</p>
          <dl className="lp-facts">{[['Meetup', 'Midnight poetry party'], ['When', friday()], ['Where', spot.name], ['Food', winName], ['Longest walk', `${spot.longest} min`]].map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}</dl>
        </div></section>

        <section className="lp-scene pro" id="pro"><div className="lp-col">
          <h2 className="lp-t lp-h2">Pro</h2>
          <p className="lp-p">Hosting is free. Pro removes the ads and adds more.</p>
          <table className="lp-table">
            <thead><tr><th scope="col"><span className="only-read">Feature</span></th><th scope="col">Free</th><th scope="col">Pro</th></tr></thead>
            <tbody>{rows.map(([k, f, p]) => <tr key={k}><th scope="row">{k}</th><td>{f}</td><td>{p}</td></tr>)}</tbody>
          </table>
          <div className="lp-btns"><a className="lp-btn gold" href={`${app}/pro`}>Go Pro</a><a className="lp-btn two" href={app}>Start free</a></div>
          <p className="lp-m">You pay through Stripe. Zorion never sees your card.</p>
        </div></section>

        <section className="lp-scene last"><div className="lp-col">
          <h2 className="lp-t">Where are your friends coming from?</h2>
          <a className="lp-btn" href={app}>Start a meetup</a>
          <nav className="lp-foot" aria-label="Legal"><span>A Midnight Poetry Studio app</span><a href="/privacy">Privacy</a><a href="/terms">Terms</a>{config?.contactEmail && <a href={`mailto:${config.contactEmail}`}>Contact</a>}</nav>
        </div></section>
      </main>
      <a className="lp-credit" href="https://www.openstreetmap.org/copyright">Map data © OpenStreetMap, SLA</a>
    </div>
  );
}
