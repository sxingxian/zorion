import type { ReactNode } from 'react';
import { Pro } from './account';
import { Look, type Me, closeSheet, useSheet } from './lib';
import { useStageLook } from './stage';
import { Btn, Cross } from './ui';

/**
 * The page in front of the city. Each screen brings its own header and deck (ui.tsx); this gives them their colours.
 * Pro and Install open as sheets over whatever is on screen, and closing them goes back to it.
 */
export function Shell({ children, me, theme, mode, guest = false }: { children: ReactNode; me: Me | null; theme: 'pink' | 'gold'; mode: 'light' | 'dark'; guest?: boolean }) {
  const sheet = useSheet();
  useStageLook(theme, mode);
  return (
    <Look.Provider value={{ theme, mode }}>
      <div className="app" data-theme={theme} data-mode={mode}>
        <div className="page">{children}</div>
        {me && !guest && sheet === 'pro' && <Sheet dark label="Zorion Pro"><Pro me={me} sheet /></Sheet>}
        {sheet === 'install' && <Sheet label="Add to home screen"><InstallSteps /></Sheet>}
      </div>
    </Look.Provider>
  );
}

/** A sheet over the screen. Close (or Back) returns to the screen underneath. */
function Sheet({ children, label, dark }: { children: ReactNode; label: string; dark?: boolean }) {
  return (
    <div className="scrim" onClick={closeSheet}>
      <div className="sheetbox" role="dialog" aria-modal="true" aria-label={label} onClick={(e) => e.stopPropagation()} {...(dark ? { 'data-mode': 'dark', 'data-theme': 'gold' } : {})}>
        <button className="round" aria-label="Close" onClick={closeSheet}><Cross /></button>
        {dark ? <Look.Provider value={{ theme: 'gold', mode: 'dark' }}>{children}</Look.Provider> : children}
      </div>
    </div>
  );
}

const SHARE = 'M12 3 V15 M7.5 7.5 L12 3 L16.5 7.5 M6 11 H5 V21 H19 V11 H18';
const ADD = 'M8 4 H16 A4 4 0 0 1 20 8 V16 A4 4 0 0 1 16 20 H8 A4 4 0 0 1 4 16 V8 A4 4 0 0 1 8 4 Z M12 8 V16 M8 12 H16';
function InstallSteps() {
  const steps: Array<[string, ReactNode]> = [
    ['Tap Share in Safari', <svg key="s" viewBox="0 0 24 24" width={22} height={22} aria-hidden="true"><path d={SHARE} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" /></svg>],
    ['Choose Add to Home Screen', <svg key="a" viewBox="0 0 24 24" width={22} height={22} aria-hidden="true"><path d={ADD} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" /></svg>],
    ['Tap Add', <b key="b" style={{ fontSize: 13 }}>Add</b>],
  ];
  return (
    <>
      <h2 className="t">Add to home screen</h2>
      <ol>
        {steps.map(([t, icon], i) => <li key={t} className="r"><span className="dot">{i + 1}</span><span className="grow">{t}</span>{icon}</li>)}
      </ol>
      <Btn kind="second" onClick={closeSheet}>Done</Btn>
    </>
  );
}
