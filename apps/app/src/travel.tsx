// Ways to get there, shared by the host's forms and the guest's start step.
import { Seg, Switch, Chip } from './ui';
import { openPro } from './lib';

export type TravelMode = 'walk' | 'transit' | 'cycle' | 'drive';
export const TRAVEL: Array<[TravelMode, string]> = [['walk', 'Walk'], ['transit', 'Transit'], ['cycle', 'Cycle'], ['drive', 'Car']];
export const travelLabel = (m: string) => TRAVEL.find(([v]) => v === m)?.[1] ?? m;

/**
 * Walk, Transit, Cycle, Car. A way the plan includes is a normal choice; one only Pro includes shows a Pro
 * tag that opens the Pro sheet; one no plan includes (the admin left it off) is hidden. The current way
 * always shows, so it can still be read and changed.
 */
export const travelOptions = (allowed: string[], pro: string[] | undefined, current: TravelMode) =>
  TRAVEL.filter(([value]) => value === 'walk' || value === current || allowed.includes(value) || (pro ?? []).includes(value))
    .map(([value, label]) => ({ value, label, locked: value !== 'walk' && value !== current && !allowed.includes(value) }));

/** "Guests pick their own": a switch on Pro, a Pro tag on Free, nothing when no plan offers it. */
export function GuestTravelSwitch({ on, onChange, allowed, offered, mode }: { on: boolean; onChange: (v: boolean) => void; allowed: boolean; offered: boolean; mode: TravelMode }) {
  if (!allowed && !offered) return null;
  if (!allowed) {
    return (
      <button type="button" className="switch locked" onClick={openPro}>
        <span className="grow stack" style={{ gap: 2, textAlign: 'left' }}><b>Guests pick their own</b><span className="small">Each guest picks how they travel.</span></span>
        <Chip kind="pro">Pro</Chip>
      </button>
    );
  }
  return <Switch on={on} onChange={onChange} title="Guests pick their own" meta={on ? `${travelLabel(mode)} is the default. Each trip time uses how that person travels.` : `Off: everyone's time uses ${travelLabel(mode)}.`} />;
}
