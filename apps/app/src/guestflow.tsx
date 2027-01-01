import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { LIMITS } from '@zorion/core';
import { Credits } from './sources';
import { type Scene, useScene } from './stage';
import { StartRow } from './start';
import { TRAVEL, travelLabel } from './travel';
import { Updates } from './updates';
import { ApiError, Link, api, useAction, when } from './lib';
import { Actions, AdSlot, Btn, Codes, Deck, Dot, Facts, Field, Header, Loading, Note, Oops, Pig, Pills, Plates, Row, type StepsAt, Switch, Title, Toast, copyText, guestSteps } from './ui';

type M = Record<string, any>;
type View = 'auto' | 'code' | 'edit' | 'dates' | 'location' | 'categories' | 'rsvp' | 'place';

export function useGuestMeetup(token: string) {
  const [m, setM] = useState<M | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  const refresh = useCallback(() => api('GET', `/g/${token}`).then((r) => setM(r.meetup)).catch((e) => { if (e instanceof ApiError && (e.status === 404 || e.status === 410)) setGone(e.message); }), [token]);
  useEffect(() => {
    refresh();
    const t = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 10000);
    // Coming back from another app (Telegram, the inbox) shows the result straight away.
    const back = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', back);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', back); };
  }, [refresh]);
  return { m, setM, gone, refresh };
}

const ANSWERS: Array<{ value: string; label: string }> = [{ value: 'going', label: 'Going' }, { value: 'maybe', label: 'Maybe' }, { value: 'no', label: "Can't go" }];

