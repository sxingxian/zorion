import { useCallback, useEffect, useState } from 'react';
import { LIMITS, OWN_ICONS, halfRoundedUp } from '@zorion/core';
import { Credits } from './sources';
import { mapUrl, planText, sharePlan } from './share';
import { type Scene, useScene } from './stage';
import { WhenPicker, describeLocal, isPastLocal } from './datepick';
import { GuestTravelSwitch, type TravelMode, TRAVEL, travelLabel, travelOptions } from './travel';
import { StartRow } from './start';
import { ApiError, Link, type Me, api, useConfig, deviceZone, fromLocalInput, navigate, openPro, toLocalInput, useAction, useInstall, when } from './lib';
import { Actions, AdSlot, Bin, Brand, Btn, Chevron, Cross, Deck, Dot, Facts, Field, Header, Icon, Loading, Mascot, Note, Oops, Pencil, Pig, Pills, Plates, Ring, Row, Sponsored, type StepsAt, Switch, Title, Toast, copyText, hostSteps, inWords, namesOf } from './ui';

type M = Record<string, any>;
const STATUS: Record<string, string> = { draft: 'Setting up', date_vote: 'Date vote', voting: 'Food vote', places: 'Picking places', place_vote: 'Place vote', confirmed: 'Confirmed', ended: 'Done' };
/** Where a meetup is in the host's steps. Voting on dates happens alongside the food vote. */
const hostStep = (m: M): StepsAt => ({ names: hostSteps, current: { draft: 0, date_vote: 1, voting: 1, places: 2, place_vote: 2 }[m.status as string] ?? 3 });
const minutes = (n: number) => `${n} min`;

// ---------- home ----------
export function Home({ me }: { me: Me }) {
  const [list, setList] = useState<M[] | null>(null);
  const install = useInstall();
  useEffect(() => { api('GET', '/meetups').then((r) => setList(r.meetups)).catch(() => setList([])); }, []);
  const soon = (m: M) => (m.startsAt ? new Date(m.startsAt).getTime() : Infinity); // the next one first; those still voting on a date last
  const now = (list ?? []).filter((m) => m.status !== 'ended').sort((a, b) => soon(a) - soon(b));
  const past = (list ?? []).filter((m) => m.status === 'ended');
  const [lead, ...rest] = now;
  useScene({ view: 'hero', ...(lead ? { people: lead.people, lit: lead.going } : {}) });
  const line = (m: M) => (m.status === 'draft' ? STATUS.draft! : `${m.going} of ${m.people} going`);
  const bin = (m: M) => <Link to={`/m/${m.id}/delete`} className="round bare" aria-label={`Delete ${m.name}`}><Bin /></Link>;
  return (
    <>
      <Brand to="/"><Link to="/account" aria-label="Account" style={{ borderRadius: 24, display: 'flex' }}><Pig avatar={me.avatar} size={48} ringed /></Link></Brand>
      <Deck name={list ? 'home' : 'home_loading'} side={(rest.length > 0 || past.length > 0) && <>
        {rest.length > 0 && (
          <section className="group">
            <h2 className="l wideonly">Coming up</h2>
            <div>{rest.map((m) => (
              <div key={m.id} className="r">
                <Link to={`/m/${m.id}`} className="cover" aria-label={m.name}>{null}</Link>
                <Ring people={m.people} lit={m.going} size={32} stroke={11} />
                <span className="grow">{m.name}<span className="m">{when(m.startsAt, m.timeZone)}</span></span>
                <span className="m" style={{ textAlign: 'right' }}>{STATUS[m.status]}{m.status !== 'draft' && <><br />{line(m)}</>}</span>
                {bin(m)}
              </div>
            ))}</div>
          </section>
        )}
        {past.length > 0 && (
          <section className="group">
            <h2 className="l">Past</h2>
            <div>{past.map((m) => <div key={m.id} className="r"><Link to={`/m/${m.id}`} className="cover" aria-label={m.name}>{null}</Link><span className="grow">{m.name}<span className="m">{when(m.startsAt, m.timeZone).split(',')[0]}</span></span>{bin(m)}</div>)}</div>
          </section>
        )}
      </>} end={<AdSlot placement="host_home" show={me.features.ads} />}>
        {!list ? <p className="m" role="status">Loading</p> : lead ? (
          <>
            <div className="title">
              <div>
                <h1 className="t hero">{lead.name}</h1>
                <p style={{ fontSize: 17, lineHeight: 1.4, paddingTop: 12 }}><strong>{when(lead.startsAt, lead.timeZone)}</strong><br /><span className="m" style={{ fontSize: 'inherit' }}>{lead.status === 'draft' ? '' : `${STATUS[lead.status]}. `}{line(lead)}.</span></p>
              </div>
              {bin(lead)}
            </div>
            <div className="row"><Btn to={`/m/${lead.id}`}>Open</Btn><Btn kind="second" to="/new">New meetup</Btn></div>
          </>
        ) : (
          <>
            <Title size="hero" sub={past.length ? 'Nothing coming up.' : 'No meetups yet.'}>Good fortune, fair walk.</Title>
            <div className="row"><Btn to="/new">New meetup</Btn></div>
          </>
        )}
        {install.can && !install.dismissed && (
          <div className="banner" role="region" aria-label="Install">
            <span className="appicon"><Mascot size={34} /></span>
            <span className="grow"><strong>Add Zorion to your {install.ios || /Android/i.test(navigator.userAgent) ? 'phone' : 'computer'}</strong></span>
            <button type="button" className="pill" onClick={install.install}>Install</button>
            <button type="button" className="round" aria-label="Not now" onClick={install.dismiss}><Cross /></button>
          </div>
        )}
      </Deck>
    </>
  );
}

