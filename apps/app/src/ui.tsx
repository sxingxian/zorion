import { type ReactNode, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ART, AVATAR_ART, AVATAR_VIEWBOX, type Avatar, ICONS } from '@zorion/core';
import { Link, Look, api, openPro, useConfig } from './lib';
import { MapCredit, setDeckTop } from './stage';

const svg = (inner: string, viewBox: string, size: number, ratio = 1, label?: string) => (
  <svg viewBox={viewBox} width={size} height={Math.round(size * ratio)} style={{ flex: 'none' }} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} dangerouslySetInnerHTML={{ __html: inner }} />
);

/** Zorion the black pig. Chef hat on the pink theme, star shades on gold. A light rim keeps him visible on dark. Drawn by scripts/mascot.mjs. */
export function Mascot({ size = 64, full = false, bob = false, label }: { size?: number; full?: boolean; bob?: boolean; label?: string }) {
  const { theme, mode } = useContext(Look);
  const star = theme === 'gold';
  const dark = mode === 'dark';
  const art = full ? (star ? ART.fullStarRim : dark ? ART.fullChefRim : ART.fullChef) : star ? (dark ? ART.headStarRim : ART.headStar) : dark ? ART.headChefRim : ART.headChef;
  const el = full ? svg(art!, '0 -22 240 254', size, 254 / 240, label) : svg(art!, '-6 -14 132 126', size, 126 / 132, label);
  return bob ? <span className="bob" style={{ display: 'flex', flex: 'none' }}>{el}</span> : el;
}

export const Icon = ({ name, size = 26 }: { name: string; size?: number }) => svg(ICONS[name] ?? ICONS.star!, '0 0 24 24', size);
const line = (d: string, size = 20, w = 2.5) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" style={{ flex: 'none' }}>
    <path d={d} fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
export const Check = ({ size = 18 }: { size?: number }) => line('M5 12.5 L10 17.5 L19 7', size, 3);
export const Chevron = () => line('M9 5 L16 12 L9 19', 18);
export const Plus = () => line('M12 5 V19 M5 12 H19', 18);
export const Back = () => line('M15 5 L8 12 L15 19', 20);
export const Pencil = () => line('M4 20h4L19 9l-4-4L4 16v4z M13.5 6.5l4 4', 20, 2.2);
export const Bin = () => line('M5 7 H19 M9.5 7 V4.5 H14.5 V7 M7 7 L8 20 H16 L17 7 M10.5 11 V16 M13.5 11 V16', 20, 2);
export const Minus = () => line('M6 12 H18', 20, 2.6);
export const Cross = () => line('M6 6 L18 18 M18 6 L6 18', 18);

/** A host's pig: the picture they picked in Account. The one being picked wiggles. */
export function Pig({ avatar, size = 40, motion = 'none', label, delay = 0, ringed }: { avatar?: string | null; size?: number; motion?: 'bob' | 'wiggle' | 'none'; label?: string; delay?: number; ringed?: boolean }) {
  const art = AVATAR_ART[(avatar as Avatar) in AVATAR_ART ? (avatar as Avatar) : 'chef'];
  return (
    <span className={`pig ${ringed ? 'ringed' : ''}`} style={{ width: size, height: size }} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <svg viewBox={AVATAR_VIEWBOX} width={Math.round(size * 0.86)} height={Math.round(size * 0.86)} className={motion === 'none' ? undefined : motion} style={{ animationDelay: `${delay}ms` }} dangerouslySetInnerHTML={{ __html: art }} />
    </span>
  );
}

/** The ring of light, drawn flat: one segment per person, the first `lit` of them on. */
export function Ring({ people, lit, size, stroke = 4 }: { people: number; lit: number; size: number | string; stroke?: number }) {
  const n = Math.max(1, people), r = 45 - stroke / 2, each = 1000 / n, gap = n > 1 ? Math.min(26, each * 0.25) : 0, on = Math.min(lit, n);
  const dash = (k: number) => (k ? `${Array(k).fill(`${each - gap} ${gap}`).join(' ')} 0 2000` : '0 2000');
  return (
    <svg className="ring" viewBox="0 0 90 90" width={size} height={size} strokeWidth={stroke} aria-hidden="true">
      <circle cx="45" cy="45" r={r} stroke="var(--off)" pathLength={1000} strokeDasharray={dash(n)} />
      <circle cx="45" cy="45" r={r} stroke="var(--lit)" pathLength={1000} strokeDasharray={dash(on)} />
    </svg>
  );
}