/** Everything a guest does, from one link. The server decides what is allowed; this picks the next screen. */
export function GuestFlow({ token, m, setM }: { token: string; m: M; setM: (m: M) => void }) {
  const [run, busy, error, clear] = useAction();
  const [view, setViewRaw] = useState<View>('auto');
  const [newCode, setNewCode] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [pickId, setPickId] = useState('');
  const [unlisted, setUnlisted] = useState(false);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [list, setList] = useState<string[] | null>(null); // what's ticked but not sent yet
  const [confirmedReply, setConfirmedReply] = useState(false);
  const [settling, setSettling] = useState(false); // on the start screen until Continue, even once a start is in
  const [trail, setTrail] = useState<View[]>([]);
  const [returnTo, setReturnTo] = useState<'edit' | 'auto'>('edit');
  const setView = (v: View) => { clear(); setCode(''); setList(null); setPickId(''); setViewRaw(v); };
  const call = (path: string, body?: unknown) => run(async () => setM((await api('POST', `/g/${token}${path}`, body)).meetup));
  const me = m.me as M | null;
  const tz = m.timeZone;
  const sched = when(m.startsAt, tz);
  const editing = view !== 'auto' && view !== 'code';
  // Once the plan is confirmed only the reply can change, so there is no choices menu to go back to.
  const locked = m.status === 'confirmed';
  const backToEdit = editing && view !== 'edit' ? () => setView(locked || returnTo === 'auto' ? 'auto' : 'edit') : undefined;
  const done = () => { setView(editing && !locked && returnTo === 'edit' ? 'edit' : 'auto'); setReturnTo('edit'); };
  /** Open one answer to change it: straight away while changes are allowed, otherwise after the code. */
  const change = (v: View, back: 'edit' | 'auto' = 'auto') => { setReturnTo(back); setView(me?.canAmend ? v : 'code'); };
  const votes = m.dateMode === 'vote';
  const dating = votes && !m.dateIsSet;
  // ----- the next thing this guest still has to do -----
  const noStart = !!me && (!me.hasLocation || settling) && !locked;
  const need: string = !me ? 'join' : dating
    ? (me.dates.length === 0 && !me.noDateWorks ? 'dates' : me.noDateWorks ? 'none' : noStart ? 'location' : me.categories.length === 0 && m.maxVotes > 0 ? 'categories' : 'wait')
    : me.rsvp === 'none' || (me.rsvpIsDefault && !confirmedReply) ? 'rsvp'
      : me.rsvp === 'no' ? 'cant'
        : noStart ? 'location'
          : m.status === 'voting' && me.categories.length === 0 && m.maxVotes > 0 ? 'categories'
            : m.status === 'place_vote' && !me.place ? 'place'
              : locked ? 'info' : 'wait';
  useEffect(() => {
    if (editing || ['join', 'wait', 'info'].includes(need)) return;
    setTrail((t) => (t[t.length - 1] === need ? t : [...t.filter((x) => x !== need), need as View]));
  }, [need, editing]);
  const screen = editing ? (locked && view !== 'rsvp' ? 'rsvp' : view) : need;

  // ----- what the city shows for each step -----
  const total: number = Math.max(1, m.progress.total), inSoFar: number = m.status === 'place_vote' ? m.progress.placeVoted : dating && screen === 'dates' ? m.progress.dateAnswered : m.progress.categoryVoted;
  const mine = list ?? (screen === 'dates' ? me?.dates : screen === 'categories' ? me?.categories : null) ?? [];
  const adds = (screen === 'dates' && !me?.dates.length) || (screen === 'categories' && !me?.categories.length); // this person's own segment lights as they pick
  const map = me ? { source: `/g/${token}/map`, version: `${m.status}:${total}:${me.startLabel}:${me.hasLocation}:${me.showOnMap}:${m.travelMode}:${m.places.length}` } : undefined;
  const place = m.places[0] as M | undefined;
  let scene: Scene = { view: 'vote', people: total, lit: Math.min(total, inSoFar + (adds && mine.length ? 1 : 0)) };
  if (view === 'code') scene = { view: 'vote', people: LIMITS.guestCodeLength, lit: code.length };
  else if (screen === 'place') scene = { ...scene, map, picks: pickId || me!.place ? [pickId || me!.place] : [] };
  else if (screen === 'info') scene = { view: 'vote', people: total, map, picks: place ? [place.id] : [] };
  else if (screen === 'wait' || screen === 'location' || (screen === 'rsvp' && me?.hasLocation && !locked)) scene = { ...scene, map };
  useScene(scene);

  const steps: StepsAt = { names: guestSteps(votes), current: !me || me.rsvp === 'none' ? 0 : ({ voting: 1, places: 2, place_vote: 2, confirmed: 3 } as Record<string, number>)[m.status] ?? 0 };
  const pig = <Pig avatar={m.hostAvatar} size={44} ringed label={`${m.hostName}, host`} />;
  const told = <Toast text={toast} onDone={() => setToast(null)} />;

  // ----- the code: on a new device, or to change something later -----
  if (view === 'code') {
    const after: View = !me ? 'auto' : locked ? 'rsvp' : 'edit';
    const check = async (c: string) => { if (await call('/code', { code: c })) setView(after); else setCode(''); };
    const paused = !!error && /too many/i.test(error);
    return (
      <>
        <Header onBack={() => setView('auto')} pig={pig} />
        <Deck name="code">
          <Title sub={`The 4 characters you got when you joined. Lost it? ${m.hostName} can reset it.`}>Enter your code</Title>
          <Codes length={LIMITS.guestCodeLength} digits={false} value={code} onChange={(c) => { if (!paused) clear(); setCode(c); }} onFull={check} wrong={!!error} locked={busy || paused} label="Your 4-character code" />
          <Oops>{error}</Oops>
          <Actions><Btn busy={busy} disabled={code.length !== LIMITS.guestCodeLength} onClick={() => check(code)}>Continue</Btn>{!me && <Btn kind="second" onClick={() => setView('auto')}>I'm new</Btn>}</Actions>
        </Deck>
      </>
    );
  }

  // ----- not known on this device yet -----
  if (!me) {
    const free = m.people.find((p: M) => p.id === pickId);
    const typed = name.trim();
    const join = () => run(async () => { const r = await api('POST', `/g/${token}/join`, pickId ? { participantId: pickId } : { name }); setNewCode(r.code); setPickId(''); setSettling(true); setM(r.meetup); });
    return (
      <>
        <Header pig={pig} />
        <Deck name="join" side={<>
          <div className="group">
            <h2 className="l">Who are you?</h2>
            <div className="wraps" role="radiogroup" aria-label="Who are you?">
              {m.people.map((p: M) => <button key={p.id} type="button" className="pill" role="radio" aria-checked={pickId === p.id} disabled={p.claimed} onClick={() => { setPickId(p.id); setName(''); setUnlisted(false); }}>{p.name}{p.claimed && <small> joined</small>}</button>)}
              {!locked && !unlisted && <button type="button" className="pill line" onClick={() => { setUnlisted(true); setPickId(''); }}>Not listed</button>}
            </div>
            {unlisted && !locked && <form onSubmit={(e) => { e.preventDefault(); if (typed && !busy) join(); }}><Field label="Your name" value={name} max={LIMITS.inviteeName} onChange={(v) => { setName(v); setPickId(''); }} focus /></form>}
          </div>
        </>} end={<>
          <Oops>{error}</Oops>
          <Actions>
            <Btn busy={busy} disabled={!pickId && !typed} onClick={join}>{free ? `I'm ${free.name}` : typed ? `Join as ${typed}` : 'Pick your name'}</Btn>
            <Btn kind="second" onClick={() => setView('code')}>I have a code</Btn>
            <p className="links"><a href="/sign-in">Sign in</a><a href="/api/legal/privacy" target="_blank" rel="noopener">Privacy</a><a href="/api/legal/terms" target="_blank" rel="noopener">Terms</a></p>
          </Actions>
        </>}>
          <div><Title size="big" over={`${m.hostName} invited you to`}>{m.name}</Title><p style={{ fontSize: 17, fontWeight: 600, paddingTop: 10 }}>{m.dateIsSet ? sched : 'Date to vote on'}</p></div>
        </Deck>
      </>
    );
  }

  // The code is only ever shown once, so it stays in view on this visit until they've finished.
  const codeRow = newCode && (
    <Row title="Your code" meta="Keep it to change answers later.">
      <strong className="t wide" style={{ fontSize: 30, letterSpacing: '0.06em' }} data-code aria-label={[...newCode].join(' ')}>{newCode}</strong>
      <button type="button" className="pill" aria-label="Copy your code" onClick={async () => setToast((await copyText(newCode)) ? 'Code copied' : newCode)}>Copy</button>
    </Row>
  );
  const myCats = (me.categories as string[]).map((k) => m.ballot.find((b: M) => b.key === k)?.name ?? k).join(', ');
  const myDates = (me.dates as string[]).map((id) => when(m.dates.find((d: M) => d.id === id)?.startsAt ?? null, tz).split(',')[0]).join(', ');
  const myPlace = m.places.find((p: M) => p.id === me.place)?.name;
  const reply = me.rsvp === 'none' ? 'No reply yet' : ANSWERS.find((a) => a.value === me.rsvp)!.label;

  // ----- every answer, with Change while its vote is open -----
  const choiceRows = (back: 'edit' | 'auto') => {
    const open = (v: View) => <button type="button" className="pill" onClick={() => (view === 'edit' ? setView(v) : change(v, back))}>Change</button>;
    const shut = (t: string) => <span className="m">{t}</span>;
    const row = (k: string, v: string, action: ReactNode) => <Row key={k} title={v} meta={k}>{action}</Row>;
    return (
      <div>
        {codeRow}
        {m.dateIsSet && row('Your reply', reply, open('rsvp'))}
        {votes && !locked && row('Dates you can make', myDates || 'None', dating ? open('dates') : shut('Closed'))}
        {!locked && row('Your start', me.hasLocation ? (me.startLabel ?? 'Your location') : 'Not shared', open('location'))}
        {m.maxVotes > 0 && !locked && row('Your food vote', myCats || 'None yet', ['date_vote', 'voting'].includes(m.status) ? open('categories') : shut('Closed'))}
        {m.status === 'place_vote' && row('Your place vote', myPlace ?? 'Not voted', open('place'))}
        {me.hasLocation && <Switch on={!!me.showOnMap} onChange={(show) => call('/map-visibility', { show })} title="Show me on the map" meta={me.showOnMap ? 'Others see your pin and name' : 'Others see a rough area'} />}
      </div>
    );
  };
  if (view === 'edit') {
    if (!me.canAmend) return <Redirect to={() => setView('code')} />;
    if (locked) return <Redirect to={() => setView('rsvp')} />;
    return (
      <>
        <Header onBack={() => setView('auto')} pig={pig} />
        <Deck name="edit" side={<>
          {choiceRows('edit')}
        </>} end={<>
          <Oops>{error}</Oops>
          <Actions><Btn onClick={() => setView('auto')}>Done</Btn></Actions>
        </>}>
          <Title over={m.name} sub="Change any vote that's still open.">Your choices</Title>
          {told}
        </Deck>
      </>
    );
  }

  // Back on every step, also the first time through: to the screen before this one.
  const prev = trail[trail.indexOf(need as View) - 1];
  const back = editing ? backToEdit : prev && ['dates', 'rsvp', 'location', 'categories', 'place'].includes(screen) ? () => change(prev) : undefined;
  const head = <Header onBack={back} pig={pig} steps={steps} />;
  const flip = (id: string, most = Infinity) => setList(mine.includes(id) ? mine.filter((x: string) => x !== id) : mine.length < most ? [...mine, id] : mine);

  if (screen === 'dates') {
    const send = async (body: unknown) => (await call('/dates', body)) && done();
    return (
      <>
        {head}
        <Deck name="dates" side={<>
          <div>{m.dates.map((d: M) => { const [day, time] = when(d.startsAt, tz).split(', '), on = mine.includes(d.id); return <button key={d.id} type="button" className="r" style={{ minHeight: 68 }} role="checkbox" aria-checked={on} onClick={() => flip(d.id)}><Dot on={on} /><span className="grow t" style={{ fontSize: 30 }}>{day}</span><strong style={{ fontSize: 17 }}>{time}</strong></button>; })}</div>
        </>} end={<>
          {codeRow}
          <Oops>{error}</Oops>
          <Actions><Btn busy={busy} disabled={mine.length === 0} onClick={() => send({ ids: mine })}>{editing ? 'Save' : 'Next'}</Btn><Btn kind="second" disabled={busy} onClick={() => send({ ids: [], none: true })}>None work</Btn></Actions>
        </>}>
          <Title over={m.name} sub="Tick every one you can make." side={`${mine.length} picked`}>When works, {me.name}?</Title>
          {told}
        </Deck>
      </>
    );
  }

  if (screen === 'none' || screen === 'cant') {
    const none = screen === 'none';
    return (
      <>
        {head}
        <Deck name={screen}>
          <Title size="big" over={m.name} sub={`${m.hostName} knows. You can still change ${none ? 'your dates' : 'your reply'}.`}>{none ? 'None of these work' : 'Maybe next time'}</Title>
          {codeRow && <div>{codeRow}</div>}
          <Actions><Btn kind="second" onClick={() => change(none ? 'dates' : 'rsvp')}>{none ? 'Pick dates' : 'Change my reply'}</Btn></Actions>
          {told}
        </Deck>
      </>
    );
  }

  // ----- can you make it, and where from: one screen the first time, one answer at a time when changing -----
  if (screen === 'rsvp' || screen === 'location') {
    const askReply = screen === 'rsvp', askStart = screen === 'location' || (!editing && !locked);
    const sel = pickId || (me.rsvp !== 'none' ? me.rsvp : '');
    const no = askReply && sel === 'no', needsStart = askStart && !no && !me.hasLocation;
    const go = async () => {
      if (askReply) { if (!(await call('/rsvp', { rsvp: sel }))) return; setConfirmedReply(true); setPickId(''); }
      if (askStart) setSettling(false);
      done();
    };
    return (
      <>
        {head}
        <Deck name={screen} map={!!me.hasLocation && !locked} side={<>
          <div>
            {askStart && !no && (
              <>
                <StartRow isSet={!!me.hasLocation} label={me.startLabel ?? null} hint="Finds places fair to everyone. Only you see it, and it's deleted after the meetup." search={async (q) => (await api('POST', `/g/${token}/start-search`, { q }))} save={async (at) => { const r = await api('POST', `/g/${token}/location`, at); setSettling(!editing); setM(r.meetup); }} />
                <Switch on={!!me.showOnMap} onChange={(show) => call('/map-visibility', { show })} title="Show me on the map" meta={me.showOnMap ? 'Others see your pin and name' : 'Others see a rough area, with no name'} />
              </>
            )}
            {codeRow}
          </div>
        </>} end={<>
          <Oops>{error}</Oops>
          <Actions><Btn busy={busy} disabled={(askReply && !sel) || needsStart} onClick={go}>{editing ? 'Save' : no ? 'Send' : needsStart && sel ? 'Add your start' : 'Continue'}</Btn></Actions>
        </>}>
          <Title over={askReply ? `${m.name}, ${sched}` : m.name}>{!askReply ? `Where from, ${me.name}?` : editing ? 'Change your reply' : `Can you make it, ${me.name}?`}</Title>
          {m.dateChange && !editing && askReply && <Note>{m.hostName} moved the date{m.dateChange.replies === 'cleared' ? ' and asked everyone to reply again.' : '. Your reply still stands.'}</Note>}
          {me.rsvpIsDefault && !editing && askReply && <Note>You picked this date, so you're down as going.</Note>}
          {votes && askReply && me.pickedSetDate === false && me.rsvp === 'none' && !me.joinedLate && <Note>This wasn't one of your dates.</Note>}
          {me.joinedLate && askReply && me.rsvp === 'none' && <Note>The date is already set.</Note>}
          {locked && <Note>The plan is set. Only your reply can change.</Note>}
          {askReply && <Pills tall label="Your reply" value={sel} onChange={setPickId} options={ANSWERS} />}
          {askStart && m.guestTravel && m.travelChoices.length > 1 && !no && (
            <div className="group">
              <span className="l">How are you getting there?</span>
              <Pills label="How are you getting there?" value={m.travelMode} onChange={(v: string) => call('/travel', { mode: v })} options={TRAVEL.filter(([v]) => m.travelChoices.includes(v)).map(([value, label]) => ({ value, label }))} />
              <p className="m">{m.hostName} suggested {travelLabel(m.defaultTravel).toLowerCase()}.</p>
            </div>
          )}
          {told}
        </Deck>
      </>
    );
  }

  if (screen === 'categories') {
    return (
      <>
        {head}
        <Deck name="food" side={<>
          <Plates people={total} onPick={(k) => flip(k, m.maxVotes)} items={m.ballot.map((b: M) => ({ ...b, on: mine.includes(b.key) }))} />
        </>} end={<>
          <AdSlot placement="guest_vote" show={m.ads} />
          <Oops>{error}</Oops>
          <Actions><Btn busy={busy} disabled={mine.length === 0} onClick={async () => (await call('/categories', { keys: mine })) && done()}>{editing ? 'Save' : 'Vote'}</Btn></Actions>
        </>}>
          <Title over={m.name} sub={`Pick up to ${m.maxVotes}.`} side={`${mine.length} of ${m.maxVotes}`}>Your vote</Title>
        </Deck>
      </>
    );
  }

  if (screen === 'place') {
    const sel = pickId || me.place || '';
    return (
      <>
        {head}
        <Deck name="place" map side={<>
          <div role="radiogroup" aria-label="Place">{m.places.map((p: M, i: number) => <Row key={p.id} radio on={sel === p.id} onClick={() => setPickId(p.id)} lead={<Dot on={sel === p.id}>{i + 1}</Dot>} title={p.name} meta={p.rating ? `★ ${p.rating}` : (p.address ?? undefined)}>{p.myMinutes != null && <span className="side">{p.myMinutes} min</span>}</Row>)}</div>
          <Credits places={m.places} times={m.places.some((p: M) => p.myMinutes)} />
        </>} end={<>
          <Oops>{error}</Oops>
          <Actions><Btn busy={busy} disabled={!sel} onClick={async () => (await call('/place', { id: sel })) && done()}>{editing ? 'Save' : 'Vote'}</Btn></Actions>
        </>}>
          <Title over={m.name} sub={`${m.progress.placeVoted} of ${total} voted.`}>Pick a place</Title>
        </Deck>
      </>
    );
  }

  if (screen === 'info') {
    return (
      <>
        {head}
        <Deck name="confirmed" map side={<>
          {choiceRows('auto')}
          <Updates token={token} m={m} setM={setM} />
          <Oops>{error}</Oops>
          <p className="links"><Link to="/sign-in">Host your own meetup</Link></p>
        </>} end={<>
          {place?.directions && <Actions><a className="btn" href={place.directions} target="_blank" rel="noopener noreferrer">Directions</a></Actions>}
        </>}>
          <Title size="huge" over={`${m.name} is on`} sub={place?.address}>{place?.name ?? 'No place'}</Title>
          {m.dateChange && <Note>New date: {sched}.</Note>}
          <Facts rows={[['When', sched], ['Food', m.winner?.name ?? 'Not set'], ['Your trip', place?.myMinutes != null ? `${place.myMinutes} min` : 'Not known'], ['Coming', `${m.progress.going} going`]]} />
          {told}
        </Deck>
      </>
    );
  }

  // ----- waiting for the host: the crew map and your own choices -----
  const waitingFor = !m.dateIsSet ? 'sets the date' : m.status === 'place_vote' ? 'locks in the place' : 'picks the place';
  return (
    <>
      {head}
      <Deck name="wait" map side={<>
        {choiceRows('auto')}
        <Updates token={token} m={m} setM={setM} />
        <Oops>{error}</Oops>
      </>} end={<>
        <AdSlot placement="guest_vote" show={m.ads} />
      </>}>
        <Title size="big" over={m.name} sub={`${m.hostName} ${waitingFor} next. It shows up here.`}>{inSoFar >= total && total > 1 ? "That's everyone" : "You're in"}</Title>
        {told}
      </Deck>
    </>
  );
}

function Redirect({ to }: { to: () => void }) {
  useEffect(to, [to]);
  return <Loading />;
}
