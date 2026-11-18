import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { LIMITS, OWN_ICONS, halfRoundedUp } from '@zorion/core';
import { CrewMap, ring } from './map';
import { Credits } from './sources';
import { planText, sharePlan } from './share';
import { DateTimeField, DateVotePicker } from './datepick';
import { GuestTravelSwitch, type TravelMode, TRAVEL, travelLabel, travelOptions } from './travel';
import { StartCard } from './start';
import { ApiError, Link, type Me, api, useConfig, deviceZone, fromLocalInput, navigate, openPro, toLocalInput, useAction, useInstall, when } from './lib';
import { Actions, Btn, Check, Chevron, Chip, Cross, Facts, Field, Header, Icon, Loading, Mascot, Note, Oops, Person, Pick, Pig, Plus, Remove, Seg, AdSlot, Sponsored, Switch, Tally, Toast, copyText, hostSteps } from './ui';
import { MeetupMap } from './meetupmap';

type M = Record<string, any>;
const STATUS: Record<string, string> = { draft: 'Setting up', date_vote: 'Date vote', voting: 'Food vote', places: 'Picking places', place_vote: 'Place vote', confirmed: 'Confirmed', ended: 'Done' };
/** Where a meetup is in the host's steps: Invite, (Date), Food, Place, Confirmed. */

export function hostStep(m: M): { names: string[]; current: number } {
  const names = hostSteps(m.dateMode === 'vote');
  const at = { draft: 'Invite', date_vote: 'Date', voting: 'Food', places: 'Place', place_vote: 'Place', confirmed: 'Confirmed', ended: 'Confirmed' }[m.status as string] ?? 'Invite';
  return { names, current: Math.max(0, names.indexOf(at)) };
}

// ---------- home ----------
export function Home({ me }: { me: Me }) {
  const [list, setList] = useState<M[] | null>(null);
  const install = useInstall();
  useEffect(() => { api('GET', '/meetups').then((r) => setList(r.meetups)).catch(() => setList([])); }, []);
  const now = (list ?? []).filter((m) => m.status !== 'ended');
  const past = (list ?? []).filter((m) => m.status === 'ended');
  return (
    <main className="screen" style={{ gap: 16, paddingTop: 20 }}>
      <h1 className="display h0">Meetups</h1>
      {install.can && !install.dismissed && (
        <div className="banner" role="region" aria-label="Install">
          <span className="appicon" style={{ width: 44, height: 44, borderRadius: 12 }}><Mascot size={34} /></span>
          <span className="grow stack" style={{ gap: 0 }}><strong>Add Zorion to your {install.ios || /Android/i.test(navigator.userAgent) ? 'phone' : 'computer'}</strong><span className="small">Opens like an app</span></span>
          <Btn className="sm" onClick={install.install}>Install</Btn>
          <button className="sq" aria-label="Not now" onClick={install.dismiss}><Cross /></button>
        </div>
      )}
      {!list ? <Loading /> : now.length === 0 && past.length === 0 ? <Note>No meetups yet.</Note> : (
        <div className="cards stagger">
          {now.map((m) => {
            const pct = m.people ? Math.round((m.going / m.people) * 100) : 0;
            return (
              <div key={m.id} className="card mcard mwrap">
                <Link to={`/m/${m.id}`} className="mlink" aria-label={m.name}>{null}</Link>
                <span className="row between" style={{ alignItems: 'flex-start' }}><span className="display h1">{m.name}</span><Chip kind={m.status === 'confirmed' ? 'ok' : undefined}>{STATUS[m.status]}</Chip></span>
                <span className="small" style={{ fontSize: 14 }}>{when(m.startsAt, m.timeZone)}</span>
                <span className="row" style={{ marginTop: 'auto' }}><span className="bar"><b style={{ width: `${pct}%` }} /></span><span style={{ fontSize: 13, fontWeight: 600 }}>{m.going} of {m.people} going</span></span>
                <span className="mfoot"><Link to={`/m/${m.id}/delete`} className="mdel" aria-label={`Delete ${m.name}`}>Delete</Link></span>
              </div>
            );
          })}
        </div>
      )}
      {past.length > 0 && (
        <section className="group"><span className="label">Past</span>
          <div className="list">{past.map((m) => <div key={m.id} className="li"><Link to={`/m/${m.id}`} className="grow"><strong>{m.name}</strong> <span className="small">{when(m.startsAt, m.timeZone).split(',')[0]}</span></Link><Link to={`/m/${m.id}/delete`} className="mdel" aria-label={`Delete ${m.name}`}>Delete</Link></div>)}</div>
        </section>
      )}
      <AdSlot placement="host_home" show={me.features.ads} />
      <span className="only-phone" style={{ display: 'contents' }}><Actions><Btn to="/new"><Plus />New meetup</Btn></Actions></span>
    </main>
  );
}

