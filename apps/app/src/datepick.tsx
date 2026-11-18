// Zorion's own date and time picker, in place of the phone's built-in wheels. A field that reads in
// words opens a sheet (a popover on wide screens): quick picks, a month calendar starting on Monday,
// then times by part of the day with a 15-minute nudge. Values are local "YYYY-MM-DDTHH:mm" strings,
// the same as <input type="datetime-local">, so the rest of the app is unchanged.
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LIMITS } from '@zorion/core';
import { Chevron, Cross } from './ui';

type Day = { y: number; m: number; d: number };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MON3 = MONTHS.map((m) => m.slice(0, 3));
const DAY3 = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAYFULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const PERIODS = [
  { key: 'morning', label: 'Morning', from: 7 * 60, to: 11 * 60 + 30 },
  { key: 'afternoon', label: 'Afternoon', from: 12 * 60, to: 17 * 60 + 30 },
  { key: 'evening', label: 'Evening', from: 18 * 60, to: 21 * 60 + 30 },
  { key: 'late', label: 'Late', from: 22 * 60, to: 23 * 60 + 30 },
] as const;
type Period = (typeof PERIODS)[number]['key'];
export const MAX_VOTE_DATES = LIMITS.dateOptionsMax;

const num = (d: Day) => d.y * 10000 + d.m * 100 + d.d;
const dow = (d: Day) => new Date(d.y, d.m, d.d).getDay();
const addDays = (d: Day, n: number): Day => { const x = new Date(d.y, d.m, d.d + n); return { y: x.getFullYear(), m: x.getMonth(), d: x.getDate() }; };
const todayDay = (): Day => { const n = new Date(); return { y: n.getFullYear(), m: n.getMonth(), d: n.getDate() }; };
const nowMinutes = () => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); };
const daysFromToday = (d: Day) => Math.round((new Date(d.y, d.m, d.d).getTime() - new Date(todayDay().y, todayDay().m, todayDay().d).getTime()) / 864e5);
const pad = (n: number) => String(n).padStart(2, '0');

export const fmtDay = (d: Day) => `${DAY3[dow(d)]} ${d.d} ${MON3[d.m]}`;
export const fmtTime = (t: number) => { const h = Math.floor(t / 60) % 24; return `${((h + 11) % 12) + 1}:${pad(t % 60)} ${h < 12 ? 'AM' : 'PM'}`; };
const periodOf = (t: number): Period => (t >= 22 * 60 ? 'late' : t >= 18 * 60 ? 'evening' : t >= 12 * 60 ? 'afternoon' : 'morning');
const relDay = (d: Day) => { const n = daysFromToday(d); return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : `In ${n} days`; };

/** "2026-11-22T19:30" → day and minutes, or nulls. */
export function parseLocal(v: string): { day: Day | null; t: number | null } {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(v || '');
  if (!m) return { day: null, t: null };
  return { day: { y: +m[1]!, m: +m[2]! - 1, d: +m[3]! }, t: m[4] !== undefined ? +m[4] * 60 + +m[5]! : null };
}
export const toLocal = (d: Day, t: number) => `${d.y}-${pad(d.m + 1)}-${pad(d.d)}T${pad(Math.floor(t / 60))}:${pad(t % 60)}`;
/** "Sat 22 Nov · 7:30 PM" for a local value. */
export const describeLocal = (v: string) => { const { day, t } = parseLocal(v); return day ? `${fmtDay(day)}${t !== null ? ` · ${fmtTime(t)}` : ''}` : ''; };
const isPastLocal = (v: string) => { const { day, t } = parseLocal(v); return !!day && t !== null && new Date(day.y, day.m, day.d, Math.floor(t / 60), t % 60).getTime() < Date.now(); };

