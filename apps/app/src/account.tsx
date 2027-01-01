import { useEffect, useState } from 'react';
import { AVATARS, AVATAR_NAMES, LIMITS, PRO_AVATARS, type Plans, TRAVEL_LABEL, formatPrice } from '@zorion/core';
import { type Me, type ModeChoice, api, navigate, openPro, useAction, useConfig, useInstall, useSession } from './lib';
import { useScene } from './stage';
import { nikoAsked, nikoHere } from './superior-niko';
import { Actions, Brand, Btn, Check, Chevron, Codes, Deck, Field, Header, Mascot, Note, Oops, Pig, Pills, Row, Switch, Title, Toast } from './ui';
import { TelegramLink } from './updates';

/** The sign-in key as a QR code. Drawn on this device, so the key is never sent to an image service. */
function QrCode({ text }: { text: string }) {
  const [cells, setCells] = useState<{ n: number; d: string } | null>(null);
  useEffect(() => {
    let live = true;
    import('qrcode-generator').then(({ default: qrcode }) => {
      const qr = qrcode(0, 'M');
      qr.addData(text);
      qr.make();
      const n = qr.getModuleCount();
      let d = '';
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
      if (live) setCells({ n, d });
    });
    return () => { live = false; };
  }, [text]);
  if (!cells) return <div style={{ width: 196, height: 196, margin: '0 auto' }} />;
  return (
    <svg viewBox={`-4 -4 ${cells.n + 8} ${cells.n + 8}`} width={196} height={196} role="img" aria-label="QR code for your authenticator app" shapeRendering="crispEdges" style={{ margin: '0 auto', borderRadius: 16, background: '#fff', flex: 'none' }}>
      <path d={cells.d} fill="#0b0b0d" />
    </svg>
  );
}