// ---------- new meetup ----------
interface Own { name: string; icon: string; save: boolean; off?: boolean }
export function Create({ me }: { me: Me }) {
  const [step, setStep] = useState<'details' | 'dates' | 'own' | 'people'>('details');
  const [name, setName] = useState('');
  const [dateVote, setDateVote] = useState(false);
  const [start, setStart] = useState(() => { const d = new Date(); d.setHours(20, 0, 0, 0); return toLocalInput(d); });
  const [options, setOptions] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  const [cats, setCats] = useState<M[]>([]);
  const [ownAllowed, setOwnAllowed] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [own, setOwn] = useState<Own[]>([]);
  const [ownDraft, setOwnDraft] = useState<Own>({ name: '', icon: 'hotpot', save: true });
  const [mode, setMode] = useState<TravelMode>('walk');
  const [guestTravel, setGuestTravel] = useState(false);
  const config = useConfig();
  const [people, setPeople] = useState<string[]>([]);
  const [person, setPerson] = useState('');
  const [run, busy, error] = useAction();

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

  if (step === 'dates') {
    return (
      <>
        <Header title="When could it be?" sub={name || 'New meetup'} onBack={() => setStep('details')} />
        <main className="screen">
          <div className="row between" style={{ alignItems: 'flex-start' }}><p className="small" style={{ fontSize: 14 }}>Guests tick the ones they can make.</p><Chip>{options.length} of {LIMITS.dateOptionsMax}</Chip></div>
          <div className="stack">{options.map((o) => <div key={o} className="pick rise"><span className="grow"><strong>{when(fromLocalInput(o), deviceZone())}</strong></span><Remove label="Remove this date" onClick={() => setOptions(options.filter((x) => x !== o))} /></div>)}</div>
          <button type="button" className="dash" onClick={() => setPicking(true)}><Plus />{options.length ? 'Change dates' : 'Pick dates'}</button>
          <DateVotePicker open={picking} values={options} onClose={() => setPicking(false)} onDone={(v) => { setOptions([...v].sort()); setPicking(false); }} />
          <Actions>
            <Btn disabled={options.length < 2} onClick={() => { setDateVote(true); setStep('details'); }}>Use {options.length || ''} dates</Btn>
            <Btn kind="second" onClick={() => { setDateVote(false); setStep('details'); }}>One date</Btn>
          </Actions>
        </main>
      </>
    );
  }
  if (step === 'own') {
    const ok = ownDraft.name.trim().length > 0;
    return (
      <>
        <Header title="Your own food option" sub={name || 'New meetup'} onBack={() => setStep('details')} />
        <main className="screen">
          <div className="row" style={{ alignItems: 'flex-end', gap: 12 }}>
            <div className="tile pop" aria-pressed="true" style={{ flex: 'none', width: 108 }}><Icon name={ownDraft.icon} /><span className="stack" style={{ gap: 0 }}><b>{ownDraft.name || 'Name'}</b><span className="small">Preview</span></span></div>
            <div className="grow"><Field label="Name" value={ownDraft.name} max={LIMITS.categoryName} onChange={(v) => setOwnDraft({ ...ownDraft, name: v })} /></div>
          </div>
          <div className="row between"><span className="label">Pick an icon</span></div>
          <div className="grid4">{OWN_ICONS.map((k) => <button key={k} className="tile" style={{ minHeight: 64, alignItems: 'center', justifyContent: 'center' }} aria-pressed={ownDraft.icon === k} aria-label={k} onClick={() => setOwnDraft({ ...ownDraft, icon: k })}><Icon name={k} size={28} /></button>)}</div>
          <p className="small">Places are found by this name.</p>
          <Switch on={ownDraft.save} onChange={(save) => setOwnDraft({ ...ownDraft, save })} title="Save for next time" />
          <Actions><Btn disabled={!ok || total >= LIMITS.ballotMax} onClick={() => { setOwn([...own.filter((o) => o.name.toLowerCase() !== ownDraft.name.trim().toLowerCase()), { ...ownDraft, name: ownDraft.name.trim() }]); setOwnDraft({ name: '', icon: 'hotpot', save: true }); setStep('details'); }}>Add</Btn></Actions>
        </main>
      </>
    );
  }
  if (step === 'people') {
    const add = () => { const n = person.trim(); if (n && !people.some((p) => p.toLowerCase() === n.toLowerCase())) setPeople([...people, n]); setPerson(''); };
    return (
      <>
        <Header title="Who's coming?" sub={name} onBack={() => setStep('details')} />
        <main className="screen">
          <Field label="Name" value={person} max={LIMITS.inviteeName} placeholder="Add a name" onChange={setPerson} />
          <Btn kind="second" disabled={!person.trim()} onClick={add}>Add</Btn>
          <div className="card" style={{ padding: '2px 4px 2px 12px' }}>
            <Person name={me.display_name} tag="you · host" />
            {people.map((p) => <Person key={p} name={p} right={<Remove label={`Remove ${p}`} onClick={() => setPeople(people.filter((x) => x !== p))} />} />)}
          </div>
          <p className="small">Others can add themselves from the link.</p>
          <Oops>{error}</Oops>
          <Actions><Btn busy={busy} onClick={submit}>Create</Btn></Actions>
        </main>
      </>
    );
  }
  const ready = name.trim().length > 0 && total >= 1 && (dateVote ? options.length >= 2 : !!fromLocalInput(start));
  return (
    <>
      <Header title="New meetup" back="/" />
      <main className="screen" style={{ gap: 14 }}>
        <Field label="Name" value={name} max={LIMITS.meetupName} placeholder="Midnight poetry party" onChange={setName} />
        {dateVote ? <Note ok>Voting on {options.length} dates</Note> : <DateTimeField label="Date and time" value={start} onChange={setStart} />}
        <button className="pick" style={{ minHeight: 44, fontSize: 14, fontWeight: 700 }} onClick={() => setStep('dates')}><span className="grow">{dateVote ? 'Change dates' : 'Guests vote on the date'}</span><Chevron /></button>
        <div className="stack">
          <div className="row between"><span className="label">Food options</span><Chip>{total} of {LIMITS.ballotMax}</Chip></div>
          <div className="grid3 stagger">
            {cats.map((c) => <button key={c.key} className="tile" aria-pressed={picked.includes(c.key)} onClick={() => toggle(c.key)}><Icon name={c.icon} /><b>{c.name}</b>{picked.includes(c.key) && <span className="tick pop"><Check size={14} /></span>}</button>)}
            {own.map((o) => <button key={o.name} className="tile" aria-pressed={!o.off} onClick={() => setOwn(own.map((x) => (x.name === o.name ? { ...x, off: x.off ? total >= LIMITS.ballotMax : true } : x)))}><Icon name={o.icon} /><span className="stack" style={{ gap: 0 }}><b>{o.name}</b><span className="small">Yours</span></span>{!o.off && <span className="tick pop"><Check size={14} /></span>}</button>)}
          </div>
          {ownAllowed ? <button className="dash" onClick={() => setStep('own')}><Plus />Add your own</button> : <button className="dash" onClick={openPro}><Plus />Add your own <Chip kind="pro">Pro</Chip></button>}
          <p className="small">{total > 1 ? `Each guest picks up to ${halfRoundedUp(total)}.` : 'One option, so no vote.'}</p>
        </div>
        <div className="stack"><span className="label">Getting there</span><Seg value={mode} onChange={setMode} options={travelOptions(me.features.travel, config?.plans.pro.travel, mode)} />
          <GuestTravelSwitch on={guestTravel} onChange={setGuestTravel} allowed={!!me.features.guestTravel} offered={!!config?.plans.pro.guestTravel} mode={mode} /></div>
        <Actions><Btn disabled={!ready} onClick={() => setStep('people')}>Next</Btn></Actions>
      </main>
    </>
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

/** The desktop's second column: the crew map and the plan at a glance. */
export function HostPane({ m }: { m: M }) {
  const chosen = m.places.find((p: M) => p.id === m.chosenPlace);
  const facts: Array<[string, ReactNode]> = [
    ['When', when(m.startsAt, m.timeZone)],
    ['Food', m.winner ? catName(m, m.winner) : m.status === 'draft' ? `${m.ballot.length} options` : 'Being voted'],
    ['Place', chosen ? chosen.name : m.status === 'place_vote' ? 'Being voted' : 'After the vote'],
    ['Coming', `${m.counts.going} going · ${m.counts.maybe} maybe`],
  ];
  return (
    <>
      {m.status !== 'draft' && <MeetupMap source={`/meetups/${m.id}/map`} version={`${m.status}:${m.people.filter((p: M) => p.hasLocation).length}:${m.chosenPlace ?? ''}`} height={360} />}
      <div className="card glance-card"><div className="display h2" style={{ padding: '6px 2px' }}>At a glance</div><Facts rows={facts} /></div>
    </>
  );
}

/** A toast that should survive the screen changing (the page is keyed by status, so it remounts). */
let carryToast: string | null = null;

export function HostMeetup({ me, id, sub, pid, m, setM }: { me: Me; id: string; sub?: string; pid?: string; m: M; setM: (m: M) => void }) {
  const [run, busy, error, clear] = useAction();
  const [toast, setToast] = useState<string | null>(() => { const t = carryToast; carryToast = null; return t; });
  const [step, setStep] = useState<string>('');
  const [keys, setKeys] = useState<string[]>(m.myCategories);
  const [theme, setTheme] = useState<'pink' | 'gold'>(me.features.guestTheme && me.theme === 'gold' ? 'gold' : 'pink');
  const [ids, setIds] = useState<string[]>([]);
  const [pick, setPick] = useState<string>('');
  const [choice, setChoice] = useState<{ kind: string; options: string[] } | null>(null);
  const call = (path: string, body?: unknown, method: 'POST' | 'PATCH' = 'POST') => run(async () => setM((await api(method, `/meetups/${id}${path}`, body)).meetup));
  const base = `/m/${id}`;
  const tz = m.timeZone;
  const sched = when(m.startsAt, tz);
  const hosting = sched;
  const editLink = <Link to={`${base}/edit`} className="sq" aria-label="Edit meetup"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z M13.5 6.5l4 4" /></svg></Link>;
  const linkCard = (
    <div className="card row" style={{ padding: '10px 12px' }}>
      <div className="grow stack" style={{ gap: 0 }}><strong style={{ fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.link.replace(/^https?:\/\//, '')}</strong><span className="small">Guests join here</span></div>
      <button className="btn sm" style={{ background: 'var(--sel)', color: 'var(--sel-text)' }} onClick={async () => setToast((await copyText(m.link)) ? 'Link copied' : m.link)}>Copy link</button>
    </div>
  );
  const share = async () => {
    if (navigator.share) await navigator.share({ title: m.name, text: `${me.display_name} invited you to ${m.name}`, url: m.link }).catch(() => {});
    else setToast((await copyText(m.link)) ? 'Link copied' : m.link);
  };

  // ----- sub-pages -----
  if (sub === 'edit') return <EditMeetup m={m} base={base} call={call} busy={busy} error={error} pro={me.features.guestTheme} features={me.features} />;
  if (sub === 'delete') return <DeleteMeetup m={m} base={base} run={run} busy={busy} error={error} id={id} />;
  if (sub === 'changes') return <Changes m={m} id={id} base={base} call={call} busy={busy} />;
  if (sub === 'person') {
    const p = m.people.find((x: M) => x.id === pid);
    if (!p) return <><Header title="Guest" back={base} /><main className="screen"><Note>That person is not on the list.</Note></main></>;
    return (
      <>
        <Header title={p.name} sub={`Guest · ${m.name}`} back={base} />
        <main className="screen">
          <Facts rows={[['Reply', p.rsvp === 'none' ? 'No reply' : p.rsvp === 'no' ? "Can't go" : p.rsvp[0].toUpperCase() + p.rsvp.slice(1)], ['Food', p.voted ? 'Voted' : 'Not voted yet'], ['Start', p.hasLocation ? 'Shared' : 'Not shared'], ['Code', p.claimed ? 'Set' : 'Not joined yet']]} />
          <Oops>{error}</Oops>
          {!p.voted && !p.skipped && m.status === 'voting' && <Btn kind="second" busy={busy} onClick={() => call(`/people/${p.id}/skip`)}>Skip {p.name} for this vote</Btn>}
          {p.claimed && <Btn kind="second" busy={busy} onClick={async () => (await call(`/people/${p.id}/reset-code`)) && setToast('Code reset')}>Reset their code</Btn>}
          <p className="small">Only if {p.name} asks. They get a new code next time.</p>
          <Actions><Btn kind="second" onClick={() => run(async () => { setM((await api('DELETE', `/meetups/${id}/people/${p.id}`)).meetup); navigate(base, true); })}>Remove {p.name}</Btn></Actions>
          <Toast text={toast} onDone={() => setToast(null)} />
        </main>
      </>
    );
  }

  // ----- draft: your vote first, then send the link -----
  if (m.status === 'draft') {
    if (step !== 'share' && m.maxVotes > 0 && (m.myCategories.length === 0 || step === 'vote')) {
      const flip = (k: string) => setKeys((cur) => (cur.includes(k) ? cur.filter((x) => x !== k) : cur.length < m.maxVotes ? [...cur, k] : cur));
      return (
        <>
          <Header title={m.name} sub="You vote first" back="/" steps={hostStep(m)} right={editLink} />
          <main className="screen" style={{ gap: 10 }}>
            <div className="row between" style={{ alignItems: 'flex-end' }}><div className="stack" style={{ gap: 2 }}><h2 className="display h1">Your vote</h2><p className="small" style={{ fontSize: 14 }}>Pick up to {m.maxVotes}.</p></div><Chip>{keys.length} of {m.maxVotes}</Chip></div>
            <div className="stack">{m.ballot.map((b: M, i: number) => <Pick key={b.key} delay={60 + i * 45} on={keys.includes(b.key)} onClick={() => flip(b.key)} lead={<Icon name={b.icon} size={30} />} title={b.name} meta={b.own ? 'Yours' : undefined} />)}</div>
            <Oops>{error}</Oops>
            <Actions><Btn busy={busy} disabled={keys.length === 0} onClick={async () => (await call('/vote', { keys })) && setStep('share')}>Vote</Btn></Actions>
          </main>
        </>
      );
    }
    const pro = me.features.guestTheme;
    return (
      <>
        <Header title={m.name} sub="Ready to share" onBack={m.maxVotes > 0 ? () => setStep('vote') : undefined} back={m.maxVotes > 0 ? undefined : '/'} steps={hostStep(m)} right={editLink} />
        <main className="screen">
          <div className="stack" style={{ gap: 4 }}>
            <h2 className="display h1">Share the link</h2>
            <p className="small" style={{ fontSize: 14 }}>Guests reply, vote and add their start.</p>
          </div>
          <div className="card invite">
            <div className="row" style={{ gap: 12, alignItems: 'center' }}>
              <Pig avatar={me.avatar} size={48} motion="none" />
              <div className="grow stack" style={{ gap: 0, minWidth: 0 }}>
                <span className="small">{me.display_name} invited you to</span>
                <strong className="clip" style={{ fontSize: 18 }}>{m.name}</strong>
                <span className="small">{m.startsAt ? when(m.startsAt, m.timeZone) : 'Date to vote on'}</span>
              </div>
            </div>
            <div className="linkrow">
              <span className="clip">{m.link.replace(/^https?:\/\//, '')}</span>
              <button type="button" className="btn sm second" onClick={async () => { const copied = await copyText(m.link); carryToast = copied ? 'Link copied' : m.link; if (!(await call('/share', { guestTheme: pro ? theme : 'pink' }))) carryToast = null; }}>Copy</button>
            </div>
          </div>
          {pro && (
            <div className="stack" style={{ gap: 8 }} role="radiogroup" aria-label="Guest theme">
              <span className="label">Guest theme</span>
              <div className="grid2">
                {(['pink', 'gold'] as const).map((t) => (
                  <button key={t} type="button" role="radio" aria-checked={theme === t} className="themecard" data-theme={t} onClick={() => setTheme(t)}>
                    <span className="mini" aria-hidden="true"><span className="l1" /><span className="l2" /><span className="pill">Reply</span></span>
                    <span className="row between" style={{ width: '100%' }}><b>{t === 'pink' ? 'Pink' : 'Gold'}</b><span className="radio">{theme === t && <Check size={14} />}</span></span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <Oops>{error}</Oops>
          <Actions><Btn busy={busy} onClick={async () => (await call('/share', { guestTheme: pro ? theme : 'pink' })) && share()}>Share</Btn></Actions>
        </main>
      </>
    );
  }

  const people = (
    <div className="card stagger" style={{ padding: '2px 12px' }}>
      {m.people.map((p: M) => {
        const way = m.guestTravel && p.rsvp !== 'no' ? ` · ${travelLabel(p.travel)}${p.travelPicked || p.isHost ? '' : ' (default)'}` : '';
        const text = (p.isHost ? 'Going · voted' : p.rsvp === 'none' ? (p.claimed ? 'No reply' : 'Not joined') : `${p.rsvp === 'no' ? "Can't go" : p.rsvp[0].toUpperCase() + p.rsvp.slice(1)}${p.rsvp === 'no' ? '' : p.voted ? ' · voted' : p.skipped ? ' · skipped' : ' · not voted'}`) + way;
        return <Person key={p.id} name={p.isHost ? 'You' : p.name} pig={p.isHost ? me.avatar : undefined} to={p.isHost ? undefined : `${base}/p/${p.id}`} right={<Chip kind={p.voted || p.isHost ? undefined : 'plain'}>{text}</Chip>} />;
      })}
    </div>
  );
  const foodTally = <Tally rows={m.categoryTally.map((t: M) => ({ label: catName(m, t.key), votes: t.votes }))} total={Math.max(1, ...m.categoryTally.map((t: M) => t.votes))} />;

  // ----- date vote -----
  if (m.status === 'date_vote') {
    if (step === 'date') {
      const top = [...m.dates].sort((a: M, b: M) => b.votes - a.votes)[0];
      const sel = pick || top.id;
      return (
        <>
          <Header title={m.name} sub="Date vote" onBack={() => setStep('')} steps={hostStep(m)} />
          <main className="screen">
            <div className="row between" style={{ alignItems: 'flex-end' }}><div className="stack" style={{ gap: 2 }}><h2 className="display h1">Set the date</h2></div><Chip>{m.dateAnswered} of {m.people.length}</Chip></div>
            <div className="stack" role="radiogroup" aria-label="Date">{m.dates.map((d: M) => <Pick key={d.id} radio on={sel === d.id} onClick={() => setPick(d.id)} title={when(d.startsAt, tz)} meta={d.names.join(', ')} right={<span className="row">{d.id === top.id && <Chip>Most votes</Chip>}<span className="display h1">{d.votes}</span></span>} />)}</div>
            <p className="small">Whoever picked it is marked as going.</p>
            <Oops>{error}</Oops>
            <Actions><Btn busy={busy} onClick={async () => (await call('/date', { id: sel })) && setStep('')}>Set {when(m.dates.find((d: M) => d.id === sel).startsAt, tz)}</Btn></Actions>
          </main>
        </>
      );
    }
    return (
      <>
        <Header title={m.name} sub="Voting" back="/" steps={hostStep(m)} right={editLink} />
        <main className="screen" style={{ gap: 10 }}>
          {linkCard}
          <div className="card stack" style={{ gap: 10 }}><div className="row between"><strong style={{ fontSize: 14 }}>Dates</strong><Chip>{m.dateAnswered} of {m.people.length} answered</Chip></div><Tally rows={m.dates.map((d: M) => ({ label: when(d.startsAt, tz).split(',')[0]!, votes: d.votes }))} total={m.people.length} /></div>
          <div className="card stack" style={{ gap: 10 }}><div className="row between"><strong style={{ fontSize: 14 }}>Food votes · up to {m.maxVotes} each</strong></div>{foodTally}</div>
          {people}
          <Actions><Btn onClick={() => setStep('date')}>Set the date</Btn></Actions>
          <Toast text={toast} onDone={() => setToast(null)} />
        </main>
      </>
    );
  }

  // ----- category vote: wait or skip, then find the middle -----
  if (m.status === 'voting') {
    const waiting = m.people.filter((p: M) => m.waiting.includes(p.id));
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
    if (choice) {
      return (
        <>
          <Header title={m.name} sub={hosting} onBack={() => { clear(); setChoice(null); }} steps={hostStep(m)} />
          <main className="screen">
            <h2 className="display h1">{choice.kind === 'tie' ? "It's a tie" : 'No places nearby'}</h2>
            <p className="small" style={{ fontSize: 14 }}>{choice.kind === 'tie' ? 'You decide.' : 'Pick another option.'}</p>
            <div className="stack">{choice.options.map((k) => <Pick key={k} radio on={pick === k} onClick={() => setPick(k)} lead={<Icon name={m.ballot.find((b: M) => b.key === k)?.icon ?? 'star'} size={30} />} title={catName(m, k)} meta={`${m.categoryTally.find((t: M) => t.key === k)?.votes ?? 0} votes`} />)}</div>
            <Oops>{error}</Oops>
            <Actions><Btn busy={busy} disabled={!choice.options.includes(pick)} onClick={() => findMiddle({ key: pick, override: choice.kind === 'no_places' })}>Go with {choice.options.includes(pick) ? catName(m, pick) : '…'}</Btn></Actions>
          </main>
        </>
      );
    }
    return (
      <>
        <Header title={m.name} sub={hosting} back="/" steps={hostStep(m)} right={editLink} />
        <main className="screen" style={{ gap: 10 }}>
          {linkCard}
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}><Chip kind="sel">{m.counts.going} going</Chip><Chip kind="plain">{m.counts.maybe} maybe</Chip><Chip kind="plain">{m.counts.noReply} no reply</Chip></div>
          <div className="card stack" style={{ gap: 10 }}><div className="row between"><strong style={{ fontSize: 14 }}>Food votes</strong></div>{foodTally}</div>
          <div className="only-phone"><MeetupMap source={`/meetups/${m.id}/map`} version={`${m.status}:${m.people.filter((p: M) => p.hasLocation).length}`} height={220} compact /></div>
          {people}
          <StartCard isSet={m.hasLocation} label={m.startLabel} hint="Add it to find places" search={async (q) => (await api('POST', `/meetups/${id}/start-search`, { q }))} save={async (at) => setM((await api('POST', `/meetups/${id}/location`, at)).meetup)} />
          {m.guestTravel && (
            <div className="stack" style={{ gap: 8 }}>
              <span className="label">How are you getting there?</span>
              <Seg value={m.myTravel} onChange={(v) => call('/travel', { mode: v })} options={TRAVEL.filter(([v]) => v === 'walk' || me.features.travel.includes(v)).map(([value, label]) => ({ value, label }))} />
            </div>
          )}
          {m.hasLocation && <Switch on={m.showOnMap} onChange={(show) => call('/map-visibility', { show })} title="Show me on the crew map" meta={m.showOnMap ? 'Others see your pin and name' : 'Others see a rough area'} />}
          <Oops>{error}</Oops>
          <Actions>
            {waiting.length > 0 ? (
              <>
                <p className="center pulse" style={{ fontWeight: 800, fontSize: 15 }}>Waiting for {waiting.map((p: M) => p.name).join(', ')} to vote</p>
                <Btn kind="second" busy={busy} onClick={() => run(async () => { let cur = m; for (const p of waiting) cur = (await api('POST', `/meetups/${id}/people/${p.id}/skip`)).meetup; setM(cur); })}>Skip {waiting.length === 1 ? waiting[0].name : 'them'} and continue</Btn>
              </>
            ) : (
              <Btn busy={busy} disabled={!m.hasLocation} onClick={() => findMiddle()}>Find places</Btn>
            )}
          </Actions>
          <Toast text={toast} onDone={() => setToast(null)} />
        </main>
      </>
    );
  }

  // ----- places: shortlist, then your own pick -----
  if (m.status === 'places') {
    const sel = ids;
    const flip = (pid2: string) => setIds((cur) => (cur.includes(pid2) ? cur.filter((x) => x !== pid2) : cur.length < m.maxShortlist ? [...cur, pid2] : cur));
    const longest = Math.max(0, ...m.people.map((p: M) => p.minutes ?? 0));
    if (step === 'own' && sel.length > 1) {
      return (
        <>
          <Header title={m.name} sub={`${catName(m, m.winner)} · you vote first`} onBack={() => setStep('')} steps={hostStep(m)} />
          <main className="screen">
            <h2 className="display h1">Your pick</h2>
            <div className="stack" role="radiogroup" aria-label="Place">{m.places.filter((p: M) => sel.includes(p.id)).map((p: M) => <Pick key={p.id} radio on={pick === p.id} onClick={() => setPick(p.id)} title={p.name} meta={`${p.rating ? `★ ${p.rating} · ` : ''}up to ${p.longest} min`} />)}</div>
            <Oops>{error}</Oops>
            <Actions><Btn busy={busy} disabled={!sel.includes(pick)} onClick={async () => (await call('/shortlist', { ids: sel, hostPick: pick })) && share()}>Vote and share</Btn></Actions>
          </main>
        </>
      );
    }
    return (
      <>
        <Header title={m.name} sub={catName(m, m.winner)} onBack={() => call('/back')} steps={hostStep(m)} right={editLink} />
        <main className="screen" style={{ gap: 10 }}>
          <div className="row between" style={{ alignItems: 'flex-end' }}><div className="stack" style={{ gap: 2 }}><h2 className="display h1">Pick places</h2><p className="small">{sel.length === 1 ? 'One place: no vote needed.' : `1 to lock it in, up to ${m.maxShortlist} for a vote.`}</p></div><Chip>{sel.length} of {m.maxShortlist}</Chip></div>
          <Facts rows={[['Longest trip', `${longest} min`]]} />
          <div className="only-phone"><MeetupMap source={`/meetups/${m.id}/map`} version={`places:${m.places.length}`} height={200} compact /></div>
          <div className="stack" style={{ gap: 6 }}>{m.places.map((p: M, i: number) => <Pick key={p.id} delay={60 + i * 45} on={sel.includes(p.id)} onClick={() => flip(p.id)} lead={<span className="display h2" style={{ width: 22, color: 'var(--muted)' }}>{i + 1}</span>} title={p.name} meta={`${p.rating ? `★ ${p.rating} · ` : ''}up to ${p.longest} min${m.guestTravel && p.longestMode ? ` (${travelLabel(p.longestMode).toLowerCase()})` : ''}${m.guestTravel && p.myMinutes != null ? ` · you ${p.myMinutes} min` : ''}${p.openNow === false ? ' · closed now' : ''}`} />)}</div>
          <Credits places={m.places} />
          <Sponsored placement="shortlist" category={m.winner} show={me.features.ads} />
          <Oops>{error}</Oops>
          <Actions><Btn busy={busy} disabled={sel.length === 0} onClick={() => (sel.length === 1 ? call('/shortlist', { ids: sel }) : setStep('own'))}>{sel.length === 1 ? `Lock in ${m.places.find((p: M) => p.id === sel[0]).name}` : 'Start the vote'}</Btn></Actions>
        </main>
      </>
    );
  }

  // ----- final vote -----
  if (m.status === 'place_vote') {
    const short = m.places.filter((p: M) => p.shortlisted).sort((a: M, b: M) => b.votes - a.votes);
    const voted = m.people.filter((p: M) => p.votedPlace).length;
    const tie = m.placeLeaders.length > 1;
    const sel = short.some((p: M) => p.id === pick) ? pick : tie ? '' : short[0].id;
    return (
      <>
        <Header title={m.name} sub="Final vote" back="/" steps={hostStep(m)} right={editLink} />
        <main className="screen">
          <div className="row between" style={{ alignItems: 'flex-end' }}><div className="stack" style={{ gap: 2 }}><h2 className="display h1">Final vote</h2></div><Chip>{voted} of {m.people.filter((p: M) => p.rsvp !== 'no').length} voted</Chip></div>
          {linkCard}
          <div className="stack" role="radiogroup" aria-label="Place to lock in">{short.map((p: M) => <Pick key={p.id} radio on={sel === p.id} onClick={() => setPick(p.id)} title={p.name} meta={`${p.votes} ${p.votes === 1 ? 'vote' : 'votes'} · up to ${p.longest} min`} />)}</div>
          <Credits places={short} />
          {tie && <Note>It's a tie. You pick.</Note>}
          <Oops>{error}</Oops>
          <Actions><Btn busy={busy} disabled={!sel} onClick={() => call('/lock', { id: sel })}>Lock in {sel ? short.find((p: M) => p.id === sel).name : 'a place'}</Btn></Actions>
          <Toast text={toast} onDone={() => setToast(null)} />
        </main>
      </>
    );
  }

  // ----- confirmed -----
  const place = m.places.find((p: M) => p.id === m.chosenPlace);
  const food = m.winner ? m.ballot.find((b: M) => b.key === m.winner) : null;
  const plan = { name: m.name, when: sched, place: place ? { name: place.name, address: place.address, lat: place.lat, lng: place.lng } : null, food: m.winner ? { name: catName(m, m.winner), icon: food?.icon } : null, going: m.counts.going, link: m.link, gold: m.guestTheme === 'gold' };
  const shareThePlan = async () => {
    const r = await sharePlan(plan);
    if (r === 'unsupported') setToast((await copyText(planText(plan))) ? 'Plan copied' : 'Could not share');
  };
  return (
    <>
      <Header title={m.name} sub={m.status === 'ended' ? 'Ended' : 'Confirmed'} back="/" steps={hostStep(m)} right={editLink} />
      <main className="screen">
        <div className="row" style={{ gap: 14 }}><Mascot size={64} bob /><h2 className="display h1">It's on</h2></div>
        <Facts rows={[['When', sched], ['Food', m.winner ? catName(m, m.winner) : '—'], ['Place', place ? `${place.name}${place.address ? ` · ${place.address}` : ''}` : '—'], ['Coming', `${m.counts.going} going`]]} />
        <div className="only-phone"><MeetupMap source={`/meetups/${m.id}/map`} version={`confirmed:${m.chosenPlace}`} height={220} compact /></div>
        {m.unseenChanges > 0 && <Link to={`${base}/changes`} className="note ok pop" style={{ textDecoration: 'none', alignItems: 'center' }}><span className="grow">{m.unseenChanges} guest {m.unseenChanges === 1 ? 'change' : 'changes'} since you confirmed</span><Chevron /></Link>}
        {people}
        <Actions><Btn onClick={shareThePlan}>Share the plan</Btn><Btn kind="second" to={`${base}/edit`}>Edit</Btn></Actions>
        <Toast text={toast} onDone={() => setToast(null)} />
      </main>
    </>
  );
}

function EditMeetup({ m, base, call, busy, error, pro, features }: { m: M; base: string; call: (path: string, body?: unknown, method?: 'POST' | 'PATCH') => Promise<boolean>; busy: boolean; error: string | null; pro: boolean; features: { travel: string[]; guestTravel?: boolean } }) {
  const [name, setName] = useState<string>(m.name);
  const [start, setStart] = useState(m.startsAt ? toLocalInput(new Date(m.startsAt)) : '');
  const [clear, setClear] = useState(false);
  const [theme, setTheme] = useState<'pink' | 'gold'>(m.guestTheme);
  const [mode, setMode] = useState<TravelMode>(m.travelMode);
  const [guestTravel, setGuestTravel] = useState<boolean>(m.guestTravel);
  const config = useConfig();
  const modeOpen = ['draft', 'date_vote', 'voting', 'places'].includes(m.status);
  const iso = fromLocalInput(start);
  const dateChanged = !!iso && !!m.startsAt && new Date(iso).getTime() !== new Date(m.startsAt).getTime();
  const save = async () => (await call('', { ...(name.trim() !== m.name ? { name } : {}), ...(dateChanged ? { startsAt: iso, clearReplies: clear } : {}), ...(theme !== m.guestTheme ? { guestTheme: theme } : {}), ...(mode !== m.travelMode ? { travelMode: mode } : {}), ...(guestTravel !== m.guestTravel ? { guestTravel } : {}) }, 'PATCH')) && navigate(base);
  return (
    <>
      <Header title="Edit meetup" sub={m.name} back={base} />
      <main className="screen" style={{ gap: 14 }}>
        <Field label="Meetup name" value={name} max={LIMITS.meetupName} onChange={setName} />
        {m.startsAt && <DateTimeField label="Date and time" value={start} onChange={setStart} />}
        {dateChanged && (
          <>
            <Switch on={clear} onChange={setClear} title="Ask everyone to reply again"  />
            {clear ? <Note>Everyone's reply will be cleared.</Note> : <Note ok>Replies are kept: {m.counts.going} going.</Note>}
          </>
        )}
        {modeOpen && (
          <div className="stack">
            <span className="label">Getting there</span>
            <Seg value={mode} onChange={setMode} options={travelOptions(features.travel, config?.plans.pro.travel, m.travelMode)} />
            <GuestTravelSwitch on={guestTravel} onChange={setGuestTravel} allowed={!!features.guestTravel || m.guestTravel} offered={!!config?.plans.pro.guestTravel} mode={mode} />
            {(mode !== m.travelMode || guestTravel !== m.guestTravel) && m.status === 'places' && <Note>The places found are cleared. Find places again after saving.</Note>}
          </div>
        )}
        {pro && <div className="stack"><span className="label">Guest theme</span><Seg value={theme} onChange={setTheme} options={[{ value: 'pink', label: 'Pink' }, { value: 'gold', label: 'Gold' }]} /></div>}
        <Oops>{error}</Oops>
        <Actions><Btn busy={busy} disabled={!name.trim()} onClick={save}>Save</Btn><Btn kind="second" to={base}>Cancel</Btn></Actions>
      </main>
    </>
  );
}

function DeleteMeetup({ m, base, run, busy, error, id }: { m: M; base: string; run: (fn: () => Promise<unknown>) => Promise<boolean>; busy: boolean; error: string | null; id: string }) {
  return (
    <>
      <Header title="Delete meetup" sub={m.name} back={base} />
      <main className="screen" style={{ gap: 14 }}>
        <Note>This deletes the meetup for everyone, including all replies and starting places. Guests can no longer open their link. It can't be undone.</Note>
        <Oops>{error}</Oops>
        <Actions><Btn kind="second" className="danger" busy={busy} onClick={async () => (await run(async () => { await api('DELETE', `/meetups/${id}`); })) && navigate('/', true)}>Delete for everyone</Btn><Btn to={base}>Keep it</Btn></Actions>
      </main>
    </>
  );
}

function Changes({ m, id, base, call, busy }: { m: M; id: string; base: string; call: (path: string, body?: unknown) => Promise<boolean>; busy: boolean }) {
  const [rows, setRows] = useState<M[] | null>(null);
  useEffect(() => { api('GET', `/meetups/${id}/changes`).then((r) => setRows(r.changes)).catch(() => setRows([])); }, [id]);
  const ago = (iso: string) => { const min = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60000)); return min < 60 ? `${min} min ago` : `${Math.round(min / 60)} hr ago`; };
  return (
    <>
      <Header title="Guest changes" sub={m.name} back={base} />
      <main className="screen">
        {!rows ? <Loading /> : rows.length === 0 ? <Note>No changes yet.</Note> : <div className="card" style={{ padding: '2px 12px' }}>{rows.map((r) => <div key={r.id} className="person"><span className="avatar">{(r.name ?? '?')[0]}</span><span className="grow stack" style={{ gap: 0 }}><strong>{r.name}</strong><span className="small">{r.detail}</span></span><span className="small" style={{ fontSize: 12 }}>{ago(r.at)}</span></div>)}</div>}
        <Actions><Btn busy={busy} onClick={async () => (await call('/changes/seen')) && navigate(base)}>Mark as seen</Btn><Btn kind="second" to={`${base}/edit`}>Edit</Btn></Actions>
      </main>
    </>
  );
}

export { Check };
