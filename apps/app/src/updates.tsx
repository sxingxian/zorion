import { useEffect, useState } from 'react';
import { api, useAction } from './lib';
import { Btn, Field, Oops, Row } from './ui';

type M = Record<string, any>;

/** A one-time Telegram link, shown as a button so the browser never blocks it as a pop-up. */
export function TelegramLink({ url, onCancel }: { url: string; onCancel: () => void }) {
  return (
    <div>
      <Row title="Open Telegram and press Start" meta="The link works once, for 30 minutes."><button type="button" className="pill" onClick={onCancel}>Cancel</button></Row>
      <a className="btn" href={url} target="_blank" rel="noopener noreferrer">Open Telegram</a>
    </div>
  );
}

/**
 * Optional updates for a guest, by email, Telegram or both. Off unless they ask. The same updates,
 * worded the same way, go to each channel. The host and the crew never see the address or the chat,
 * and both are forgotten when the meetup ends or the guest stops them.
 */
export function Updates({ token, m, setM }: { token: string; m: M; setM: (m: M) => void }) {
  const [step, setStep] = useState<'closed' | 'email' | 'telegram'>('closed');
  const [email, setEmail] = useState('');
  const [link, setLink] = useState<string | null>(null);
  const [run, busy, error, clear] = useAction();
  const mine = m.me?.email as { address: string; confirmed: boolean } | null;
  const onTelegram = !!m.me?.telegram;
  const tgReady = !!m.telegramReady;
  const valid = /^\S+@\S+\.\S+$/.test(email.trim());
  const go = (s: typeof step) => { clear(); setStep(s); };
  const post = (path: string, body: unknown = {}) => run(async () => setM((await api('POST', `/g/${token}${path}`, body)).meetup));
  const telegram = () => run(async () => { setLink((await api('POST', `/g/${token}/telegram`, {})).url); setStep('telegram'); });

  // Connected Telegram while the link was open: close it.
  useEffect(() => { if (onTelegram && step === 'telegram') { setStep('closed'); setLink(null); } }, [onTelegram, step]);

  const pendingEmail = mine && !mine.confirmed;
  const canAddEmail = !mine;
  const canAddTelegram = tgReady && !onTelegram;
  const on = !!mine || onTelegram;
  const stop = (path: string) => <button type="button" className="pill" disabled={busy} onClick={() => post(path)}>Stop</button>;

  if (step === 'telegram' && link) return <TelegramLink url={link} onCancel={() => { setLink(null); go('closed'); }} />;
  if (step === 'email') {
    return (
      <form className="stack" style={{ gap: 12 }} onSubmit={(e) => { e.preventDefault(); if (valid && !busy) run(async () => { setM((await api('POST', `/g/${token}/email`, { email: email.trim() })).meetup); setStep('closed'); }); }}>
        <Field label="Your email" type="email" inputMode="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={setEmail} focus />
        <p className="m">Only for this meetup. Nobody else sees it.</p>
        <Oops>{error}</Oops>
        <div className="row"><Btn type="submit" busy={busy} disabled={!valid}>Send updates</Btn><Btn kind="second" onClick={() => go('closed')}>Cancel</Btn></div>
      </form>
    );
  }
  // Nothing on yet: one row that opens the ways to get them.
  if (!on && (canAddEmail || canAddTelegram)) {
    return (
      <div className="updates">
        <Row title="Get updates" meta={m.status === 'confirmed' ? 'If the plan changes' : 'When the place is set'}>
          {canAddTelegram && <button type="button" className="pill" disabled={busy} onClick={telegram}>Telegram</button>}
          {canAddEmail && <button type="button" className="pill" onClick={() => go('email')}>Email</button>}
        </Row>
        <Oops>{error}</Oops>
      </div>
    );
  }
  return (
    <div className="updates">
      {mine?.confirmed && <Row title="Email updates" meta={mine.address}>{stop('/email/stop')}</Row>}
      {pendingEmail && <Row title="Email updates" meta={`Check ${mine.address} to confirm.`}><button type="button" className="pill" disabled={busy} onClick={() => post('/email/stop')}>Cancel</button></Row>}
      {onTelegram && <Row title="Telegram updates" meta="On">{stop('/telegram/stop')}</Row>}
      {on && canAddTelegram && <Row title="Telegram updates" meta="The same updates"><button type="button" className="pill" disabled={busy} onClick={telegram}>Add</button></Row>}
      {on && canAddEmail && <Row title="Email updates" meta="The same updates"><button type="button" className="pill" onClick={() => go('email')}>Add</button></Row>}
      <Oops>{error}</Oops>
    </div>
  );
}

/**
 * Handles the links inside emails: `?confirm=` turns updates on, `?stop=` turns them off.
 * Returns a short line to show the person, or null.
 */
export function useEmailLink(token: string, refresh: () => void): [notice: string | null, clear: () => void] {
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const confirm = q.get('confirm');
    const stop = q.get('stop');
    if (!confirm && !stop) return;
    window.history.replaceState(null, '', window.location.pathname); // keep the link's secret out of the address bar and history
    api('POST', `/g/${token}/email/${confirm ? 'confirm' : 'stop'}`, { t: confirm ?? stop })
      .then((r) => setNotice(confirm ? 'Email updates are on.' : 'Email updates are off.'))
      .catch((e) => setNotice(e instanceof Error ? e.message : 'That link did not work.'))
      .finally(refresh);
  }, [token, refresh]);
  return [notice, () => setNotice(null)];
}