export function Account({ me, modeChoice, setMode }: { me: Me; modeChoice: ModeChoice; setMode: (m: ModeChoice) => void }) {
  const { refresh } = useSession();
  const [run, busy, error, clear] = useAction();
  const [view, setView] = useState<'main' | 'more' | 'password' | 'two_step' | 'niko' | 'delete'>(nikoHere() ? 'niko' : 'main');
  const [name, setName] = useState(me.display_name);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const [confirm, setConfirm] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [tgLink, setTgLink] = useState<string | null>(null);
  const install = useInstall();
  const [niko, setNiko] = useState<boolean | null>(null);
  const [nikoCode, setNikoCode] = useState<string | null>(null);
  // Read again on the way back from its page: the code may have been used meanwhile.
  useEffect(() => { if (view !== 'niko') setNikoCode(null); if (view === 'more' || view === 'niko') { api('GET', '/account/niko').then((r) => setNiko(!!r.linked), () => setNiko(null)); } }, [view]);
  const [editingName, setEditingName] = useState(false);
  // While a Telegram link is open, check again when the host comes back from Telegram.
  useEffect(() => {
    if (!tgLink) return;
    const back = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', back);
    const t = setInterval(back, 5000);
    return () => { document.removeEventListener('visibilitychange', back); clearInterval(t); };
  }, [tgLink, refresh]);
  useEffect(() => { if (me.telegram) setTgLink(null); }, [me.telegram]);
  useScene(view === 'two_step' && !recovery ? { view: 'vote', people: 6, lit: code.length } : { view: 'hero' });
  const pro = me.plan === 'pro';
  const gold = me.features.goldTheme;
  const go = (v: typeof view) => { clear(); setCode(''); setView(v); };
  const more = () => go('more');
  const told = <Toast text={toast} onDone={() => setToast(null)} />;
  const patch = (body: unknown) => run(async () => { await api('PATCH', '/account', body); await refresh(); });

  if (view === 'password') {
    const save = async () => { if (next.length >= 10 && !busy && (await run(async () => { await api('POST', '/account/password', { current, next }); await refresh(); }))) { setToast('Password saved'); setCurrent(''); setNext(''); more(); } };
    return (
      <>
        <Header onBack={more} />
        <Deck name="password">
          <Title sub="Other devices are signed out.">{me.has_password ? 'Change password' : 'Add a password'}</Title>
          <form className="stack" style={{ gap: 18 }} onSubmit={(e) => { e.preventDefault(); save(); }}>
            {me.has_password && <Field label="Current password" type="password" autoComplete="current-password" value={current} onChange={setCurrent} />}
            <Field label="New password, at least 10 characters" type="password" autoComplete="new-password" value={next} onChange={setNext} />
            <Oops>{error}</Oops>
            <Actions><Btn type="submit" busy={busy} disabled={next.length < 10}>Save</Btn></Actions>
          </form>
        </Deck>
      </>
    );
  }
  if (view === 'two_step') {
    if (recovery) {
      return (
        <>
          <Brand />
          <Deck name="recovery">
            <Title sub="Two-step is on. Keep these safe: each signs you in once if you lose your authenticator. They're shown only now.">Recovery codes</Title>
            <div className="secret" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px 16px' }}>{recovery.map((r) => <span key={r}>{r}</span>)}</div>
            <Actions><Btn onClick={() => { setRecovery(null); setSetup(null); more(); }}>Saved them</Btn></Actions>
          </Deck>
        </>
      );
    }
    const off = async (c: string) => { if (await run(async () => { await api('POST', '/account/two-step/disable', { code: c }); await refresh(); })) more(); else setCode(''); };
    const on = async (c: string) => { if (!(await run(async () => { const r = await api('POST', '/account/two-step/enable', { code: c }); await refresh(); setRecovery(r.recovery); }))) setCode(''); };
    const codes = (send: (c: string) => void) => <Codes length={6} value={code} onChange={(c) => { clear(); setCode(c); }} onFull={send} wrong={!!error} locked={busy} label="Authenticator code" />;
    if (me.totp_enabled) {
      return (
        <>
          <Header onBack={more} />
          <Deck name="two_step_off">
            <Title sub="Enter an authenticator code to turn it off.">Two-step is on</Title>
            {codes(off)}
            <Oops>{error}</Oops>
            <Actions><Btn kind="second" busy={busy} disabled={code.length !== 6} onClick={() => off(code)}>Turn off</Btn></Actions>
          </Deck>
        </>
      );
    }
    return (
      <>
        <Header onBack={more} />
        {!setup ? (
          <Deck name="two_step">
            <Title sub="Signing in will ask for your authenticator as well as your email code or password.">Two-step sign-in</Title>
            <Oops>{error}</Oops>
            <Actions><Btn busy={busy} onClick={() => run(async () => setSetup(await api('POST', '/account/two-step/setup')))}>Set up</Btn></Actions>
          </Deck>
        ) : (
          <Deck name="two_step_setup">
            <Title sub="Scan this with your authenticator app, then enter the code it shows.">Add Zorion to your app</Title>
            <QrCode text={setup.uri} />
            <Row title="On this device?" meta={<span className="secret" style={{ fontSize: 14 }}>{setup.secret}</span>}><a className="pill" href={setup.uri}>Open app</a></Row>
            {codes(on)}
            <Oops>{error}</Oops>
            <Actions><Btn busy={busy} disabled={code.length !== 6} onClick={() => on(code)}>Turn on</Btn></Actions>
          </Deck>
        )}
      </>
    );
  }
  if (view === 'niko') {
    return (
      <>
        <Header onBack={more} />
        <Deck name="niko">
          <Title sub={niko ? 'Linked' : 'Not linked'}>Superior Niko</Title>
          <p style={{ lineHeight: 1.5 }}>Superior Niko can see what you see here: your meetups, who is coming, the votes, and the trip times you see. Its AI reads votes and trip times only if you say yes there. It can't change anything, and never sees where a guest starts, emails or your meetup links.</p>
          {nikoCode && (
            <div role="status" className="stack">
              <strong className="t wide" aria-label={[...nikoCode].join(' ')} style={{ letterSpacing: '0.06em' }}>{nikoCode.slice(0, 4)}-{nikoCode.slice(4)}</strong>
              <p className="m">Type this code into Superior Niko, on Zorion's page. It works once, for ten minutes. Only type it into your own Superior Niko.</p>
            </div>
          )}
          <Oops>{error}</Oops>
          <Actions>
            <Btn kind={niko || nikoCode ? 'second' : undefined} busy={busy} onClick={() => run(async () => setNikoCode((await api('POST', '/account/niko', {})).code))}>{nikoCode ? 'Make another code' : 'Make a code'}</Btn>
            {niko && <Btn kind="second" busy={busy} onClick={async () => (await run(async () => { await api('POST', '/account/niko/end', {}); })) && (setToast('Superior Niko is unlinked'), more())}>End the link</Btn>}
          </Actions>
        </Deck>
      </>
    );
  }
  if (view === 'delete') {
    return (
      <>
        <Header onBack={more} />
        <Deck name="delete">
          <Title sub="This deletes your account and all your meetups. It can't be undone.">Delete account?</Title>
          <Field label="Type your email to confirm" type="email" value={confirm} onChange={setConfirm} />
          <Oops>{error}</Oops>
          <Actions><Btn onClick={more}>Keep it</Btn><Btn kind="second" className="danger" busy={busy} disabled={confirm.trim().toLowerCase() !== me.email} onClick={async () => (await run(async () => { await api('POST', '/account/delete', { email: confirm }); await refresh(); })) && navigate('/', true)}>Delete everything</Btn></Actions>
        </Deck>
      </>
    );
  }
  if (view === 'more') {
    return (
      <>
        <Header onBack={() => go('main')} />
        <Deck name="more" side={<>
          <section className="group"><h2 className="l">Sign-in</h2>
            <div>
              <Row title="Password" onClick={() => go('password')}><span className="m">{me.has_password ? 'Change' : 'Add'}</span><Chevron /></Row>
              <Row title="Two-step" onClick={() => go('two_step')}><span className="m">{me.totp_enabled ? 'On' : 'Off'}</span><Chevron /></Row>
              {(niko || nikoAsked()) && <Row title="Superior Niko" meta="Linked app" onClick={() => go('niko')}><span className="m">{niko ? 'Linked' : 'Link'}</span><Chevron /></Row>}
              {install.can && <Row title="Add to home screen" onClick={install.install}><span className="m">Install</span><Chevron /></Row>}
            </div>
          </section>
        </>} end={<>
          <div className="wraps">
            <button type="button" className="pill" disabled={busy} onClick={() => run(async () => { await api('POST', '/auth/sign-out'); await refresh(); navigate('/', true); })}>Sign out</button>
            <a className="pill" href="/api/account/export" download="zorion-data.json">Export my data</a>
            <button type="button" className="pill danger" onClick={() => go('delete')}>Delete account</button>
          </div>
        </>}>
          <Title sub={me.email}>Updates and sign-in</Title>
          <Oops>{error}</Oops>
          <section className="group"><h2 className="l">Updates</h2>
            <div>
              <Switch on={me.notify} title="Email" meta="Votes in, replies changed" onChange={(notify) => patch({ notify })} />
              {me.telegram_ready && (tgLink && !me.telegram
                ? <TelegramLink url={tgLink} onCancel={() => setTgLink(null)} />
                : (
                  <Row title="Telegram" meta={me.telegram ? 'Connected' : 'Same updates as email'}>
                    {me.telegram
                      ? <button type="button" className="pill" disabled={busy} onClick={() => run(async () => { await api('POST', '/account/telegram/stop', {}); await refresh(); })}>Disconnect</button>
                      : <button type="button" className="pill" disabled={busy} onClick={() => run(async () => setTgLink((await api('POST', '/account/telegram', {})).url))}>Connect</button>}
                  </Row>
                ))}
            </div>
          </section>
          {told}
        </Deck>
      </>
    );
  }
  return (
    <>
      <Header back="/" />
      <Deck name="account" side={<>
        <div>
          {editingName ? (
            <form className="r inline" style={{ paddingBottom: 12 }} onSubmit={async (e) => { e.preventDefault(); if (name.trim() && (await patch({ displayName: name }))) { setEditingName(false); setToast('Name saved'); } }}>
              <Field label="Your name" value={name} max={LIMITS.inviteeName} onChange={setName} focus />
              <button type="submit" className="pill" disabled={busy || !name.trim()}>Save</button>
            </form>
          ) : <Row title={me.display_name} meta={me.email}><button type="button" className="pill" onClick={() => setEditingName(true)}>Edit name</button></Row>}
          <Row title="Appearance"><div style={{ width: 216 }}><Pills label="Appearance" value={modeChoice} onChange={setMode} options={[{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }, { value: 'auto', label: 'Auto' }]} /></div></Row>
          {gold && <Row title="Theme"><div style={{ width: 142 }}><Pills label="Theme" value={me.theme} onChange={(theme) => patch({ theme })} options={[{ value: 'pink', label: 'Pink' }, { value: 'gold', label: 'Gold' }]} /></div></Row>}
          <Row title={pro ? 'Zorion Pro' : 'Free'} meta={pro ? proLine(me) : `Up to ${me.features.groupSize} people${me.features.ads ? ', with ads' : ''}`}>
            {pro ? me.pro.paid && <button type="button" className="pill" disabled={busy} onClick={() => run(async () => { location.href = (await api('POST', '/billing/portal')).url; })}>Manage</button> : <button type="button" className="pill" onClick={openPro}>Upgrade</button>}
          </Row>
          <Row title="Updates and sign-in" meta="Email, Telegram, password, sign out" onClick={more}><Chevron /></Row>
        </div>
      </>}>
        <Title side={<span className="m">Guests see it too</span>}>Your pig</Title>
        <div className="pigs" role="radiogroup" aria-label="Your pig">
          {AVATARS.map((k) => {
            const locked = PRO_AVATARS.includes(k) && !gold;
            return (
              <button key={k} type="button" className="pigbtn" role="radio" aria-checked={me.avatar === k} aria-label={`${AVATAR_NAMES[k]}${locked ? ' (Pro)' : ''}`} disabled={busy} onClick={() => (locked ? openPro() : patch({ avatar: k }))}>
                <Pig avatar={k} size={56} motion={me.avatar === k ? 'wiggle' : 'none'} />{locked && <span className="tag">Pro</span>}
              </button>
            );
          })}
        </div>
        <Oops>{error}</Oops>
        {told}
      </Deck>
    </>
  );
}

