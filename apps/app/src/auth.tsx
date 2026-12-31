import { useState } from 'react';
import { api, navigate, useAction, useSession } from './lib';
import { nikoAsked } from './superior-niko';
import { useScene } from './stage';
import { Actions, Brand, Btn, Codes, Deck, Field, Header, Oops, Title } from './ui';

type Step = 'start' | 'email_code' | 'authenticator' | 'two_step' | 'add_password';

/** Host sign-in: email code or password first; if two-step is on, a different proof last. */
export function SignIn() {
  const { refresh } = useSession();
  const [method, setMethod] = useState<'code' | 'password'>('code');
  const [step, setStep] = useState<Step>('start');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [accepts, setAccepts] = useState<string[]>([]);
  const [second, setSecond] = useState<'totp' | 'recovery' | 'email_code' | 'password'>('totp');
  const [recovery, setRecovery] = useState('');
  const [sent, setSent] = useState(false);
  const [run, busy, error, clear] = useAction();
  // The ring counts up as a code is typed: one segment for each of its six digits.
  const typing = step === 'email_code' || step === 'authenticator' || (step === 'two_step' && (second === 'totp' || second === 'email_code'));
  useScene(typing ? { view: 'vote', people: 6, lit: code.length } : { view: 'hero' });

  const after = async (r: { next: string; accepts?: string[]; newAccount?: boolean }) => {
    setCode('');
    if (r.next === 'two_step') {
      setAccepts(r.accepts ?? []);
      setSecond((r.accepts ?? [])[0] === 'email_code' ? 'password' : 'totp');
      setStep('two_step');
    } else if (r.newAccount) {
      // A new account came in with a code: offer a password once, so next time either works.
      setPassword('');
      setStep('add_password');
    } else {
      await refresh();
      navigate(nikoAsked() ? '/account#superior-niko' : '/', true);
    }
  };
  const finish = async () => { await refresh(); navigate(nikoAsked() ? '/account#superior-niko' : '/', true); };
  const go = (s: Step) => {
    clear();
    setCode('');
    setStep(s);
  };

  /** Sends a code. A wrong one empties the boxes for another go. */
  const send = (path: string, body: Record<string, string>) => run(async () => { try { await after(await api('POST', path, body)); } catch (e) { setCode(''); throw e; } });

  if (step === 'add_password') {
    const save = async () => { if (password.length >= 10 && !busy && (await run(() => api('POST', '/account/password', { next: password })))) finish(); };
    return (
      <>
        <Brand />
        <Deck name="add_password">
          <Title sub="Optional. You can always use a code.">Add a password</Title>
          <form onSubmit={(e) => { e.preventDefault(); save(); }}><Field label="Password, at least 10 characters" type="password" autoComplete="new-password" value={password} onChange={setPassword} /></form>
          <Oops>{error}</Oops>
          <Actions>
            <Btn busy={busy} disabled={password.length < 10} onClick={save}>Save</Btn>
            <Btn kind="second" onClick={finish}>Skip</Btn>
          </Actions>
        </Deck>
      </>
    );
  }

  if (step === 'email_code' || step === 'authenticator') {
    const viaApp = step === 'authenticator', title = viaApp ? 'Authenticator code' : 'Check your email';
    const check = (c: string) => send(viaApp ? '/auth/authenticator' : '/auth/email-code/verify', { email, code: c });
    return (
      <>
        <Header onBack={() => go('start')} />
        <Deck name={step}>
          <Title sub={viaApp ? 'From your authenticator app.' : `Sent to ${email}`}>{title}</Title>
          <Codes key={step} length={6} value={code} onChange={(c) => { clear(); setCode(c); }} onFull={check} wrong={!!error} locked={busy} label="6-digit code" />
          <Oops>{error}</Oops>
          <Actions>
            <Btn busy={busy} disabled={code.length !== 6} onClick={() => check(code)}>Sign in</Btn>
            {!viaApp && <Btn kind="second" disabled={busy} onClick={() => run(async () => { await api('POST', '/auth/email-code', { email }); setCode(''); setSent(true); })}>{sent ? 'Sent' : 'New code'}</Btn>}
            {!viaApp && <Btn kind="text" onClick={() => go('authenticator')}>Use my authenticator</Btn>}
          </Actions>
        </Deck>
      </>
    );
  }

  if (step === 'two_step') {
    const ready = second === 'recovery' ? recovery.length >= 8 : second === 'password' ? password.length > 0 : code.length === 6;
    const check = (c = code) => { if (!busy) send('/auth/two-step', second === 'totp' ? { code: c } : second === 'recovery' ? { recovery } : second === 'email_code' ? { emailCode: c } : { password }); };
    const words = { totp: ['Authenticator code', 'From your authenticator app.'], recovery: ['Recovery code', 'One of the codes you saved. Each works once.'], email_code: ['Check your email', `Sent to ${email}`], password: ['Your password', 'The second step for this account.'] }[second];
    return (
      <>
        <Header onBack={() => go('start')} />
        <Deck name={`two_step_${second}`}>
          <Title sub={words[1]}>{words[0]}</Title>
          {second === 'totp' || second === 'email_code'
            ? <Codes key={second} length={6} value={code} onChange={(c) => { clear(); setCode(c); }} onFull={check} wrong={!!error} locked={busy} label={second === 'totp' ? 'Authenticator code' : 'Emailed code'} />
            : (
              <form onSubmit={(e) => { e.preventDefault(); if (ready) check(); }}>
                {second === 'recovery' ? <Field label="Recovery code" value={recovery} onChange={setRecovery} autoComplete="off" focus /> : <Field label="Password" type="password" value={password} onChange={setPassword} autoComplete="current-password" focus />}
              </form>
            )}
          <Oops>{error}</Oops>
          <Actions>
            <Btn busy={busy} disabled={!ready} onClick={() => check()}>Verify</Btn>
            {accepts.includes('recovery') && <Btn kind="second" onClick={() => { clear(); setCode(''); setSecond(second === 'recovery' ? 'totp' : 'recovery'); }}>{second === 'recovery' ? 'Authenticator' : 'Recovery code'}</Btn>}
            {accepts.includes('email_code') && <Btn kind="second" disabled={busy} onClick={() => run(async () => { if (second === 'password') { await api('POST', '/auth/two-step/email-code'); setCode(''); setSecond('email_code'); } else setSecond('password'); })}>{second === 'password' ? 'Email me a code' : 'Use my password'}</Btn>}
          </Actions>
        </Deck>
      </>
    );
  }

  const valid = /^\S+@\S+\.\S+$/.test(email.trim());
  const sendCode = () => run(async () => { await api('POST', '/auth/email-code', { email }); setSent(false); go('email_code'); });
  const byCode = method === 'code';
  return (
    <>
      <Brand />
      <Deck name="sign_in">
        <Title size="hero">Good fortune, fair walk.</Title>
        <form className="stack" style={{ gap: 18 }} onSubmit={(e) => { e.preventDefault(); if (!valid || busy) return; if (byCode) sendCode(); else if (password) run(async () => after(await api('POST', '/auth/password', { email, password }))); }}>
          <Field label="Email" type="email" inputMode="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={setEmail} />
          {!byCode && <Field label="Password" type="password" autoComplete="current-password" value={password} onChange={setPassword} focus />}
          <Oops>{error}</Oops>
          <Actions>
            <Btn type="submit" busy={busy} disabled={!valid || (!byCode && !password)}>{byCode ? 'Continue' : 'Sign in'}</Btn>
            {byCode
              ? <Btn kind="second" onClick={() => { clear(); setMethod('password'); }}>Use password</Btn>
              : <Btn kind="second" disabled={busy || !valid} onClick={() => { clear(); setMethod('code'); sendCode(); }}>Email me a code</Btn>}
            <p className="links"><a href="/api/legal/terms" target="_blank" rel="noopener">Terms</a><a href="/api/legal/privacy" target="_blank" rel="noopener">Privacy</a></p>
          </Actions>
        </form>
      </Deck>
    </>
  );
}