// ---------- the frame of every screen: a header over the city, and a deck of content under it ----------
export interface StepsAt { names: string[]; current: number }
function Steps({ names, current }: StepsAt) {
  return (
    <ol className="steps" aria-label={`Step ${current + 1} of ${names.length}: ${names[current]}`}>
      {names.map((n, i) => <li key={n} className={i < current ? 'done' : i === current ? 'now' : ''} aria-current={i === current ? 'step' : undefined}><i /><span>{n}</span></li>)}
    </ol>
  );
}
export const hostSteps = ['Invite', 'Food', 'Place', 'Confirmed'];
export const guestSteps = (dateVote: boolean) => [dateVote ? 'Dates' : 'Reply', 'Food', 'Place', 'Confirmed'];

/** Zorion's name on the left, for the screens that aren't about one meetup. */
export const Brand = ({ to, children }: { to?: string; children?: ReactNode }) => {
  const inner = <><Mascot size={36} /><b>Zorion</b></>;
  return <header className="head">{to ? <Link to={to} className="brand" aria-label="Zorion, your meetups">{inner}</Link> : <span className="brand">{inner}</span>}{children}</header>;
};
export function Header({ back, onBack, steps, right, pig }: { back?: string; onBack?: () => void; steps?: StepsAt; right?: ReactNode; pig?: ReactNode }) {
  return (
    <header className="head">
      {onBack ? <button className="round" aria-label="Back" onClick={onBack}><Back /></button> : back ? <Link to={back} className="round" aria-label="Back"><Back /></Link> : steps && !pig ? <span className="gap44" /> : null}
      {pig}
      {steps && <Steps {...steps} />}
      {right ?? (steps && !pig ? <span className="gap44" /> : <span />)}
    </header>
  );
}

/**
 * The content of a screen. `name` says which screen it is: a new one starts at the top and eases in.
 * A wide window has two columns: the children (what this is) with `end` (what to do next) under them, and `side`
 * (what to pick or read) beside both. Anywhere narrower they follow one another: children, side, end.
 * `map` leaves more of the city showing, for screens about where people are.
 */
export function Deck({ name, map, side, end, children }: { name: string; map?: boolean; side?: ReactNode; end?: ReactNode; children: ReactNode }) {
  const el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
    const measure = () => { if (el.current) setDeckTop(el.current.offsetTop + (el.current.offsetParent as HTMLElement | null ?? el.current).offsetTop); };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el.current!);
    watch.observe(document.documentElement);
    return () => watch.disconnect();
  }, [name]);
  return <main className={`deck ${map ? 'map' : ''}`}><div ref={el} key={name} className={`deck-in ${side ? 'two' : ''}`}>{side ? <><div className="main">{children}</div><div className="aside">{side}</div><div className="end">{end}</div></> : <>{children}{end}</>}</div><MapCredit /></main>;
}

/** The big words at the top of a deck. `over` is the line above (which meetup this is), `sub` the line below. */
export function Title({ children, over, sub, side, size = '' }: { children: ReactNode; over?: ReactNode; sub?: ReactNode; side?: ReactNode; size?: '' | 'big' | 'huge' | 'hero' }) {
  return (
    <div className="title">
      <div>{over && <p className="over">{over}</p>}<h1 className={`t ${size}`}>{children}</h1>{sub && <p className="m">{sub}</p>}</div>
      {side && <span className="side">{side}</span>}
    </div>
  );
}

/** The buttons at the end of a screen. They stay in reach at the bottom of a phone. */
export const Actions = ({ children }: { children: ReactNode }) => <div className="actions">{children}</div>;