const CalIcon = () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4" /></svg>;
const ClockIcon = ({ size = 20 }: { size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>;
const Stroke = ({ d }: { d: string }) => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;

/** The closed field. Tapping it opens the picker. */
export function DateTimeField({ label, value, onChange, hint }: { label: string; value: string; onChange: (v: string) => void; hint?: string }) {
  const [open, setOpen] = useState(false);
  const { day } = parseLocal(value);
  const past = isPastLocal(value);
  const sub = past ? 'Pick a time later than now' : day ? relDay(day) : hint;
  return (
    <div className="field">
      <span className="flabel">{label}</span>
      <button type="button" className={`dtfield ${past ? 'bad' : ''}`} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span className="muted-ico"><CalIcon /></span>
        <span className={`grow ${value ? '' : 'placeholder'}`}>{value ? describeLocal(value) : 'Pick a date and time'}</span>
        <span className="muted-ico"><Chevron /></span>
      </button>
      {sub && <span className={`fsub ${past ? 'bad' : ''}`}>{sub}</span>}
      {open && <PickerSheet mode="datetime" title={label} initial={value ? [value] : []} onClose={() => setOpen(false)} onDone={(v) => { onChange(v[0] ?? ''); setOpen(false); }} />}
    </div>
  );
}

/** Opens the picker for several dates, each with its own time (the date vote). */
export function DateVotePicker({ open, values, onClose, onDone }: { open: boolean; values: string[]; onClose: () => void; onDone: (v: string[]) => void }) {
  return open ? <PickerSheet mode="multi" title="Dates to vote on" initial={values} onClose={onClose} onDone={onDone} /> : null;
}

type Pick = Day & { t: number };

function PickerSheet({ mode, title, initial, onClose, onDone }: { mode: 'datetime' | 'multi'; title: string; initial: string[]; onClose: () => void; onDone: (v: string[]) => void }) {
  const today = todayDay();
  const first = parseLocal(initial[0] ?? '');
  const [sel, setSel] = useState<Day | null>(mode === 'datetime' ? first.day : null);
  const [t, setT] = useState<number | null>(mode === 'datetime' ? first.t : null);
  const [picks, setPicks] = useState<Pick[]>(() => (mode === 'multi' ? initial.map(parseLocal).filter((p) => p.day && p.t !== null).map((p) => ({ ...p.day!, t: p.t! })) : []));
  const [view, setView] = useState<{ y: number; m: number }>(() => { const d = first.day && num(first.day) >= num(today) ? first.day : today; return { y: d.y, m: d.m }; });
  const [step, setStep] = useState<'date' | 'time'>('date');
  const [editing, setEditing] = useState<number | null>(null);
  const [period, setPeriod] = useState<Period>(periodOf(first.t ?? 19 * 60 + 30));
  const box = useRef<HTMLDivElement>(null);
  const wide = typeof window !== 'undefined' && window.matchMedia('(min-width: 720px)').matches;

  useEffect(() => {
    box.current?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);

  const multi = mode === 'multi';
  const editPick = multi ? picks.find((p) => num(p) === editing) ?? null : null;
  const isSel = (d: Day) => (multi ? picks.some((p) => num(p) === num(d)) : !!sel && num(sel) === num(d));
  const pickDay = (d: Day) => {
    if (multi) {
      if (picks.some((p) => num(p) === num(d))) return setPicks(picks.filter((p) => num(p) !== num(d)));
      if (picks.length >= MAX_VOTE_DATES) return;
      const last = picks.length ? picks[picks.length - 1]!.t : 19 * 60 + 30;
      return setPicks([...picks, { ...d, t: last }].sort((a, b) => num(a) - num(b)));
    }
    setSel(d);
    if (t !== null && num(d) === num(today) && t <= nowMinutes()) setT(null);
    if (!wide) setStep('time');
  };

  // The month in view, Monday first.
  const lead = (new Date(view.y, view.m, 1).getDay() + 6) % 7;
  const len = new Date(view.y, view.m + 1, 0).getDate();
  const atStart = view.y === today.y && view.m === today.m;
  const cells: ReactNode[] = [];
  for (let i = 0; i < lead; i++) cells.push(<span key={`b${i}`} />);
  for (let n = 1; n <= len; n++) {
    const d = { y: view.y, m: view.m, d: n };
    const past = num(d) < num(today);
    const on = isSel(d);
    const isToday = num(d) === num(today);
    cells.push(
      <button key={n} type="button" className={`dpday ${on ? 'on' : ''} ${isToday ? 'today' : ''}`} disabled={past} aria-pressed={on}
        aria-label={`${DAYFULL[dow(d)]} ${n} ${MONTHS[d.m]}${isToday ? ', today' : ''}`} onClick={() => pickDay(d)}>{n}</button>,
    );
  }

  // Quick picks: today, tomorrow and the coming weekend.
  const quick: Array<{ d: Day; label: string }> = [];
  const push = (d: Day, label: string) => { if (!quick.some((q) => num(q.d) === num(d))) quick.push({ d, label }); };
  push(today, 'Today'); push(addDays(today, 1), 'Tomorrow');
  for (let i = 2; i < 9; i++) { const d = addDays(today, i); const w = dow(d); if (w === 5 || w === 6 || w === 0) push(d, `${i < 7 ? 'This' : 'Next'} ${DAY3[w]}`); }

  // Times.
  const curT = multi ? editPick?.t ?? null : t;
  const dayForTime = multi ? editPick : sel;
  const setTime = (v: number) => (multi ? setPicks(picks.map((p) => (num(p) === editing ? { ...p, t: v } : p))) : setT(v));
  const sameDay = !!dayForTime && num(dayForTime) === num(today);
  const range = PERIODS.find((p) => p.key === period)!;
  const slots: number[] = [];
  for (let v = range.from; v <= range.to; v += 30) slots.push(v);

  const showDate = multi ? step === 'date' : wide || step === 'date';
  const showTime = multi ? step === 'time' : wide || step === 'time';
  let ready = false; let summary = ''; let sub = ''; let btn = 'Set';
  if (multi) {
    ready = step === 'time' || picks.length >= 2;
    summary = `${picks.length} of ${MAX_VOTE_DATES} dates`;
    sub = picks.length < 2 ? 'Pick at least 2' : 'Guests tick the ones they can make';
    btn = step === 'time' ? 'Done' : `Use ${picks.length} dates`;
  } else {
    ready = !!sel && t !== null && !(sameDay && t <= nowMinutes());
    summary = sel ? `${fmtDay(sel)}${t !== null ? ` · ${fmtTime(t)}` : ''}` : 'Nothing picked yet';
    sub = sel ? `${relDay(sel)}${t === null ? ' · pick a time' : ''}` : 'Pick a date, then a time';
    if (!wide && step === 'date' && t === null) btn = 'Next';
  }
  const go = () => {
    if (multi) {
      if (step === 'time') { setStep('date'); setEditing(null); return; }
      if (picks.length >= 2) onDone(picks.map((p) => toLocal(p, p.t)));
      return;
    }
    if (!wide && step === 'date' && sel && t === null) return setStep('time');
    if (ready) onDone([toLocal(sel!, t!)]);
  };

  const calendar = (
    <div className="dpcal">
      <div className="dpchips" role="group" aria-label="Quick picks">
        {quick.slice(0, 5).map((q) => (
          <button key={q.label} type="button" className={`dpchip ${isSel(q.d) ? 'on' : ''}`} aria-pressed={isSel(q.d)} onClick={() => { setView({ y: q.d.y, m: q.d.m }); pickDay(q.d); }}>
            <b>{q.label}</b><span>{q.d.d} {MON3[q.d.m]}</span>
          </button>
        ))}
      </div>
      <div className="dpmonth">
        <h3 className="display">{MONTHS[view.m]} {view.y}</h3>
        <span className="row" style={{ gap: 8 }}>
          <button type="button" className="dpnav" aria-label="Previous month" disabled={atStart} onClick={() => setView(view.m === 0 ? { y: view.y - 1, m: 11 } : { y: view.y, m: view.m - 1 })}><Stroke d="M15 5l-7 7 7 7" /></button>
          <button type="button" className="dpnav" aria-label="Next month" onClick={() => setView(view.m === 11 ? { y: view.y + 1, m: 0 } : { y: view.y, m: view.m + 1 })}><Stroke d="M9 5l7 7-7 7" /></button>
        </span>
      </div>
      <div className="dpgrid" role="group" aria-label={`${MONTHS[view.m]} ${view.y}`}>
        {WEEK.map((w) => <span key={w} className="dpwd" aria-hidden="true">{w}</span>)}
        {cells}
      </div>
    </div>
  );

  const times = (
    <div className="dptimes">
      {multi && editPick && <p className="dpfor">Time for {fmtDay(editPick)}</p>}
      {!multi && wide && <h3 className="display dph3">Time</h3>}
      <div className="dpperiods" role="radiogroup" aria-label="Part of the day">
        {PERIODS.map((p) => <button key={p.key} type="button" role="radio" aria-checked={p.key === period} className={p.key === period ? 'on' : ''} onClick={() => setPeriod(p.key)}>{p.label}</button>)}
      </div>
      <div className="dpslots">
        {slots.map((v) => {
          const gone = sameDay && v <= nowMinutes();
          return <button key={v} type="button" className={`dpslot ${curT === v ? 'on' : ''}`} disabled={gone} aria-pressed={curT === v} onClick={() => setTime(v)}>{fmtTime(v)}</button>;
        })}
      </div>
      <div className="dpexact">
        <span className="stack" style={{ gap: 0 }}><span className="small">Exact time</span><b className="tnum">{curT !== null ? fmtTime(curT) : '--:--'}</b></span>
        <span className="row" style={{ gap: 8 }}>
          <button type="button" className="dpstep" aria-label="15 minutes earlier" disabled={curT === null} onClick={() => curT !== null && setTime(Math.max(0, curT - 15))}><Stroke d="M6 12h12" /></button>
          <button type="button" className="dpstep" aria-label="15 minutes later" disabled={curT === null} onClick={() => curT !== null && setTime(Math.min(23 * 60 + 45, curT + 15))}><Stroke d="M6 12h12M12 6v12" /></button>
        </span>
      </div>
    </div>
  );

  const host = document.querySelector('.app') ?? document.body;
  return createPortal(
    <div className="scrim" onClick={onClose}>
      <div ref={box} tabIndex={-1} className={`sheetbox dpbox ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="dphead">
          <h2 className="display">{title}</h2>
          <button type="button" className="sq" aria-label="Close" onClick={onClose}><Cross /></button>
        </div>
        {!multi && !wide && (
          <div className="dptabs">
            <button type="button" className={step === 'date' ? 'on' : ''} onClick={() => setStep('date')}><span><CalIcon /> Date</span><b className={sel ? '' : 'none'}>{sel ? fmtDay(sel) : 'Pick a date'}</b></button>
            <button type="button" className={step === 'time' ? 'on' : ''} onClick={() => setStep('time')}><span><ClockIcon /> Time</span><b className={t !== null ? '' : 'none'}>{t !== null ? fmtTime(t) : 'Pick a time'}</b></button>
          </div>
        )}
        <div className={wide && !multi ? 'dpcols' : 'dpbody'}>
          {showDate && calendar}
          {showDate && multi && picks.length > 0 && (
            <div className="dprows">
              {picks.map((p) => (
                <div key={num(p)} className="dprow">
                  <b className="grow">{fmtDay(p)}</b>
                  <button type="button" className="dptime" aria-label={`Change time for ${fmtDay(p)}`} onClick={() => { setEditing(num(p)); setPeriod(periodOf(p.t)); setStep('time'); }}><ClockIcon size={16} />{fmtTime(p.t)}</button>
                  <button type="button" className="sq" style={{ background: 'transparent', color: 'var(--muted)' }} aria-label={`Remove ${fmtDay(p)}`} onClick={() => setPicks(picks.filter((x) => num(x) !== num(p)))}><Cross /></button>
                </div>
              ))}
            </div>
          )}
          {showTime && times}
        </div>
        <div className="dpfoot">
          <div className="stack" style={{ gap: 2 }}><b>{summary}</b><span className="small">{sub}</span></div>
          <button type="button" className={`btn ${ready || (!wide && !multi && step === 'date' && sel) ? '' : 'second'}`} onClick={go}>{btn}</button>
        </div>
      </div>
    </div>,
    host,
  );
}
