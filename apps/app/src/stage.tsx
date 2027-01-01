// What's behind every page: the city with its ring of light, or the crew's map. It's mounted once and stays put while
// the pages change in front of it, so going from one screen to the next moves the camera and not the whole app.
import { type ReactNode, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AVATAR_ART, AVATAR_VIEWBOX, type Avatar, DEFAULT_MAP_SETTINGS } from '@zorion/core';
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

interface State { scene: Scene; look: { theme: 'pink' | 'gold'; mode: 'light' | 'dark' }; top: number; credit: boolean }
let state: State = { scene: { view: 'hero' }, look: { theme: 'pink', mode: 'light' }, top: 0, credit: false };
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

/** Both licences ask for this to be on screen with the map; the second link names the National Map and its licence. */
export function MapCredit() {
  if (!useStage().credit) return null;
  return <p className="city-credit">Map data <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>, <a href="/city/v1/NOTICE.txt" target="_blank" rel="noopener">SLA</a></p>;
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

const webgl = (): boolean => {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
};
type City = ReturnType<typeof import('./city/map').createCity>;
type Tiles = ReturnType<typeof import('./map3d').createMap>;

export function Stage() {
  const { scene, look, top } = useStage();
  const { w, h } = useWindow();
  const wide = w >= WIDE;
  const room: Room = useMemo(() => (wide ? { x: Math.round(w * PAGE) + 20, y: HEAD, w: Math.round(w * (1 - PAGE)) - 20, h: h - HEAD - 40 } : { x: 0, y: HEAD, w, h: Math.max(84, Math.min(top || h * 0.5, h) - HEAD - 12) }), [wide, w, h, top]);
  return (
    <Look.Provider value={look}>
      <div className="stage" data-theme={look.theme} data-mode={look.mode} style={{ '--room-end': `${Math.max(0, h - room.y - room.h)}px` } as React.CSSProperties}>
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
  const [flat, setFlat] = useState(false); // no map engine can run here, so a drawing stands in
  const [three, setThree] = useState(true);
  const [moved, setMoved] = useState(false);
  const cityBox = useRef<HTMLDivElement>(null), tileBox = useRef<HTMLDivElement>(null);
  const city = useRef<City | null>(null), tiles = useRef<Tiles | null>(null);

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
  // Zorion's own city is the map for a meetup in Singapore, unless an admin chose another or it can't run here.
  const own = !!data?.singapore && settings.sg === 'zorion' && cityState !== 'off';
  const pickList = useMemo(() => (picks ? picks.split(',') : []), [picks]);
  const shot: Shot = { view: scene.view, people: scene.people ?? 6, lit: scene.lit ?? scene.people ?? 6, map: own ? data : null, picks: pickList, room, covered: !!data && !own };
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
  useEffect(() => { city.current?.show(latest.current); }, [scene, room, data, own]);

  // ---------- the usual map, for meetups elsewhere and devices the city can't run on ----------
  const tiled = !!data && !own && !flat && !!config;
  useEffect(() => {
    if (!tiled) return;
    if (!webgl()) { setFlat(true); return; }
    let live = true;
    const stop = () => { tiles.current?.destroy(); tiles.current = null; };
    import('./map3d').then(({ createMap }) => {
      if (!live || !tileBox.current || !data) return;
      tiles.current = createMap(tileBox.current, data, settings, { room, picks: pickList, onMoved: (v) => live && setMoved(v), onFail: () => { stop(); if (live) setFlat(true); } });
      setThree(settings.start3d);
    }).catch(() => live && setFlat(true));
    return () => { live = false; stop(); };
  }, [tiled]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (data) tiles.current?.update(data, room, pickList); }, [data, room, pickList]);

  const credit = cityState === 'ready' && !shot.covered;
  useEffect(() => { put({ credit }); }, [credit]);

  const engine = () => (own ? city.current : tiles.current);
  const drawn = own ? cityState === 'ready' : tiled;
  const showRing = cityState !== 'ready' && !data;
  let controls: ReactNode = null;
  if (data && drawn) {
    controls = (
      <div className="mapctl">
        {moved && <button className="round" aria-label="Recentre" onClick={() => engine()?.recentre()}><svg viewBox="0 0 24 24" width={20} height={20} aria-hidden="true"><circle cx="12" cy="12" r="3" fill="currentColor" /><path d="M12 2 V6 M12 18 V22 M2 12 H6 M18 12 H22" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" /></svg></button>}
        {wide && <button className="round" aria-label={three ? 'Switch to 2D' : 'Switch to 3D'} onClick={() => { engine()?.set3d(!three); setThree(!three); }}>{three ? '2D' : '3D'}</button>}
      </div>
    );
  }
  return (
    <>
      <div ref={cityBox} className={`layer city ${cityState === 'ready' ? 'on' : ''}`} {...(own ? { role: 'group', 'aria-label': 'Map: routes from everyone to the middle' } : { 'aria-hidden': true })} />
      {tiled && <div ref={tileBox} className="layer" role="group" aria-label="Map: routes from everyone to the middle" />}
      {data && !own && flat && <div className="layer flat" style={{ left: room.x, top: room.y, width: room.w, height: room.h }}><FlatMap data={data} /></div>}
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

/** A flat drawing of the same thing, for devices without WebGL. */
function FlatMap({ data }: { data: MapData }) {
  const pts = [...data.people.map((p) => [p.lng, p.lat]), ...data.places.map((p) => [p.lng, p.lat]), ...(data.middle ? [[data.middle.lng, data.middle.lat]] : []), ...data.routes.flatMap((r) => r.line)];
  if (!pts.length) return <div className="flatmap" />;
  const xs = pts.map((p) => p[0]!), ys = pts.map((p) => p[1]!);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const pad = 0.12, w = Math.max(x1 - x0, 0.002), h = Math.max(y1 - y0, 0.002);
  const X = (lng: number) => 8 + ((lng - x0) / w) * 84 * (1 - pad) + 84 * pad / 2;
  const Y = (lat: number) => 8 + (1 - (lat - y0) / h) * 84 * (1 - pad) + 84 * pad / 2;
  const venue = data.dest?.kind === 'place' ? data.places.find((p) => p.chosen) : undefined;
  const you = data.people.find((p) => p.kind === 'you');
  const pig = (data.avatar && data.avatar in AVATAR_ART ? data.avatar : 'plain') as Avatar;
  return (
    <svg className="flatmap" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Map: routes from everyone to the middle">
      {data.routes.map((r) => <polyline key={r.id} points={r.line.map(([a, b]) => `${X(a)},${Y(b)}`).join(' ')} fill="none" stroke={r.kind === 'rough' ? '#6b6b74' : '#0b0b0d'} strokeWidth={r.kind === 'you' ? 1.4 : 1} strokeDasharray="2.4 1.6" className="march" />)}
      {data.people.filter((p) => p.kind === 'rough').map((p) => <circle key={p.id} cx={X(p.lng)} cy={Y(p.lat)} r={5} fill="rgba(11,11,13,0.1)" stroke="rgba(11,11,13,0.4)" strokeDasharray="1 1" strokeWidth={0.5} />)}
      {data.middle && !venue && <g><circle cx={X(data.middle.lng)} cy={Y(data.middle.lat)} r={3} fill="#fff" stroke="#0b0b0d" strokeWidth={0.8} /><circle cx={X(data.middle.lng)} cy={Y(data.middle.lat)} r={0.9} fill="#0b0b0d" /></g>}
      {venue ? (
        <g><circle cx={X(venue.lng)} cy={Y(venue.lat)} r={3.6} fill="#ffa6fc" stroke="#0b0b0d" strokeWidth={0.8} /><text x={X(venue.lng)} y={Y(venue.lat) - 5} fontSize={3.2} textAnchor="middle" fontWeight={800}>{venue.name}</text></g>
      ) : data.places.map((p) => <g key={p.id}><circle cx={X(p.lng)} cy={Y(p.lat)} r={2.8} fill="#fff" stroke="#0b0b0d" strokeWidth={0.6} /><text x={X(p.lng)} y={Y(p.lat) + 1.1} fontSize={3} textAnchor="middle" fontWeight={800}>{p.n}</text></g>)}
      {data.people.filter((p) => p.kind === 'shared').map((p) => <g key={p.id}><circle cx={X(p.lng)} cy={Y(p.lat)} r={2.4} fill="#0b0b0d" stroke="#fff" strokeWidth={0.8} /><text x={X(p.lng) + 3.6} y={Y(p.lat) + 1.1} fontSize={3.2} fontWeight={800}>{p.name}</text></g>)}
      {you && <g><circle cx={X(you.lng)} cy={Y(you.lat)} r={4.6} fill="#fff" stroke="#0b0b0d" strokeWidth={0.8} /><svg x={X(you.lng) - 4} y={Y(you.lat) - 4} width={8} height={8} viewBox={AVATAR_VIEWBOX} dangerouslySetInnerHTML={{ __html: AVATAR_ART[pig] }} /><text x={X(you.lng)} y={Y(you.lat) + 8} fontSize={3.2} textAnchor="middle" fontWeight={800}>You</text></g>}
    </svg>
  );
}