/** The last day of given Pro (stored as the start of the next day), by Singapore's calendar, like the admin portal. */
const proDate = (until: string) => new Date(new Date(until).getTime() - 1).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Singapore' }); // Pro ends by Singapore's clock
function proLine(me: Me): string {
  if (me.pro.paid) return 'No ads';
  return me.pro.givenForever ? 'Given by Zorion' : `Given until ${proDate(me.pro.givenUntil!)}`;
}

/** What Pro adds over Free, worded from the plans set in the admin portal. */
function benefits(plans: Plans): string[] {
  const { free, pro } = plans;
  const out: string[] = [];
  if (free.ads && !pro.ads) out.push('No ads');
  if (pro.groupSize > free.groupSize) out.push(`Groups of up to ${pro.groupSize} (Free: ${free.groupSize})`);
  if (free.activeMeetups > 0 && (pro.activeMeetups === 0 || pro.activeMeetups > free.activeMeetups)) out.push(pro.activeMeetups === 0 ? 'Any number of meetups at a time' : `${pro.activeMeetups} meetups at a time`);
  const extra = pro.travel.filter((m) => !free.travel.includes(m));
  if (extra.length) {
    const words = extra.map((m, i) => (i ? TRAVEL_LABEL[m].toLowerCase() : TRAVEL_LABEL[m]));
    out.push(`${words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words[0]} times`);
  }
  if (pro.ownCategories && !free.ownCategories) out.push('Your own food options');
  if (pro.goldTheme && !free.goldTheme) out.push(pro.guestTheme && !free.guestTheme ? 'Gold theme for you and your guests' : 'Gold theme');
  else if (pro.guestTheme && !free.guestTheme) out.push('Gold theme for your guests');
  return out;
}

