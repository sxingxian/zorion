// What's behind every page: the city with its ring of light, or the crew's map. It's mounted once and stays put while
// the pages change in front of it, so going from one screen to the next moves the camera and not the whole app.
import { type ReactNode, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { DEFAULT_MAP_SETTINGS } from '@zorion/core';
import type { Room, Shot, View } from './city/map';
import { Look, api, useConfig } from './lib';
import type { MapData } from './mapmarks';
import { Mascot, Ring } from './ui';

export interface Scene {
  view: View;
  /** The ring: how many people, and how many of them have done this step. */
  people?: number;
  lit?: number;
  /** The crew map, for screens about where people are. `version` changes when it should be read again. */
  map?: { source: string; version: string };
  /** Places to light up, and the only ones to show. */
  picks?: string[];
  only?: string[];
}

interface State { scene: Scene; look: { theme: 'pink' | 'gold'; mode: 'light' | 'dark' }; top: number; credit: 'sg' | 'world' | null }
let state: State = { scene: { view: 'hero' }, look: { theme: 'pink', mode: 'light' }, top: 0, credit: null };
const subs = new Set<() => void>();
const put = (next: Partial<State>) => { state = { ...state, ...next }; subs.forEach((fn) => fn()); };
const useStage = () => useSyncExternalStore((fn) => { subs.add(fn); return () => { subs.delete(fn); }; }, () => state);

/** Sets the stage for the page that's open. */
export function useScene(scene: Scene): void {
  const key = JSON.stringify(scene);
  useEffect(() => { put({ scene: JSON.parse(key) as Scene }); }, [key]);
}
/** The colours follow the page: a guest sees the theme their host picked. */
export function useStageLook(theme: 'pink' | 'gold', mode: 'light' | 'dark'): void {
  useEffect(() => { if (state.look.theme !== theme || state.look.mode !== mode) put({ look: { theme, mode } }); }, [theme, mode]);
}
/** The top edge of the page's content, so the city keeps clear of it. */
export const setDeckTop = (top: number): void => { if (Math.abs(top - state.top) > 2) put({ top }); };

/** The licences ask for this to be on screen with the map. In Singapore the second link names the National Map and its licence. */
export function MapCredit() {
  const { credit } = useStage();
  if (!credit) return null;
  const to = (href: string, name: string) => <a href={href} target="_blank" rel="noopener">{name}</a>;
  return (
    <p className="city-credit">
      {credit === 'sg'
        ? <>Map data {to('https://www.openstreetmap.org/copyright', '© OpenStreetMap')}, {to('/city/v1/NOTICE.txt', 'SLA')}</>
        : <>{to('https://openfreemap.org', 'OpenFreeMap')} {to('https://www.openmaptiles.org/', '© OpenMapTiles')}, data {to('https://www.openstreetmap.org/copyright', '© OpenStreetMap')}</>}
    </p>
  );
}

export const WIDE = 900;
const HEAD = 72, PAGE = 0.63; // on a wide window the page takes this much of it, and the city the rest
function useWindow() {
  const [s, set] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const on = () => set({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return s;
}

type City = ReturnType<typeof import('./city/map').createCity>;
type Flat = ReturnType<typeof import('./city/flat').createFlat>;

export function Stage() {
  const { scene, look, top } = useStage();
  const { w, h } = useWindow();
  const wide = w >= WIDE;
  const room: Room = useMemo(() => (wide ? { x: Math.round(w * PAGE) + 20, y: HEAD, w: Math.round(w * (1 - PAGE)) - 20, h: h - HEAD - 40 } : { x: 0, y: HEAD, w, h: Math.max(84, Math.min(top || h * 0.5, h) - HEAD - 12) }), [wide, w, h, top]);
  return (
    <Look.Provider value={look}>
      <div className="stage" data-theme={look.theme} data-mode={look.mode}>
        <Layers key={`${look.theme}:${look.mode}`} scene={scene} room={room} wide={wide} />
      </div>
    </Look.Provider>
  );
}

function Layers({ scene, room, wide }: { scene: Scene; room: Room; wide: boolean }) {
  const config = useConfig();
  const { theme, mode } = useContext(Look);
  const settings = config?.maps ?? DEFAULT_MAP_SETTINGS;
  const [read, setRead] = useState<{ source: string; map: MapData } | null>(null);
  const [cityState, setCityState] = useState<'loading' | 'ready' | 'off'>('loading');
  const [three, setThree] = useState(true);
  const [moved, setMoved] = useState(false);
  const cityBox = useRef<HTMLDivElement>(null), flatBox = useRef<HTMLDivElement>(null);
  const city = useRef<City | null>(null), flat = useRef<Flat | null>(null);

  // ---------- the crew map's data ----------
  const { source, version } = scene.map ?? {};
  useEffect(() => {
    if (!source) return;
    let live = true;
    api<{ map: MapData }>('GET', source).then((r) => live && setRead({ source, map: r.map })).catch(() => {}); // the ring stays; the page itself says what went wrong
    return () => { live = false; };
  }, [source, version]);
  const only = scene.only?.join(), picks = scene.picks?.join() ?? '';
  const data = useMemo(() => {
    if (!source || read?.source !== source) return null;
    const m = read.map, places = only === undefined ? m.places : m.places.filter((p) => only.split(',').includes(p.id));
    return m.people.length || places.length || m.middle ? { ...m, places } : null;
  }, [source, read, only]);
  const pickList = useMemo(() => (picks ? picks.split(',') : []), [picks]);
  const shot: Shot = { view: scene.view, people: scene.people ?? 6, lit: scene.lit ?? scene.people ?? 6, map: data, picks: pickList, room };
  const latest = useRef(shot);
  latest.current = shot;

  // ---------- Zorion's city ----------
  useEffect(() => {
    if (!config) return;
    let live = true;
    const off = () => { city.current?.destroy(); city.current = null; if (live) setCityState('off'); };
    import('./city/map').then(({ canDraw, createCity }) => {
      if (!live || !cityBox.current) return;
      if (!canDraw()) { off(); return; }
      city.current = createCity(cityBox.current, latest.current, config.maps ?? DEFAULT_MAP_SETTINGS, { dark: mode === 'dark', gold: theme === 'gold', onReady: () => live && setCityState('ready'), onMoved: (v) => live && setMoved(v), onFail: off });
      setThree((config.maps ?? DEFAULT_MAP_SETTINGS).start3d);
    }).catch(off);
    return () => { live = false; city.current?.destroy(); city.current = null; };
  }, [config, mode, theme]);
  useEffect(() => { city.current?.show(latest.current); }, [scene, room, data]);

  // ---------- the same map drawn flat, for devices the city can't run on ----------
  const drawn = !!data && cityState === 'off';
  useEffect(() => {
    if (!drawn) return;
    let live = true;
    import('./city/flat').then(({ createFlat }) => {
      if (live && flatBox.current) flat.current = createFlat(flatBox.current, latest.current, { dark: mode === 'dark', onMoved: (v) => live && setMoved(v) });
    }).catch(() => {}); // the page's words say the same as the map
    return () => { live = false; flat.current?.destroy(); flat.current = null; };
  }, [drawn, mode]);
  useEffect(() => { flat.current?.show(latest.current); }, [scene, room, data]);

  const credit = cityState === 'ready' || drawn ? (data && !data.singapore ? 'world' : 'sg') : null;
  useEffect(() => { put({ credit }); }, [credit]);

  const showRing = cityState !== 'ready' && !data;
  let controls: ReactNode = null;
  if (data && (drawn || cityState === 'ready')) {
    controls = (
      <div className="mapctl">
        {moved && <button className="round" aria-label="Recentre" onClick={() => (flat.current ?? city.current)?.recentre()}><svg viewBox="0 0 24 24" width={20} height={20} aria-hidden="true"><circle cx="12" cy="12" r="3" fill="currentColor" /><path d="M12 2 V6 M12 18 V22 M2 12 H6 M18 12 H22" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" /></svg></button>}
        {wide && !drawn && <button className="round" aria-label={three ? 'Switch to 2D' : 'Switch to 3D'} onClick={() => { city.current?.set3d(!three); setThree(!three); }}>{three ? '2D' : '3D'}</button>}
      </div>
    );
  }
  return (
    <>
      <div ref={cityBox} className={`layer city ${cityState === 'ready' ? 'on' : ''}`} {...(data && !drawn ? { role: 'group', 'aria-label': 'Map: routes from everyone to the middle' } : { 'aria-hidden': true })} />
      {drawn && <div ref={flatBox} className="layer" role="group" aria-label="Map: routes from everyone to the middle" />}
      {showRing && (
        <div className="flatring" aria-hidden="true" style={{ left: room.x + room.w / 2, top: room.y + room.h / 2 }}>
          <span><Ring people={shot.people} lit={shot.lit} size={210} stroke={11} /></span>
          <Mascot size={Math.min(150, Math.max(72, room.h * 0.62))} full />
        </div>
      )}
      {controls}
    </>
  );
}
