import { useEffect, useId, useRef, useState } from 'react';
import { useAction } from './lib';
import { LookupCredit } from './sources';
import { Btn, Dot, Note, Oops, Row, locate } from './ui';

interface Match { label: string; lat: number; lng: number }
export interface Lookup { results: Match[]; source?: string | null }
export type Start = { lat: number; lng: number; label?: string };

/**
 * Type a station, street or postcode instead of sharing GPS. The lookup runs on a button press,
 * not while typing, so the words leave the device only when the person asks for them to.
 */
function StartPicker({ search, onPick, saving }: { search: (q: string) => Promise<Lookup>; onPick: (at: Start) => void; saving?: boolean }) {
  const [q, setQ] = useState('');
  const [matches, setMatches] = useState<Match[] | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [run, busy, error] = useAction();
  const id = useId();
  // Opened by a tap on "Type a place": bring the box clear of the bottom bar, with the cursor in it.
  const box = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const quiet = matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.current?.scrollIntoView({ block: 'center', behavior: quiet ? 'auto' : 'smooth' });
    box.current?.querySelector('input')?.focus({ preventScroll: true });
  }, []);
  const ready = q.trim().length >= 3;
  const look = () => run(async () => { const { results: found, source: from } = await search(q.trim()); setMatches(found); setSource(from ?? null); });
  return (
    <form ref={box} className="stack" style={{ gap: 12, paddingBottom: 12 }} onSubmit={(e) => { e.preventDefault(); if (ready && !busy) look(); }}>
      <div className="inline">
        <div className="field">
          <label className="l" htmlFor={id}>Station, street or postcode</label>
          <input id={id} className="input" value={q} maxLength={120} autoComplete="street-address" placeholder="Bugis MRT" enterKeyHint="search" onChange={(e) => { setQ(e.target.value.slice(0, 120)); setMatches(null); }} />
        </div>
        <button type="submit" className="pill" disabled={!ready || busy}>Search</button>
      </div>
      <Oops>{error}</Oops>
      {matches && matches.length === 0 && <Note>No matches. Try a station or postcode.</Note>}
      {matches && matches.length > 0 && (
        <div aria-label="Places that match" role="group">
          {matches.map((p, i) => <Row key={`${p.lat},${p.lng},${i}`} disabled={saving} onClick={() => onPick({ lat: p.lat, lng: p.lng, label: p.label.split(', ')[0]! })} lead={<Dot on={false}>{i + 1}</Dot>} title={p.label.split(', ')[0]} meta={p.label.split(', ').slice(1).join(', ') || undefined} />)}
          <LookupCredit source={source} />
        </div>
      )}
    </form>
  );
}

/**
 * "Your start", for host and guest. It says what is set, and both ways of setting it act at once:
 * "Use my location" asks the device and saves; "Type a place" opens the search in the same spot.
 */
export function StartRow({ isSet, label, search, save, hint }: { isSet: boolean; label: string | null; search: (q: string) => Promise<Lookup>; save: (at: Start) => Promise<unknown>; hint: string }) {
  const [changing, setChanging] = useState(false);
  const [typing, setTyping] = useState(false);
  const [run, busy, error, clear] = useAction();
  const open = !isSet || changing;
  const finish = () => { setChanging(false); setTyping(false); };
  const useGps = () => run(async () => { await save(await locate()); finish(); });
  const pick = (at: Start) => run(async () => { await save(at); finish(); });
  const cancel = () => { clear(); finish(); };
  return (
    <section aria-label="Your start">
      <Row title="Your start" meta={isSet ? (label ? `From ${label}` : 'From your location') : hint}>
        {open ? (typing || isSet) && <button type="button" className="pill" onClick={cancel}>Cancel</button> : <button type="button" className="pill" onClick={() => { clear(); setChanging(true); }}>Change</button>}
      </Row>
      {open && (
        <div className="wraps" style={{ paddingBottom: 12 }}>
          <Btn kind="second" className="fill" disabled={busy} onClick={useGps}>{busy && !typing ? 'One moment…' : 'Use my location'}</Btn>
          {!typing && <Btn kind="second" className="fill" disabled={busy} onClick={() => { clear(); setTyping(true); }}>Type a place</Btn>}
        </div>
      )}
      {open && typing && <StartPicker saving={busy} search={search} onPick={pick} />}
      <Oops>{error}</Oops>
    </section>
  );
}