// ---------- new meetup ----------
interface Own { name: string; icon: string; save: boolean; off?: boolean }
/** Tonight at 8, or tomorrow once it's too late for that. */
const firstDate = () => { const d = new Date(); if (d.getHours() >= 20) d.setDate(d.getDate() + 1); d.setHours(20, 0, 0, 0); return toLocalInput(d); };

export function Create({ me }: { me: Me }) {
  const [step, setStep] = useState<'details' | 'date' | 'dates' | 'own'>('details');
  const [name, setName] = useState('');
  const [dateVote, setDateVote] = useState(false);
  const [start, setStart] = useState(firstDate);
  const [options, setOptions] = useState<string[]>([]);
  const [cats, setCats] = useState<M[]>([]);
  const [ownAllowed, setOwnAllowed] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [own, setOwn] = useState<Own[]>([]);
  const [ownDraft, setOwnDraft] = useState<Own>({ name: '', icon: 'hotpot', save: true });
  const [mode, setMode] = useState<TravelMode>('walk');
  const [guestTravel, setGuestTravel] = useState(false);
  const config = useConfig();
  const [people, setPeople] = useState<string[]>([]);
  const [run, busy, error] = useAction();
  useScene({ view: 'new', people: people.length + 1, lit: 1 });

  useEffect(() => {
    api('GET', '/categories').then((r) => {
      setCats(r.categories);
      setOwnAllowed(r.ownAllowed);
      setPicked(r.categories.slice(0, 5).map((c: M) => c.key));
      setOwn(r.own.map((o: M) => ({ name: o.name, icon: o.icon, save: true, off: true })));
    }).catch(() => {});
  }, []);
  const ownOn = own.filter((o) => !o.off);
  const total = picked.length + ownOn.length;
  const toggle = (key: string) => setPicked((p) => (p.includes(key) ? p.filter((k) => k !== key) : total < LIMITS.ballotMax ? [...p, key] : p));
  const submit = () => run(async () => {
    const r = await api('POST', '/meetups', {
      name, timeZone: deviceZone(), startsAt: dateVote ? null : fromLocalInput(start), dateOptions: dateVote ? options.map((o) => fromLocalInput(o)) : [],
      ballot: [...picked.map((key) => ({ key })), ...ownOn.map((o) => ({ own: { name: o.name, icon: o.icon, save: o.save } }))], travelMode: mode, guestTravel: guestTravel && !!me.features.guestTravel, invitees: people,
    });
    navigate(`/m/${r.meetup.id}`, true);
  });
  const home = () => setStep('details');

  if (step === 'date') return <WhenPicker initial={[start]} people={people.length + 1} onBack={home} onDone={([v]) => { setStart(v!); setDateVote(false); home(); }} />;
  if (step === 'dates') return <WhenPicker many initial={options} people={people.length + 1} onBack={home} onDone={(v) => { setOptions(v); setDateVote(true); home(); }} />;
  if (step === 'own') {
    const add = () => { const o = { ...ownDraft, name: ownDraft.name.trim() }; setOwn([...own.filter((x) => x.name.toLowerCase() !== o.name.toLowerCase()), o]); setOwnDraft({ name: '', icon: 'hotpot', save: true }); home(); };
    return (
      <>
        <Header onBack={home} />
        <Deck name="own">
          <Title sub="Places are found by this name.">Your own food</Title>
          <Field label="Name" value={ownDraft.name} max={LIMITS.categoryName} onChange={(v) => setOwnDraft({ ...ownDraft, name: v })} big focus />
          <div className="group"><span className="l">Icon</span><div className="wraps" role="radiogroup" aria-label="Icon">{OWN_ICONS.map((k) => <button key={k} type="button" className="pill" style={{ width: 52, height: 52, borderRadius: 26, padding: 0 }} role="radio" aria-checked={ownDraft.icon === k} aria-label={k} onClick={() => setOwnDraft({ ...ownDraft, icon: k })}><Icon name={k} size={26} /></button>)}</div></div>
          <Switch on={ownDraft.save} onChange={(save) => setOwnDraft({ ...ownDraft, save })} title="Save for next time" />
          <Actions><Btn disabled={!ownDraft.name.trim() || total >= LIMITS.ballotMax} onClick={add}>Add</Btn></Actions>
        </Deck>
      </>
    );
  }

  const late = !dateVote && isPastLocal(start);
  const ready = name.trim().length > 0 && total >= 1 && (dateVote ? options.length >= 2 : !!fromLocalInput(start) && !late);
  return (
    <>
      <Header back="/" />
      <Deck name="new" side={<>
        <div className="group">
          <span className="l">Getting there</span>
          <Pills label="Getting there" value={mode} onChange={setMode} options={travelOptions(me.features.travel, config?.plans.pro.travel, mode)} />
          <GuestTravelSwitch on={guestTravel} onChange={setGuestTravel} allowed={!!me.features.guestTravel} offered={!!config?.plans.pro.guestTravel} mode={mode} />
        </div>
        <Invitees people={people} onChange={setPeople} most={me.features.groupSize - 1} />
      </>} end={<>
        <Oops>{error}</Oops>
        <Actions><Btn busy={busy} disabled={!ready} onClick={submit}>Create</Btn></Actions>
      </>}>
        <Field label="Name" value={name} max={LIMITS.meetupName} placeholder="Name it" onChange={setName} big />
        <div className="group">
          <span className="l">When</span>
          <div className="wraps">
            <button type="button" className="pill" aria-pressed={!dateVote} onClick={() => setStep('date')}>{dateVote ? 'One date' : describeLocal(start)}</button>
            <button type="button" className="pill" aria-pressed={dateVote} onClick={() => setStep('dates')}>{dateVote ? `${options.length} dates` : 'Vote on dates'}</button>
          </div>
          {late && <p className="err" role="alert">Pick a time later than now.</p>}
        </div>
        <div className="group">
          <span className="l">Food options, {total} of {LIMITS.ballotMax}</span>
          <div className="wraps">
            {cats.map((c) => <button key={c.key} type="button" className="pill" aria-pressed={picked.includes(c.key)} onClick={() => toggle(c.key)}><Icon name={c.icon} size={20} />{c.name}</button>)}
            {own.map((o) => <button key={o.name} type="button" className="pill" aria-pressed={!o.off} onClick={() => setOwn(own.map((x) => (x.name === o.name ? { ...x, off: x.off ? total >= LIMITS.ballotMax : true } : x)))}><Icon name={o.icon} size={20} />{o.name}</button>)}
            <button type="button" className="pill line" onClick={ownAllowed ? () => setStep('own') : openPro}>Your own{!ownAllowed && <span className="tag">Pro</span>}</button>
          </div>
          <p className="m">{total > 1 ? `Each person picks up to ${halfRoundedUp(total)}.` : 'One option, so no vote.'}</p>
        </div>
      </Deck>
    </>
  );
}