export function Pro({ me, sheet = false }: { me: Me; sheet?: boolean }) {
  const config = useConfig();
  const [period, setPeriod] = useState<'yearly' | 'monthly'>('yearly');
  const [run, busy, error] = useAction();
  const price = config?.plans.price;
  const options = (['yearly', 'monthly'] as const).filter((p) => !price || price[p] > 0);
  useEffect(() => { if (price && !price[period] && options[0]) setPeriod(options[0]); }, [price, period, options]);
  const onSale = !!price && (price.monthly > 0 || price.yearly > 0);
  const inner = (
    <>
      <div className="row" style={{ gap: 16 }}>{sheet && <Mascot size={92} label="Zorion in gold star sunglasses" />}<h1 className="t big">Zorion Pro</h1></div>
      {config && <ul className="stack" style={{ gap: 12 }}>{benefits(config.plans).map((b) => <li key={b} className="row"><Check />{b}</li>)}</ul>}
      {me.plan === 'pro' ? <Note>{me.pro.givenUntil && !me.pro.paid ? `You're on Pro until ${proDate(me.pro.givenUntil)}.` : "You're on Pro."}</Note> : !config ? <p className="m" role="status">Loading</p> : !onSale ? <Note>Pro isn't on sale yet.</Note> : (
        <>
          <div className="row" role="radiogroup" aria-label="Billing period">
            {options.map((p) => <button key={p} type="button" className="plan" role="radio" aria-checked={period === p} onClick={() => setPeriod(p)}><span>{p === 'yearly' ? 'Yearly' : 'Monthly'}</span><strong style={{ fontSize: 18 }}>{formatPrice(price![p])}{p === 'yearly' ? ' a year' : ' a month'}</strong></button>)}
          </div>
          <Oops>{error}</Oops>
          <div className="stack">
            <Btn busy={busy} onClick={() => run(async () => { location.href = (await api('POST', '/billing/checkout', { period })).url; })}>Continue</Btn>
            <p className="m center">Cancel any time.</p>
          </div>
        </>
      )}
    </>
  );
  if (sheet) return inner;
  return <><Header onBack={() => (history.length > 1 ? history.back() : navigate('/'))} /><Deck name="pro">{inner}</Deck></>;
}

export function ProWelcome() {
  useScene({ view: 'hero' });
  return (
    <>
      <Brand to="/" />
      <Deck name="pro_welcome"><Title size="hero" sub="It may take a moment to show.">You're on Pro</Title><Actions><Btn to="/">Done</Btn></Actions></Deck>
    </>
  );
}