export function Btn({ children, onClick, to, kind, disabled, busy, className = '', type = 'button' }: { children: ReactNode; onClick?: () => void; to?: string; kind?: 'second' | 'text'; disabled?: boolean; busy?: boolean; className?: string; type?: 'button' | 'submit' }) {
  const cls = `btn ${kind ?? ''} ${className}`;
  if (to && !disabled) return <Link to={to} className={cls}>{children}</Link>;
  return <button type={type} className={cls} onClick={onClick} disabled={disabled || busy} aria-busy={busy || undefined}>{busy && !kind ? 'One moment…' : children}</button>;
}

export function Field({ label, value, onChange, max, type = 'text', placeholder, autoComplete, inputMode, big, focus }: { label: string; value: string; onChange: (v: string) => void; max?: number; type?: string; placeholder?: string; autoComplete?: string; inputMode?: 'numeric' | 'email' | 'text'; big?: boolean; focus?: boolean }) {
  const id = useId();
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { if (focus) box.current?.focus({ preventScroll: true }); }, [focus]);
  return (
    <div className="field">
      <label className="l" htmlFor={id}>{label}{max && [...value].length > max * 0.7 && <span aria-hidden="true">{[...value].length} of {max}</span>}</label>
      <input ref={box} id={id} className={`input ${big ? 'name t' : ''}`} type={type} value={value} maxLength={max} placeholder={placeholder} autoComplete={autoComplete} inputMode={inputMode} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/**
 * A code: one box per character over a single field, so pasting and "from Messages" fill it in one go.
 * The last character sends it. After a wrong code the boxes shake and empty.
 */
export function Codes({ length, value, onChange, onFull, digits = true, label, wrong, locked }: { length: number; value: string; onChange: (v: string) => void; onFull?: (v: string) => void; digits?: boolean; label: string; wrong?: boolean; locked?: boolean }) {
  const clean = (s: string) => (digits ? s.replace(/\D/g, '') : s.toUpperCase().replace(/[^2-9A-HJ-NP-Z]/g, '')).slice(0, length);
  const type = (raw: string) => { const next = clean(raw); if (next === value) return; onChange(next); if (next.length === length) onFull?.(next); };
  return (
    <div className={`codes ${length === 4 ? 'four' : ''} ${wrong && !value ? 'shake' : ''}`}>
      <div aria-hidden="true">{Array.from({ length }, (_, i) => <span key={i} className={`t wide ${i < value.length ? 'in' : i === value.length && !locked ? 'next' : ''}`}>{value[i] ?? ''}</span>)}</div>
      <input aria-label={label} value={value} readOnly={locked} autoFocus inputMode={digits ? 'numeric' : 'text'} autoComplete={digits ? 'one-time-code' : 'off'} autoCapitalize="characters" autoCorrect="off" spellCheck={false} maxLength={length + 4} onChange={(e) => type(e.target.value)} />
    </div>
  );
}

/** One line of a list. With `on` it's a choice; with `to` or `onClick` it opens something. */
export function Row({ title, meta, lead, children, to, onClick, on, radio, disabled, label }: { title: ReactNode; meta?: ReactNode; lead?: ReactNode; children?: ReactNode; to?: string; onClick?: () => void; on?: boolean; radio?: boolean; disabled?: boolean; label?: string }) {
  const inner = <>{lead}<span className="grow">{title}{meta && <span className="m">{meta}</span>}</span>{children}</>;
  if (to) return <Link to={to} className="r" aria-label={label}>{inner}</Link>;
  if (!onClick) return <div className="r">{inner}</div>;
  const aria = on === undefined ? {} : radio ? { role: 'radio' as const, 'aria-checked': on } : { 'aria-pressed': on };
  return <button type="button" className="r" {...aria} aria-label={label} onClick={onClick} disabled={disabled}>{inner}</button>;
}
/** The round mark at the start of a choice: a number, or a tick when it's on. */
export const Dot = ({ on, children }: { on: boolean; children?: ReactNode }) => <span className={`dot ${on || children ? '' : 'line'}`}>{children ?? <Check />}</span>;

export function Switch({ on, onChange, title, meta }: { on: boolean; onChange: (v: boolean) => void; title: string; meta?: string }) {
  return (
    <button type="button" className="r switch" role="switch" aria-checked={on} onClick={() => onChange(!on)}>
      <span className="grow">{title}{meta && <span className="m">{meta}</span>}</span><i aria-hidden="true" />
    </button>
  );
}

/** A choice of a few words. A locked one comes with Pro and opens the Pro sheet. */
export function Pills<T extends string>({ label, value, onChange, options, tall }: { label: string; value: T | ''; onChange: (v: T) => void; options: Array<{ value: T; label: string; locked?: boolean }>; tall?: boolean }) {
  return (
    <div className={options.some((o) => o.locked) ? 'wraps' : `pills ${tall ? 'tall' : ''}`} role="radiogroup" aria-label={label} style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => (o.locked
        ? <button key={o.value} type="button" className="pill line" onClick={openPro}>{o.label} <span className="tag">Pro</span></button>
        : <button key={o.value} type="button" className="pill" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}>{o.label}</button>))}
    </div>
  );
}