/** Who's coming: names as pills. Add opens a box that stays open, so a whole crew goes in quickly. */
function Invitees({ people, onChange, most }: { people: string[]; onChange: (p: string[]) => void; most: number }) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const add = () => { const n = name.trim(); if (n && !people.some((p) => p.toLowerCase() === n.toLowerCase())) onChange([...people, n]); setName(''); };
  const full = people.length >= most;
  return (
    <div className="group">
      <span className="l">Who's coming</span>
      <div className="wraps">
        {people.map((p) => <button key={p} type="button" className="pill" aria-label={`Remove ${p}`} onClick={() => onChange(people.filter((x) => x !== p))}>{p}<Cross /></button>)}
        {!adding && !full && <button type="button" className="pill line" onClick={() => setAdding(true)}>Add a person</button>}
      </div>
      {adding && !full && (
        <form className="inline" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <Field label="Their name" value={name} max={LIMITS.inviteeName} onChange={setName} focus />
          <button type="submit" className="pill" disabled={!name.trim()}>Add</button>
        </form>
      )}
      <p className="m">{full ? `That's everyone your plan allows: ${most + 1} with you.` : 'Others can add themselves from the link.'}</p>
    </div>
  );
}

// ---------- one meetup, from draft to confirmed ----------
export function useMeetup(id: string) {
  const [m, setM] = useState<M | null>(null);
  const [missing, setMissing] = useState(false);
  const refresh = useCallback(() => api('GET', `/meetups/${id}`).then((r) => setM(r.meetup)).catch((e) => { if (e instanceof ApiError && e.status === 404) setMissing(true); }), [id]);
  useEffect(() => {
    refresh();
    const t = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 8000);
    return () => clearInterval(t);
  }, [refresh]);
  return { m, setM, missing, refresh };
}

const catName = (m: M, key: string) => m.ballot.find((b: M) => b.key === key)?.name ?? key;
const REPLY: Record<string, string> = { going: 'Going', maybe: 'Maybe', no: "Can't go" };
/** Under a name in the crew there's only room for a word or two. */
const inShort = (p: M) => (p.rsvp === 'none' && !p.claimed ? 'Invited' : replyOf(p));
const replyOf = (p: M) => REPLY[p.rsvp] ?? (p.claimed ? 'No reply' : 'Not joined');

/** Everyone, each with a link to their page. Lit once they've done what this step asks. */
function Crew({ m, base, avatar, done }: { m: M; base: string; avatar: string; done: (p: M) => boolean }) {
  return (
    <ul className="crew" aria-label="Who's coming" style={m.people.some((p: M) => !p.isHost && p.name.length > 7) ? { '--each': '70px' } as React.CSSProperties : undefined}>
      {m.people.map((p: M) => (
        <li key={p.id}>
          {p.isHost
            ? <div className="in"><Pig avatar={avatar} size={42} ringed /><span>You</span></div>
            : <Link to={`${base}/p/${p.id}`} className={done(p) ? 'in' : ''}><i aria-hidden="true">{p.name[0]?.toUpperCase()}</i><span>{p.name}{p.rsvp !== 'going' && <small>{inShort(p)}</small>}</span></Link>}
        </li>
      ))}
    </ul>
  );
}

/** A place with its trips on a line: the light dot is you, the plain one whoever travels furthest. */
function Trip({ you, far, most }: { you: number | null; far: number; most: number }) {
  const at = (n: number) => `${(n / Math.max(most, 1)) * 92 + 4}%`;
  return <span className="trip" aria-hidden="true"><i /><b style={{ left: at(far) }} />{you !== null && <b className="you" style={{ left: at(you) }} />}</span>;
}

/** A toast that should survive the screen changing (the page is keyed by status, so it remounts). */
let carryToast: string | null = null;

