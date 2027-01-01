// Zorion's own date and time picker, in place of the phone's built-in wheels. The date and the time are the two big
// lines at the top; tapping one opens it. The calendar is one run of weeks with no months to page through, and times
// come by part of the day with a 15-minute nudge. Values are local "YYYY-MM-DDTHH:mm" strings, the same as
// <input type="datetime-local">.
import { useLayoutEffect, useRef, useState } from 'react';
import { LIMITS } from '@zorion/core';
import { useScene } from './stage';
import { Actions, Btn, Cross, Deck, Header, Minus, Plus, Title } from './ui';

type Day = { y: number; m: number; d: number };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MON3 = MONTHS.map((m) => m.slice(0, 3));
const DAY3 = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const PERIODS = [
  { key: 'morning', label: 'Morning', from: 7 * 60, to: 11 * 60 + 30 },
  { key: 'afternoon', label: 'Afternoon', from: 12 * 60, to: 17 * 60 + 30 },
  { key: 'evening', label: 'Evening', from: 18 * 60, to: 21 * 60 + 30 },
  { key: 'late', label: 'Late', from: 22 * 60, to: 23 * 60 + 30 },
] as const;
type Period = (typeof PERIODS)[number]['key'];

const num = (d: Day) => d.y * 10000 + d.m * 100 + d.d;
const dow = (d: Day) => new Date(d.y, d.m, d.d).getDay();
const addDays = (d: Day, n: number): Day => { const x = new Date(d.y, d.m, d.d + n); return { y: x.getFullYear(), m: x.getMonth(), d: x.getDate() }; };
const todayDay = (): Day => { const n = new Date(); return { y: n.getFullYear(), m: n.getMonth(), d: n.getDate() }; };
const nowMinutes = () => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); };
const pad = (n: number) => String(n).padStart(2, '0');

export const fmtDay = (d: Day) => `${DAY3[dow(d)]} ${d.d} ${MON3[d.m]}`;
export const fmtTime = (t: number) => { const h = Math.floor(t / 60) % 24; return `${((h + 11) % 12) + 1}:${pad(t % 60)} ${h < 12 ? 'AM' : 'PM'}`; };
const periodOf = (t: number): Period => (t >= 22 * 60 ? 'late' : t >= 18 * 60 ? 'evening' : t >= 12 * 60 ? 'afternoon' : 'morning');

/** "2026-11-22T19:30" → day and minutes, or nulls. */
export function parseLocal(v: string): { day: Day | null; t: number | null } {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(v || '');
  if (!m) return { day: null, t: null };
  return { day: { y: +m[1]!, m: +m[2]! - 1, d: +m[3]! }, t: m[4] !== undefined ? +m[4] * 60 + +m[5]! : null };
}
export const toLocal = (d: Day, t: number) => `${d.y}-${pad(d.m + 1)}-${pad(d.d)}T${pad(Math.floor(t / 60))}:${pad(t % 60)}`;
export const isPastLocal = (v: string) => { const { day, t } = parseLocal(v); return !!day && t !== null && new Date(day.y, day.m, day.d, Math.floor(t / 60), t % 60).getTime() < Date.now(); };


/** "Sat 22 Nov, 7:30 PM" for a local value. */
export const describeLocal = (v: string) => { const { day, t } = parseLocal(v); return day ? `${fmtDay(day)}${t !== null ? `, ${fmtTime(t)}` : ''}` : ''; };

type Pick = Day & { t: number };
const picksOf = (values: string[]): Pick[] => values.map(parseLocal).filter((p) => p.day && p.t !== null).map((p) => ({ ...p.day!, t: p.t! }));
const FIRST_TIME = 19 * 60 + 30;
const MAX = LIMITS.dateOptionsMax;
const WEEKS = 53;