export interface PlateItem { key: string; name: string; icon: string; on?: boolean; won?: boolean; votes?: number; note?: string }
/** The food options as plates. Each has its own ring: a segment for every vote it has. */
export function Plates({ items, people, onPick, small, radio }: { items: PlateItem[]; people: number; onPick?: (key: string) => void; small?: boolean; radio?: boolean }) {
  return (
    <div className={`plates ${small ? 'small' : ''}`} {...(radio ? { role: 'radiogroup', 'aria-label': 'Food' } : {})}>
      {items.map((f) => {
        const inner = (
          <>
            <span className="ringed" style={{ width: small ? 68 : 92, height: small ? 68 : 92 }}><Ring people={people} lit={f.votes ?? 0} size="100%" stroke={5} /><span><Icon name={f.icon} size={small ? 26 : 34} /></span></span>
            <span>{f.name}{f.votes !== undefined && <em> {f.votes}</em>}{f.note && <span className="m" style={{ display: 'block', fontWeight: 400, fontSize: 13 }}>{f.note}</span>}</span>
          </>
        );
        const label = f.votes === undefined ? undefined : `${f.name}, ${f.votes} ${f.votes === 1 ? 'vote' : 'votes'}`;
        return onPick
          ? <button key={f.key} type="button" className="plate" {...(radio ? { role: 'radio', 'aria-checked': !!f.on } : { 'aria-pressed': !!f.on })} aria-label={label} onClick={() => onPick(f.key)}>{inner}</button>
          : <div key={f.key} className={`plate ${f.won ? 'won' : ''}`} role="group" aria-label={label}>{inner}</div>;
      })}
    </div>
  );
}

export const Note = ({ children }: { children: ReactNode }) => <p className="note">{children}</p>;
export const Oops = ({ children }: { children: ReactNode }) => (children ? <p className="err" role="alert">{children}</p> : null);
export const Facts = ({ rows }: { rows: Array<[string, ReactNode]> }) => <dl className="facts">{rows.map(([k, v]) => <div key={k}><dt className="l">{k}</dt><dd>{v}</dd></div>)}</dl>;

/** A first-party sponsored spot. Shown when no Google ad can be. */
export function Sponsored({ placement, category, show = true }: { placement: string; category?: string | null; show?: boolean }) {
  const [ad, setAd] = useState<{ name: string; url: string | null } | null>(null);
  useEffect(() => {
    if (!show) return;
    let live = true;
    api('GET', `/ads/${placement}${category ? `?category=${encodeURIComponent(category)}` : ''}`).then((r) => live && setAd(r.ad)).catch(() => {});
    return () => { live = false; };
  }, [placement, category, show]);
  if (!show || !ad) return null;
  const inner = <span><strong>Sponsored</strong> {ad.name}</span>;
  return ad.url ? <a className="sponsored" href={ad.url} target="_blank" rel="noopener noreferrer sponsored">{inner}</a> : <div className="sponsored">{inner}</div>;
}