export function HostMeetup({ me, id, sub, pid, m, setM }: { me: Me; id: string; sub?: string; pid?: string; m: M; setM: (m: M) => void }) {
  const [run, busy, error, clear] = useAction();
  const [toast, setToast] = useState<string | null>(() => { const t = carryToast; carryToast = null; return t; });
  const [step, setStepRaw] = useState<string>('');
  const [keys, setKeys] = useState<string[]>(m.myCategories);
  const [theme, setTheme] = useState<'pink' | 'gold'>(me.features.guestTheme && me.theme === 'gold' ? 'gold' : 'pink');
  const [ids, setIds] = useState<string[]>([]);
  const [pick, setPick] = useState<string>('');
  const [choice, setChoice] = useState<{ kind: string; options: string[] } | null>(null);
  const setStep = (s: string) => { clear(); setStepRaw(s); };
  const call = (path: string, body?: unknown, method: 'POST' | 'PATCH' = 'POST') => run(async () => setM((await api(method, `/meetups/${id}${path}`, body)).meetup));
  const base = `/m/${id}`;
  const tz = m.timeZone;
  const sched = when(m.startsAt, tz);
  const all: number = m.people.length;
  const coming: M[] = m.people.filter((p: M) => p.rsvp !== 'no');
  const waiting: M[] = m.people.filter((p: M) => m.waiting.includes(p.id)); // said they'd come and haven't voted: places wait for them
  const quiet: M[] = coming.filter((p) => !p.voted && !p.skipped); // those, and anyone who hasn't replied
  const voting = m.status === 'date_vote' || m.status === 'voting';
  const firstVote = m.status === 'draft' && step !== 'share' && m.maxVotes > 0 && (m.myCategories.length === 0 || step === 'vote');
  const topDate = [...m.dates].sort((a: M, b: M) => b.votes - a.votes)[0] as M | undefined;
  const short: M[] = m.places.filter((p: M) => p.shortlisted).sort((a: M, b: M) => b.votes - a.votes);
  const tie = m.placeLeaders.length > 1;
  // What's about to be locked in: a date, or a place.
  const date = m.dates.find((d: M) => d.id === pick) ?? topDate;
  const finalPick: string = short.some((p) => p.id === pick) ? pick : tie ? '' : (short[0]?.id ?? '');
  const ownPick = m.status === 'places' && step === 'own' && ids.length > 1;

  // ----- what the city shows for each step -----
  const map = { source: `/meetups/${id}/map`, version: `${m.status}:${m.people.filter((p: M) => p.hasLocation).length}:${m.startLabel}:${m.showOnMap}:${m.places.length}:${m.chosenPlace ?? ''}` };
  let scene: Scene = { view: 'new', people: all, lit: m.counts.going };
  if (!sub) {
    if (m.status === 'draft') scene = { view: 'vote', people: all, lit: firstVote && keys.length === 0 ? 0 : 1 };
    else if (m.status === 'date_vote' && step === 'date') scene = { view: 'vote', people: all, lit: date?.votes ?? 0 };
    else if (voting) scene = { view: 'vote', people: coming.length, lit: coming.length - quiet.length, map };
    else if (m.status === 'places') scene = { view: 'vote', people: all, map, picks: ownPick ? [pick] : ids, ...(ownPick ? { only: ids } : {}) };
    else if (m.status === 'place_vote') scene = { view: 'vote', people: coming.length, lit: coming.filter((p) => p.votedPlace).length, map, picks: finalPick ? [finalPick] : [], only: short.map((p) => p.id) };
    else scene = { view: 'vote', people: all, map, picks: m.chosenPlace ? [m.chosenPlace] : [] };
  }
  useScene(scene);

  const steps = hostStep(m);
  const edit = m.status === 'ended' ? undefined : <Link to={`${base}/edit`} className="round" aria-label="Edit meetup"><Pencil /></Link>;
  const copyLink = async () => setToast((await copyText(m.link)) ? 'Link copied' : m.link);
  const linkRow = <div className="copyrow"><span>{m.link.replace(/^https?:\/\//, '')}</span><button type="button" className="pill" onClick={copyLink}>Copy link</button></div>;
  const share = async () => {
    if (navigator.share) await navigator.share({ title: m.name, text: `${me.display_name} invited you to ${m.name}`, url: m.link }).catch(() => {});
    else await copyLink();
  };
  const done = <Toast text={toast} onDone={() => setToast(null)} />;

  // ----- sub-pages -----
  if (sub === 'edit') return <EditMeetup m={m} base={base} call={call} busy={busy} error={error} pro={me.features.guestTheme} features={me.features} />;
  if (sub === 'delete') return <DeleteMeetup m={m} base={base} run={run} busy={busy} error={error} id={id} />;
  if (sub === 'changes') return <Changes m={m} id={id} base={base} call={call} busy={busy} />;
  if (sub === 'person') {
    const p = m.people.find((x: M) => x.id === pid);
    if (!p) return <><Header back={base} /><Deck name="nobody"><Title over={m.name}>Not on the list</Title><p className="m">That person may have been removed.</p></Deck></>;
    return (
      <>
        <Header back={base} />
        <Deck name="person" side={<>
          <div>
            {!p.voted && !p.skipped && m.status === 'voting' && <Row title="Skip for this vote" meta={`Carry on without ${p.name}'s food vote.`}><button type="button" className="pill" disabled={busy} onClick={() => call(`/people/${p.id}/skip`)}>Skip</button></Row>}
            {p.claimed && <Row title="New code" meta={`Only if ${p.name} asks. They get a new one next time.`}><button type="button" className="pill" disabled={busy} onClick={async () => (await call(`/people/${p.id}/reset-code`)) && setToast('Code reset')}>Reset</button></Row>}
            <Row title="Take off the list" meta="Their reply, votes and start are deleted."><button type="button" className="pill danger" disabled={busy} onClick={() => run(async () => { setM((await api('DELETE', `/meetups/${id}/people/${p.id}`)).meetup); navigate(base, true); })}>Remove {p.name}</button></Row>
          </div>
        </>} end={<>
          <Oops>{error}</Oops>
        </>}>
          <Title over={m.name}>{p.name}</Title>
          <Facts rows={[['Reply', replyOf(p)], ['Food', p.voted ? 'Voted' : p.skipped ? 'Skipped' : 'Not voted yet'], ['Start', p.hasLocation ? 'Shared' : 'Not shared'], m.guestTravel ? ['Travels by', `${travelLabel(p.travel)}${p.travelPicked ? '' : ' (default)'}`] : ['Code', p.claimed ? 'Set' : 'Not joined yet']]} />
          {done}
        </Deck>
      </>
    );
  }

  // ----- draft: your vote first, then send the link -----
  if (firstVote) {
    const flip = (k: string) => setKeys((cur) => (cur.includes(k) ? cur.filter((x) => x !== k) : cur.length < m.maxVotes ? [...cur, k] : cur));
    return (
      <>
        <Header back="/" steps={steps} right={edit} />
        <Deck name="vote" side={<Plates people={all} onPick={flip} items={m.ballot.map((b: M) => ({ ...b, on: keys.includes(b.key) }))} />} end={<>
          <Oops>{error}</Oops>
          <Actions><Btn busy={busy} disabled={keys.length === 0} onClick={async () => (await call('/vote', { keys })) && setStep('share')}>Vote</Btn></Actions>
        </>}>
          <Title over={m.name} sub={`You go first. Pick up to ${m.maxVotes}.`} side={`${keys.length} of ${m.maxVotes}`}>Your vote</Title>
        </Deck>
      </>
    );
  }
  if (m.status === 'draft') {
    const pro = me.features.guestTheme, body = { guestTheme: pro ? theme : 'pink' };
    return (
      <>
        <Header onBack={m.maxVotes > 0 ? () => setStep('vote') : () => navigate('/')} steps={steps} right={edit} />
        <Deck name="share">
          <Title size="big" over={m.name} sub="Guests reply, vote and add their start. No account needed.">{all > 1 && m.maxVotes > 0 ? `One down, ${inWords(all - 1)} to go` : 'Share the link'}</Title>
          <div className="copyrow">
            <span>{m.link.replace(/^https?:\/\//, '')}</span>
            <button type="button" className="pill" disabled={busy} onClick={async () => { const copied = await copyText(m.link); carryToast = copied ? 'Link copied' : m.link; if (!(await call('/share', body))) carryToast = null; }}>Copy</button>
          </div>
          {pro && <div className="r"><span className="grow">What guests see</span><div style={{ width: 160 }}><Pills label="Guest theme" value={theme} onChange={setTheme} options={[{ value: 'pink', label: 'Pink' }, { value: 'gold', label: 'Gold' }]} /></div></div>}
          <Oops>{error}</Oops>
          <Actions><Btn busy={busy} onClick={async () => (await call('/share', body)) && share()}>Share</Btn></Actions>
        </Deck>
      </>
    );
  }

  // ----- set the date from the votes -----
  if (m.status === 'date_vote' && step === 'date' && date) {
    return (
      <>
        <Header onBack={() => setStep('')} steps={steps} />
        <Deck name="set_date" side={<>
          <div role="radiogroup" aria-label="Date">
            {m.dates.map((d: M) => (
              <button key={d.id} type="button" className="r" style={{ minHeight: 74 }} role="radio" aria-checked={d.id === date.id} onClick={() => setPick(d.id)}>
                <span className="ringed" style={{ width: 52, height: 52 }}><Ring people={all} lit={d.votes} size="100%" stroke={7} /><span>{d.votes}</span></span>
                <span className="grow">{when(d.startsAt, tz)}<span className="m">{d.names.map((n: string) => (n === me.display_name ? 'You' : n)).join(', ')}</span></span>
                {d.id === topDate?.id && <span className="side">Most votes</span>}
              </button>
            ))}
          </div>
          <p className="m">Whoever picked it is marked as going.</p>
        </>} end={<>
          <Oops>{error}</Oops>
          <Actions><Btn busy={busy} onClick={async () => (await call('/date', { id: date.id })) && setStep('')}>Set {when(date.startsAt, tz).split(',')[0]}</Btn></Actions>
        </>}>
          <Title over={m.name} sub={`${m.dateAnswered} of ${all} answered.`}>Set the date</Title>
        </Deck>
      </>
    );
  }

  // ----- the votes come in: wait or skip, then find the middle -----
  if (voting) {
    const findMiddle = (extra: M = {}) => run(async () => {
      try {
        setM((await api('POST', `/meetups/${id}/middle`, extra)).meetup);
        setChoice(null);
      } catch (e) {
        if (e instanceof ApiError && e.code === 'tie') return setChoice({ kind: 'tie', options: e.data.leaders });
        if (e instanceof ApiError && e.code === 'no_places') return setChoice({ kind: 'no_places', options: m.ballot.map((b: M) => b.key).filter((k: string) => k !== extra.key) });
        throw e;
      }
    });
    const votes = (k: string): number => m.categoryTally.find((t: M) => t.key === k)?.votes ?? 0;
    if (choice) {
      const ok = choice.options.includes(pick);
      return (
        <>
          <Header onBack={() => { clear(); setChoice(null); }} steps={steps} />
          <Deck name={choice.kind} side={<>
            <Plates radio people={coming.length} onPick={setPick} items={m.ballot.filter((b: M) => choice.options.includes(b.key)).map((b: M) => ({ ...b, on: pick === b.key, votes: votes(b.key) }))} />
          </>} end={<>
            <Oops>{error}</Oops>
            <Actions><Btn busy={busy} disabled={!ok} onClick={() => findMiddle({ key: pick, override: choice.kind === 'no_places' })}>{ok ? `Go with ${catName(m, pick)}` : 'Pick one'}</Btn></Actions>
          </>}>
            <Title over={m.name} sub={choice.kind === 'tie' ? 'You decide.' : 'Pick another option.'}>{choice.kind === 'tie' ? "It's a tie" : 'No places nearby'}</Title>
          </Deck>
        </>
      );
    }
    const dating = m.status === 'date_vote', vote = m.maxVotes > 0, inAlready = coming.length - quiet.length;
    const most = m.categoryLeaders.length === 1 ? `${catName(m, m.categoryLeaders[0])} has the most votes.` : m.categoryLeaders.length > 1 ? "It's a tie so far." : '';
    const start = <StartRow isSet={m.hasLocation} label={m.startLabel} hint="Add it to find places" search={async (q) => (await api('POST', `/meetups/${id}/start-search`, { q }))} save={async (at) => setM((await api('POST', `/meetups/${id}/location`, at)).meetup)} />;
    const skip = () => run(async () => { let cur = m; for (const p of waiting) cur = (await api('POST', `/meetups/${id}/people/${p.id}/skip`)).meetup; setM(cur); });
    return (
      <>
        <Header back="/" steps={steps} right={edit} />
        <Deck name="live" map side={<>
          <Plates small people={coming.length} items={m.ballot.map((b: M) => ({ ...b, votes: votes(b.key), won: !quiet.length && m.categoryLeaders.includes(b.key) && votes(b.key) > 0 }))} />
          <div>
            {dating && topDate
              ? <Row title={when(topDate.startsAt, tz).split(',')[0]} meta={`Leading date. ${m.dateAnswered} of ${all} answered.`}><button type="button" className="pill" onClick={() => setStep('date')}>See votes</button></Row>
              : <Row title={sched} meta={`${m.counts.going} going, ${m.counts.maybe} maybe, ${m.counts.noReply} no reply`} />}
            {(m.hasLocation || dating) && start}
            {m.hasLocation && <Switch on={m.showOnMap} onChange={(show) => call('/map-visibility', { show })} title="Show me on the map" meta={m.showOnMap ? 'Others see your pin and name' : 'Others see a rough area'} />}
          </div>
          {m.guestTravel && <div className="group"><span className="l">You travel by</span><Pills label="You travel by" value={m.myTravel} onChange={(v: string) => call('/travel', { mode: v })} options={TRAVEL.filter(([v]) => v === 'walk' || me.features.travel.includes(v)).map(([value, label]) => ({ value, label }))} /></div>}
        </>} end={<>
          {linkRow}
          <Oops>{error}</Oops>
          <Actions>
            {dating ? <Btn onClick={() => setStep('date')}>Set the date</Btn> : (
              <>
                <Btn busy={busy} disabled={waiting.length > 0 || !m.hasLocation} onClick={() => findMiddle()}>Find places</Btn>
                {waiting.length > 0 && <Btn kind="second" disabled={busy} onClick={skip}>Skip {waiting.length === 1 ? waiting[0]!.name : 'them'}</Btn>}
              </>
            )}
          </Actions>
        </>}>
          <Title over={m.name} sub={vote && quiet.length ? `Waiting for ${namesOf(quiet.map((p) => p.name))}.` : most}>{!vote ? `${coming.length - m.counts.noReply} of ${coming.length} replied` : quiet.length ? `${inAlready} of ${coming.length} voted` : "Everyone's in"}</Title>
          <Crew m={m} base={base} avatar={me.avatar} done={(p) => p.voted || p.skipped} />
          {!m.hasLocation && !dating && start}
          {done}
        </Deck>
      </>
    );
  }

  // ----- places: shortlist, then your own pick -----
  const n = (p: M) => m.places.filter((x: M) => m.status !== 'place_vote' || x.shortlisted).findIndex((x: M) => x.id === p.id) + 1; // the number on the map, which counts only what's up for the vote
  const about = (p: M) => [p.rating ? `★ ${p.rating}` : '', m.guestTravel && p.longestMode ? `longest by ${travelLabel(p.longestMode).toLowerCase()}` : '', p.openNow === false ? 'closed now' : ''].filter(Boolean).join(', ') || undefined;
  const furthest = Math.max(1, ...m.places.map((p: M) => p.longest));
  const placeRow = (p: M, on: boolean, onClick: () => void, radio?: boolean) => (
    <Row key={p.id} radio={radio} on={on} onClick={onClick} lead={<Dot on={on}>{n(p)}</Dot>} title={p.name} meta={about(p)}>
      <Trip you={p.myMinutes} far={p.longest} most={furthest} /><span className="num">{minutes(p.longest)}</span>
    </Row>
  );
  if (ownPick) {
    return (
      <>
        <Header onBack={() => setStep('')} steps={steps} />
        <Deck name="own_pick" map side={<>
          <div role="radiogroup" aria-label="Place">{m.places.filter((p: M) => ids.includes(p.id)).map((p: M) => placeRow(p, pick === p.id, () => setPick(p.id), true))}</div>
        </>} end={<>
          <Oops>{error}</Oops>
          <Actions><Btn busy={busy} disabled={!ids.includes(pick)} onClick={async () => (await call('/shortlist', { ids, hostPick: pick })) && share()}>Vote and share</Btn></Actions>
        </>}>
          <Title over={m.name} sub="You vote first.">Your pick</Title>
        </Deck>
      </>
    );
  }
  if (m.status === 'places') {
    const flip = (x: string) => setIds((cur) => (cur.includes(x) ? cur.filter((y) => y !== x) : cur.length < m.maxShortlist ? [...cur, x] : cur));
    const only = ids.length === 1 ? m.places.find((p: M) => p.id === ids[0]) : null;
    return (
      <>
        <Header onBack={() => call('/back')} steps={steps} right={edit} />
        <Deck name="places" map side={<>
          <div>{m.places.map((p: M) => placeRow(p, ids.includes(p.id), () => flip(p.id)))}</div>
          <p className="key"><span><b className="you" />You</span><span><b />Longest trip</span></p>
          <Credits places={m.places} />
          <Sponsored placement="shortlist" category={m.winner} show={me.features.ads} />
        </>} end={<>
          <Oops>{error}</Oops>
          <Actions><Btn busy={busy} disabled={ids.length === 0} onClick={() => (only ? call('/shortlist', { ids }) : setStep('own'))}>{only ? `Lock in ${only.name}` : ids.length ? 'Start the vote' : 'Pick a place'}</Btn></Actions>
        </>}>
          <Title over={`${m.name}, ${catName(m, m.winner).toLowerCase()}`} sub={`One to lock it in, up to ${m.maxShortlist} for a vote.`} side={`${ids.length} of ${m.maxShortlist}`}>Pick places</Title>
        </Deck>
      </>
    );
  }

  // ----- final vote -----
  if (m.status === 'place_vote') {
    const voted = coming.filter((p) => p.votedPlace).length;
    return (
      <>
        <Header back="/" steps={steps} right={edit} />
        <Deck name="place_vote" map side={<>
          <div role="radiogroup" aria-label="Place to lock in">
            {short.map((p) => <Row key={p.id} radio on={finalPick === p.id} onClick={() => setPick(p.id)} lead={<Dot on={finalPick === p.id}>{n(p)}</Dot>} title={p.name} meta={`Up to ${minutes(p.longest)}`}><span className="side">{p.votes} {p.votes === 1 ? 'vote' : 'votes'}</span></Row>)}
          </div>
          <Credits places={short} />
        </>} end={<>
          <Crew m={m} base={base} avatar={me.avatar} done={(p) => p.votedPlace} />
          {linkRow}
          <Oops>{error}</Oops>
          <Actions><Btn busy={busy} disabled={!finalPick} onClick={() => call('/lock', { id: finalPick })}>{finalPick ? `Lock in ${short.find((p) => p.id === finalPick)!.name}` : 'Pick a place'}</Btn></Actions>
        </>}>
          <Title over={m.name} sub={`${voted} of ${coming.length} voted.${tie ? " It's a tie, so you pick." : ''}`}>Final vote</Title>
          {done}
        </Deck>
      </>
    );
  }

  // ----- confirmed -----
  const place = m.places.find((p: M) => p.id === m.chosenPlace);
  const food = m.winner ? m.ballot.find((b: M) => b.key === m.winner) : null;
  const at = place ? { name: place.name, address: place.address, lat: place.lat, lng: place.lng } : null;
  const plan = { name: m.name, when: sched, place: at, food: m.winner ? { name: catName(m, m.winner), icon: food?.icon } : null, going: m.counts.going, link: m.link, gold: m.guestTheme === 'gold' };
  const shareThePlan = async () => {
    const r = await sharePlan(plan);
    if (r === 'unsupported') setToast((await copyText(planText(plan))) ? 'Plan copied' : 'Could not share');
  };
  const directions = mapUrl(at);
  return (
    <>
      <Header back="/" steps={steps} right={edit} />
      <Deck name="confirmed" map side={<>
        <Facts rows={[['When', sched], ['Food', m.winner ? catName(m, m.winner) : 'Not set'], ['Your trip', place?.myMinutes != null ? minutes(place.myMinutes) : 'Not known'], ['Coming', `${m.counts.going} going${m.counts.maybe ? `, ${m.counts.maybe} maybe` : ''}`]]} />
        {m.unseenChanges > 0 && <Row to={`${base}/changes`} title={`${m.unseenChanges} guest ${m.unseenChanges === 1 ? 'change' : 'changes'}`} meta="Since you confirmed"><Chevron /></Row>}
        <Crew m={m} base={base} avatar={me.avatar} done={(p) => p.rsvp === 'going'} />
      </>} end={<>
        <Oops>{error}</Oops>
        <Actions><Btn onClick={shareThePlan}>Share the plan</Btn>{directions && <a className="btn second" href={directions} target="_blank" rel="noopener noreferrer">Directions</a>}</Actions>
      </>}>
        <Title size="huge" over={m.status === 'ended' ? `${m.name} has ended` : `${m.name} is on`} sub={place?.address}>{place?.name ?? 'No place'}</Title>
        {done}
      </Deck>
    </>
  );
}

function EditMeetup({ m, base, call, busy, error, pro, features }: { m: M; base: string; call: (path: string, body?: unknown, method?: 'POST' | 'PATCH') => Promise<boolean>; busy: boolean; error: string | null; pro: boolean; features: { travel: string[]; guestTravel?: boolean } }) {
  const [name, setName] = useState<string>(m.name);
  const [start, setStart] = useState(m.startsAt ? toLocalInput(new Date(m.startsAt)) : '');
  const [picking, setPicking] = useState(false);
  const [clear, setClear] = useState(false);
  const [theme, setTheme] = useState<'pink' | 'gold'>(m.guestTheme);
  const [mode, setMode] = useState<TravelMode>(m.travelMode);
  const [guestTravel, setGuestTravel] = useState<boolean>(m.guestTravel);
  const config = useConfig();
  const modeOpen = ['draft', 'date_vote', 'voting', 'places'].includes(m.status);
  const iso = fromLocalInput(start);
  const dateChanged = !!iso && !!m.startsAt && new Date(iso).getTime() !== new Date(m.startsAt).getTime();
  const save = async () => (await call('', { ...(name.trim() !== m.name ? { name } : {}), ...(dateChanged ? { startsAt: iso, clearReplies: clear } : {}), ...(theme !== m.guestTheme ? { guestTheme: theme } : {}), ...(mode !== m.travelMode ? { travelMode: mode } : {}), ...(guestTravel !== m.guestTravel ? { guestTravel } : {}) }, 'PATCH')) && navigate(base);
  if (picking) return <WhenPicker initial={[start]} people={m.people.length} onBack={() => setPicking(false)} onDone={([v]) => { setStart(v!); setPicking(false); }} />;
  return (
    <>
      <Header back={base} />
      <Deck name="edit" side={<>
        {modeOpen && (
          <div className="group">
            <span className="l">Getting there</span>
            <Pills label="Getting there" value={mode} onChange={setMode} options={travelOptions(features.travel, config?.plans.pro.travel, m.travelMode)} />
            <GuestTravelSwitch on={guestTravel} onChange={setGuestTravel} allowed={!!features.guestTravel || m.guestTravel} offered={!!config?.plans.pro.guestTravel} mode={mode} />
            {(mode !== m.travelMode || guestTravel !== m.guestTravel) && m.status === 'places' && <Note>The places found are cleared. Find places again after saving.</Note>}
          </div>
        )}
        {pro && <div className="group"><span className="l">What guests see</span><Pills label="Guest theme" value={theme} onChange={setTheme} options={[{ value: 'pink', label: 'Pink' }, { value: 'gold', label: 'Gold' }]} /></div>}
        <Row to={`${base}/delete`} title="Delete meetup" label="Delete meetup"><Chevron /></Row>
      </>} end={<>
        <Oops>{error}</Oops>
        <Actions><Btn busy={busy} disabled={!name.trim()} onClick={save}>Save</Btn><Btn kind="second" to={base}>Cancel</Btn></Actions>
      </>}>
        <Field label="Name" value={name} max={LIMITS.meetupName} onChange={setName} big />
        {m.startsAt && <div className="group"><span className="l">When</span><div className="wraps"><button type="button" className="pill" onClick={() => setPicking(true)}>{describeLocal(start)}</button></div></div>}
        {dateChanged && <Switch on={clear} onChange={setClear} title="Ask everyone to reply again" meta={clear ? "Everyone's reply will be cleared." : `Replies are kept: ${m.counts.going} going.`} />}
      </Deck>
    </>
  );
}

function DeleteMeetup({ m, base, run, busy, error, id }: { m: M; base: string; run: (fn: () => Promise<unknown>) => Promise<boolean>; busy: boolean; error: string | null; id: string }) {
  return (
    <>
      <Header back={base} />
      <Deck name="delete">
        <Title over={m.name} sub="This deletes the meetup for everyone, including all replies and starting places. Guests can no longer open their link. It can't be undone.">Delete this meetup?</Title>
        <Oops>{error}</Oops>
        <Actions><Btn to={base}>Keep it</Btn><Btn kind="second" className="danger" busy={busy} onClick={async () => (await run(async () => { await api('DELETE', `/meetups/${id}`); })) && navigate('/', true)}>Delete for everyone</Btn></Actions>
      </Deck>
    </>
  );
}

function Changes({ m, id, base, call, busy }: { m: M; id: string; base: string; call: (path: string, body?: unknown) => Promise<boolean>; busy: boolean }) {
  const [rows, setRows] = useState<M[] | null>(null);
  useEffect(() => { api('GET', `/meetups/${id}/changes`).then((r) => setRows(r.changes)).catch(() => setRows([])); }, [id]);
  const ago = (iso: string) => { const min = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60000)); return min < 60 ? `${min} min ago` : `${Math.round(min / 60)} hr ago`; };
  if (!rows) return <Loading />;
  return (
    <>
      <Header back={base} />
      <Deck name="changes">
        <Title over={m.name} sub={rows.length ? undefined : 'No changes yet.'}>Guest changes</Title>
        <div>{rows.map((r) => <Row key={r.id} lead={<Dot on={false}>{(r.name ?? '?')[0]}</Dot>} title={r.name} meta={r.detail}><span className="m">{ago(r.at)}</span></Row>)}</div>
        <Actions><Btn busy={busy} onClick={async () => (await call('/changes/seen')) && navigate(base)}>Mark as seen</Btn></Actions>
      </Deck>
    </>
  );
}