/** One date and time, or (with `many`) two to five of them for guests to vote on. */
export function WhenPicker({ many, initial, people, onBack, onDone }: { many?: boolean; initial: string[]; people: number; onBack: () => void; onDone: (v: string[]) => void }) {
  const today = todayDay();
  const [picks, setPicks] = useState<Pick[]>(() => { const p = picksOf(initial); return p.length || many ? p : [{ ...addDays(today, 1), t: FIRST_TIME }]; });
  const [pane, setPane] = useState<'date' | 'time'>('date');
  const [at, setAt] = useState(0); // which of several dates the time is for
  const [period, setPeriod] = useState<Period>(periodOf(picks[0]?.t ?? FIRST_TIME));
  const wide = matchMedia('(min-width: 1200px)').matches;
  useScene({ view: 'new', people, lit: 1 });

  const cur = picks[at] ?? picks[0];
  const has = (d: Day) => picks.some((p) => num(p) === num(d));
  const tapDay = (d: Day) => {
    if (!many) { setPicks([{ ...d, t: cur!.t }]); if (!wide) setPane('time'); return; }
    if (has(d)) setPicks(picks.filter((p) => num(p) !== num(d)));
    else if (picks.length < MAX) setPicks([...picks, { ...d, t: picks.at(-1)?.t ?? FIRST_TIME }].sort((a, b) => num(a) - num(b)));
  };
  const setTime = (t: number) => { setPeriod(periodOf(t)); setPicks(picks.map((p) => (p === cur ? { ...p, t } : p))); };
  const showDate = pane === 'date' || (wide && !many), showTime = pane === 'time' || (wide && !many);
  const past = !!cur && num(cur) === num(today) && cur.t <= nowMinutes();

  // Weeks from this one, Monday first. It opens at the first date that's picked.
  const start = addDays(today, -((dow(today) + 6) % 7));
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current, on = el?.querySelector<HTMLElement>('[aria-pressed=true]');
    if (el && on) el.scrollTop = Math.max(0, on.offsetTop - el.offsetTop - 52);
  }, [showDate]);
  const calendar = (
    <div>
      <div className="week l" aria-hidden="true">{WEEK.map((w) => <span key={w}>{w}</span>)}</div>
      <div ref={box} className="scroller" role="group" aria-label="Pick a day" style={{ height: many ? 204 : wide ? 252 : 300 }}>
        <div className="days">
          {Array.from({ length: WEEKS * 7 }, (_, i) => {
            const d = addDays(start, i), isToday = num(d) === num(today);
            return (
              <button key={num(d)} type="button" className={`day ${isToday ? 'today' : ''}`} disabled={num(d) < num(today)} aria-pressed={has(d)} aria-label={`${FULL[dow(d)]} ${d.d} ${MONTHS[d.m]}${isToday ? ', today' : ''}`} onClick={() => tapDay(d)}>
                {(d.d === 1 || i === 0) && <small>{MON3[d.m]}</small>}{d.d}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );

  const range = PERIODS.find((p) => p.key === period)!;
  const slots = Array.from({ length: (range.to - range.from) / 30 + 1 }, (_, i) => range.from + i * 30);
  const times = cur && (
    <div className="stack" style={{ gap: 12 }}>
      <div className="parts" role="radiogroup" aria-label="Part of the day">
        {PERIODS.map((p) => <button key={p.key} type="button" role="radio" aria-checked={p.key === period} onClick={() => setPeriod(p.key)}>{p.label}</button>)}
      </div>
      <div className="slots">
        {slots.map((v) => <button key={v} type="button" className="slot" aria-pressed={cur.t === v} disabled={num(cur) === num(today) && v <= nowMinutes()} onClick={() => setTime(v)}>{fmtTime(v)}</button>)}
      </div>
      <div className="r">
        <span className="grow">Exact time</span>
        <button type="button" className="round solid" aria-label="15 minutes earlier" onClick={() => setTime(Math.max(0, cur.t - 15))}><Minus /></button>
        <span className="tnum" aria-live="polite">{fmtTime(cur.t)}</span>
        <button type="button" className="round solid" aria-label="15 minutes later" onClick={() => setTime(Math.min(23 * 60 + 45, cur.t + 15))}><Plus /></button>
      </div>
    </div>
  );

  const chosen = (
    <div>
      {picks.map((p, i) => (
        <div key={num(p)} className="r">
          <span className="grow">{fmtDay(p)}</span>
          <button type="button" className="pill" aria-label={`Change the time for ${fmtDay(p)}, now ${fmtTime(p.t)}`} onClick={() => { setAt(i); setPeriod(periodOf(p.t)); setPane('time'); }}>{fmtTime(p.t)}</button>
          <button type="button" className="round bare" aria-label={`Remove ${fmtDay(p)}`} onClick={() => { setAt(0); setPicks(picks.filter((x) => x !== p)); }}><Cross /></button>
        </div>
      ))}
    </div>
  );
  const foot = (
    <Actions>
      {many && pane === 'time'
        ? <Btn onClick={() => setPane('date')}>Done</Btn>
        : many
          ? <Btn disabled={picks.length < 2} onClick={() => onDone(picks.map((p) => toLocal(p, p.t)))}>{picks.length < 2 ? 'Pick at least 2' : `Use ${picks.length} dates`}</Btn>
          : <Btn disabled={past} onClick={() => onDone([toLocal(cur!, cur!.t)])}>Set</Btn>}
    </Actions>
  );
  return (
    <>
      <Header onBack={() => (pane === 'time' && !(wide && !many) ? setPane('date') : onBack())} />
      <Deck name={many ? `when_${pane}` : 'when'} side={wide && (many ? pane === 'date' && picks.length > 0 && chosen : times)} end={foot}>
        {many
          ? <Title sub={pane === 'time' ? 'Time for this date.' : 'Guests tick the ones they can make.'} side={pane === 'date' && `${picks.length} of ${MAX}`}>{pane === 'time' && cur ? fmtDay(cur) : 'Dates to vote on'}</Title>
          : (
            <div className="dt" role="tablist" aria-label="Date and time">
              <button type="button" className="t" role="tab" aria-selected={showDate} onClick={() => setPane('date')}>{fmtDay(cur!)}</button>
              <button type="button" className="t" role="tab" aria-selected={showTime} onClick={() => setPane('time')}>{fmtTime(cur!.t)}</button>
            </div>
          )}
        {showDate && calendar}
        {!wide && many && pane === 'date' && picks.length > 0 && chosen}
        {showTime && !(wide && !many) && times}
        {!many && past && <p className="err" role="alert">Pick a time later than now.</p>}
      </Deck>
    </>
  );
}