const CONSENT_KEY = 'zorion-google-ads';
/**
 * An ad spot: a Google ad when one can show, otherwise a sponsored spot.
 * The Google ad loads in a frame from the landing site, a different origin, so it cannot read anything in the app.
 */
export function AdSlot({ placement, show }: { placement: string; show: boolean }) {
  const config = useConfig();
  const [consent, setConsent] = useState<string | null>(() => { try { return localStorage.getItem(CONSENT_KEY); } catch { return null; } });
  const [state, setState] = useState<'trying' | 'google' | 'fallback'>('trying');
  const google = !!config?.googleAds && config.googleAds.placements.includes(placement);
  const allowed = google && (!config!.googleAds!.consent || consent === 'yes');
  useEffect(() => {
    if (!show || !config) return;
    if (!allowed) { setState('fallback'); return; }
    setState('trying');
    const origin = new URL(config.siteOrigin).origin;
    const onMessage = (e: MessageEvent) => { if (e.origin === origin && e.data?.zorionAd) setState(e.data.zorionAd === 'filled' ? 'google' : 'fallback'); };
    window.addEventListener('message', onMessage);
    const t = setTimeout(() => setState((s) => (s === 'trying' ? 'fallback' : s)), 5000);
    return () => { window.removeEventListener('message', onMessage); clearTimeout(t); };
  }, [show, config, allowed]);
  if (!show || !config) return null;
  const choose = (v: 'yes' | 'no') => { try { localStorage.setItem(CONSENT_KEY, v); } catch { /* private mode: ask again next time */ } setConsent(v); };
  return (
    <>
      {google && config.googleAds!.consent && consent === null && (
        <div className="consent" role="region" aria-label="Ads">
          <span>Allow ads from Google? They keep Zorion free.</span>
          <span className="row" style={{ gap: 8 }}><button className="pill" onClick={() => choose('no')}>No</button><button className="pill" onClick={() => choose('yes')}>Allow</button></span>
        </div>
      )}
      {allowed && state !== 'fallback' && (
        <div className="adframe" style={state === 'google' ? undefined : { height: 0, overflow: 'hidden' }}>
          <small>Advertisement</small>
          <iframe title="Advertisement" src={`${config.siteOrigin}/ad-frame?slot=${encodeURIComponent(placement)}&consent=yes`} sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" loading="lazy" referrerPolicy="strict-origin-when-cross-origin" />
        </div>
      )}
      {state === 'fallback' && <Sponsored placement={placement} />}
    </>
  );
}

/** Zorion's own error screen, inside the app's frame. */
export function ErrorScreen({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return <><Brand /><Deck name="error"><div role="alert"><Title size="big" sub={text}>{title}</Title></div>{action && <Actions>{action}</Actions>}</Deck></>;
}
export const Loading = () => <><Brand /><Deck name="loading"><p className="center" aria-busy="true" style={{ fontWeight: 600 }}>Loading</p></Deck></>;

export function Toast({ text, onDone }: { text: string | null; onDone: () => void }) {
  useEffect(() => {
    if (!text) return;
    const t = setTimeout(onDone, 2400);
    return () => clearTimeout(t);
  }, [text, onDone]);
  return text ? <div className="toast" role="status">{text}</div> : null;
}

/** "One down, five to go": small numbers in words. */
export const inWords = (n: number): string => ['none', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'][n] ?? String(n);
/** "Kai", "Jun and Kai", "3 people". */
export const namesOf = (names: string[]): string => (names.length > 2 ? `${names.length} people` : names.join(' and '));

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Asks the browser for the device position, once. */
export function locate(): Promise<{ lat: number; lng: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("This browser can't share location."));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      (e) => reject(new Error(e.code === e.PERMISSION_DENIED ? 'Location is blocked. Allow it in your browser settings.' : "Couldn't get your location. Try again.")),
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 60000 },
    );
  });
}
