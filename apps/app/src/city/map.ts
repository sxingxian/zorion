// The stage behind every screen: Zorion's own 3D city, one camera and one ring of light. Between meetups it looks over
// Kampong Glam; for a meetup it flies to the crew's own streets and becomes the map. Singapore comes from this app's own
// address (/city/v1), so no map service sees who is looking or where; other countries come from open map data (ground.ts).
import * as THREE from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import type { MapSettings } from '@zorion/core';
import { type MapData, type Mark, framed, marks, reducedMotion, untangle } from '../mapmarks';
import { createRing } from '@zorion/city/ring';
import { type Ground, groundFor, singapore } from '@zorion/city/ground';
import { type TileModel, createWorld, farPicture } from '@zorion/city/scene';
import { HALF, type XZ, tileCentre, tilesUnder } from '@zorion/city/tile';

const FILES = '/city/v1';
const PITCH = (55 * Math.PI) / 180; // from straight down
const TURN = (18 * Math.PI) / 180;
const DETAIL_TO = 2400; // further out than this (24 km), the island picture stands in for buildings
const MOST_TILES = 64;
const REST_AFTER = 45_000;

// Where the ring stands when no meetup's own streets are on show: Kampong Glam, with the bay behind it.
const HOME = singapore.toXZ(103.858584, 1.300923);
export type View = 'hero' | 'new' | 'vote';
const PIG = 21; // how tall Zorion and his ring stand, as the camera sees them
const VIEWS: Record<View, { turn: number; up: number; far: number; y: number }> = {
  hero: { turn: Math.PI + 0.3, up: 0.155, far: 96, y: 9.5 },
  new: { turn: Math.PI + 0.5, up: 0.34, far: 120, y: 8 },
  vote: { turn: Math.PI + 0.35, up: 0.42, far: 84, y: 8 },
};

export { canDraw } from '@zorion/city/tile';

/** The part of the screen that nothing covers, in pixels. */
export interface Room { x: number; y: number; w: number; h: number }
export interface Shot {
  view: View;
  /** Segments in the ring, and how many are lit. */
  people: number;
  lit: number;
  /** The crew map. When set, it takes the place of the view. */
  map: MapData | null;
  /** Places with a column of light. */
  picks: readonly string[];
  room: Room;
}

export function createCity(container: HTMLElement, first: Shot, settings: MapSettings, opts: { dark: boolean; gold: boolean; onReady: () => void; onMoved: (moved: boolean) => void; onFail: () => void }) {
  let shot = first;
  let data = first.map;
  let three = settings.start3d;
  let dead = false;
  const still = reducedMotion();
  const animate = settings.animate && !still;
  const dark = opts.dark;
  const accent = getComputedStyle(container).getPropertyValue('--accent').trim() || '#ffa6fc';
  const stop = new AbortController();
  const fail = () => { if (!dead) opts.onFail(); };
  let ground: Ground = singapore;
  const toXZ = (lng: number, lat: number) => ground.toXZ(lng, lat);

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  let density = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(density);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const canvas = renderer.domElement;
  canvas.className = 'city-canvas';
  const pins = document.createElement('div');
  pins.className = 'city-pins';
  container.append(canvas, pins);
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); fail(); }, { signal: stop.signal });

  const world = createWorld(renderer, dark);
  const { scene } = world;
  const ring = createRing(scene, { dark, gold: opts.gold, color: accent, still, changed: () => { dirty = true; kick(); } });
  const camera = new THREE.PerspectiveCamera(30, 1, 1, 4000);
  const controls = new MapControls(camera, canvas);
  Object.assign(controls, { enableDamping: !still, dampingFactor: 0.12, minDistance: 40, maxDistance: 7000, maxPolarAngle: 1.36, zoomToCursor: true });

  // ---------- the camera ----------
  const view = new THREE.Spherical(), offset = new THREE.Vector3();
  const focus = { x: 0.5, y: 0.5 }; // where on screen the camera's target sits: the middle of the room left by the page
  interface Aim { at: THREE.Vector3; view: THREE.Spherical; x: number; y: number }
  const goal: Aim = { at: new THREE.Vector3(), view: new THREE.Spherical(300, PITCH, TURN), x: 0.5, y: 0.5 };
  let move: { t: number; time: number; climb: number; from: Aim } | null = null;
  let weak = false; // this device can't keep up, so the camera cuts from place to place
  let touched = false; // moved by hand, so the view is left alone until something changes or Recentre is pressed
  const place = (at: THREE.Vector3, v: THREE.Spherical) => { controls.target.copy(at); camera.position.setFromSpherical(v).add(at); camera.lookAt(at); dirty = true; };
  const setTouched = (v: boolean) => { if (v !== touched) { touched = v; opts.onMoved(v); } };
  controls.addEventListener('start', () => { move = null; setTouched(true); });
  controls.addEventListener('change', () => { dirty = true; });
  function go(smooth: boolean) {
    setTouched(false);
    if (!smooth || still || weak) { move = null; Object.assign(focus, { x: goal.x, y: goal.y }); place(goal.at, goal.view); return; }
    const from = { at: controls.target.clone(), view: new THREE.Spherical().setFromVector3(offset.copy(camera.position).sub(controls.target)), ...focus };
    // Across the city the camera climbs on the way, so the trip reads as a flight and not a blur of streets.
    const far = from.at.distanceTo(goal.at), climb = Math.min(6, far / Math.max(200, from.view.radius + goal.view.radius));
    move = { t: 0, time: climb > 0.5 ? 1.9 : 0.9, climb: climb > 0.5 ? climb : 0, from };
    dirty = true;
  }
  const tween = new THREE.Spherical();
  function fly(dt: number) {
    if (!move) return;
    move.t = Math.min(1, move.t + dt / move.time);
    const { from, climb, t } = move, e = climb ? t * t * (3 - 2 * t) : 1 - (1 - t) ** 3;
    const turn = Math.atan2(Math.sin(goal.view.theta - from.view.theta), Math.cos(goal.view.theta - from.view.theta));
    tween.set(from.view.radius * (goal.view.radius / from.view.radius) ** e * (1 + climb * Math.sin(Math.PI * e)), from.view.phi + (goal.view.phi - from.view.phi) * e, from.view.theta + turn * e);
    focus.x = from.x + (goal.x - from.x) * e;
    focus.y = from.y + (goal.y - from.y) * e;
    place(offset.lerpVectors(from.at, goal.at, e).clone(), tween);
    if (t === 1) move = null;
  }

  /** Where the camera should be for this shot. */
  function aim() {
    const { x, w } = shot.room, label = data?.dest?.kind === 'place' ? 52 : 0, y = shot.room.y + label, h = shot.room.h - label; // the place's pin and name stand above its spot
    goal.x = (x + w / 2) / size.w;
    goal.y = (y + h / 2) / size.h;
    if (data) { frame(framed(data), w, h); return; }
    const v = VIEWS[shot.view], wide = size.w / size.h > 1.2;
    // Step back when the page leaves little room, so Zorion stands whole in what's left.
    const fits = (PIG * size.h) / (2 * Math.tan((camera.fov * Math.PI) / 360) * Math.max(40, h - 28));
    goal.at.set(HOME[0], v.y, HOME[1]);
    goal.view.set(Math.min(240, Math.max(v.far * (wide ? 0.82 : 1), fits)), Math.PI / 2 - v.up, v.turn);
  }
  /** The closest view, at the current tilt, that keeps every point inside the room. */
  function frame(points: [number, number][], w: number, h: number) {
    if (!points.length) return;
    const at = points.map(([lng, lat]) => { const [x, z] = toXZ(lng, lat); return new THREE.Vector3(x, 0, z); });
    const box = new THREE.Box3().setFromPoints(at), mid = box.getCenter(new THREE.Vector3()), eye = new THREE.PerspectiveCamera(camera.fov, size.w / size.h), p = new THREE.Vector3();
    const v = new THREE.Spherical(1, three ? PITCH : 0.001, three ? TURN : 0);
    const [mx, my] = [Math.max(0.12, (w - 2 * Math.min(64, w * 0.14)) / size.w), Math.max(0.06, (h - 2 * Math.min(64, h * 0.2)) / size.h)];
    let lo = 110, hi = 7000;
    for (let i = 0; i < 24; i++) {
      v.radius = Math.sqrt(lo * hi);
      eye.position.setFromSpherical(v).add(mid);
      eye.lookAt(mid);
      eye.far = v.radius * 4;
      eye.updateMatrixWorld();
      eye.updateProjectionMatrix();
      if (at.every((q) => { p.copy(q).project(eye); return p.z < 1 && Math.abs(p.x) < mx && Math.abs(p.y) < my; })) hi = v.radius; else lo = v.radius;
    }
    v.radius = hi;
    goal.at.copy(mid);
    goal.view.copy(v);
  }

  // Away from the map, a sideways drag walks around the ring; up and down still scrolls the page.
  let drag: number | null = null;
  canvas.addEventListener('pointerdown', (e) => { if (!data) { drag = e.clientX; canvas.setPointerCapture(e.pointerId); } }, { signal: stop.signal });
  canvas.addEventListener('pointermove', (e) => {
    if (drag === null) return;
    move = null;
    view.setFromVector3(offset.copy(camera.position).sub(controls.target));
    view.theta -= (e.clientX - drag) * 0.005;
    drag = e.clientX;
    place(controls.target.clone(), view);
    kick();
  }, { signal: stop.signal });
  for (const end of ['pointerup', 'pointercancel'] as const) canvas.addEventListener(end, () => { drag = null; }, { signal: stop.signal });

  // ---------- routes and rough areas ----------
  // Drawn over the buildings (faintly) and on the street (clearly), at the same thickness on screen however far out.
  const over = new THREE.Group(), px = { value: 0.1 };
  scene.add(over);
  function overlays() {
    for (const o of over.children as THREE.Mesh[]) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
    over.clear();
    const add = (g: THREE.BufferGeometry, m: THREE.Material, y: number, order: number) => { const o = new THREE.Mesh(g, m); o.position.y = y; o.renderOrder = order; o.frustumCulled = false; over.add(o); return o; };
    const plain = new THREE.Color(dark ? '#f5f5f7' : '#26252c');
    for (const p of (data?.people ?? [])) {
      if (p.kind !== 'rough') continue;
      const [x, z] = toXZ(p.lng, p.lat), r = data!.roughRadius / 10;
      const g = new THREE.CircleGeometry(r, 56).rotateX(-Math.PI / 2).translate(x, 0, z);
      add(g, new THREE.ShaderMaterial({
        transparent: true, depthTest: false, uniforms: { c: { value: plain }, px, r: { value: r } },
        vertexShader: 'varying vec2 q;void main(){q=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
        fragmentShader: 'uniform vec3 c;uniform float px,r;varying vec2 q;void main(){float d=length(q),e=1.-2.2*px/r,dash=step(.4,fract(atan(q.y,q.x)*28./6.2832));gl_FragColor=vec4(c,max(.13,step(e,d)*dash*.75));}',
      }), 0.4, 3);
    }
    data?.routes.forEach((route, n) => {
      if (route.line.length < 2) return;
      const you = route.kind === 'you', line = route.line.map(([lng, lat]) => toXZ(lng, lat)), pos: number[] = [], off: number[] = [], ds: number[] = [], idx: number[] = [];
      let d = 0;
      for (let k = 1; k < line.length; k++) {
        const [a, b] = [line[k - 1]!, line[k]!], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (l < 1e-6) continue;
        const [ux, uz] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l], s = pos.length / 3;
        for (const [q, along] of [[a, -1], [b, 1]] as const) for (const side of [-1, 1]) { pos.push(q[0], 0, q[1]); off.push(ux * along - uz * side, uz * along + ux * side); ds.push(along < 0 ? d : d + l); }
        idx.push(s, s + 1, s + 2, s + 1, s + 3, s + 2);
        d += l;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('off', new THREE.Float32BufferAttribute(off, 2));
      g.setAttribute('ds', new THREE.Float32BufferAttribute(ds, 1));
      g.setIndex(idx);
      const mat = (color: THREE.Color, width: number, alpha: number, depthTest: boolean, flow: number) => new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, depthTest, side: THREE.DoubleSide, uniforms: { c: { value: color }, w: { value: width }, o: { value: alpha }, flow: { value: flow }, px, tm: world.time, n: { value: n * 0.37 } },
        vertexShader: 'attribute vec2 off;attribute float ds;uniform float w,px;varying float d;void main(){d=ds;gl_Position=projectionMatrix*modelViewMatrix*vec4(position.x+off.x*w*px,position.y,position.z+off.y*w*px,1.);}',
        fragmentShader: 'uniform vec3 c;uniform float o,flow,tm,px,n;varying float d;void main(){float s=smoothstep(.55,1.,fract(d/(px*130.)-tm*.55+n));gl_FragColor=vec4(c,o*mix(1.,.74+.26*s,flow));\n#include <colorspace_fragment>\n}',
      });
      const color = you ? new THREE.Color(accent) : plain, casing = new THREE.Color(dark ? '#0b0b0d' : '#ffffff'), width = you ? 3 : 2, order = you ? 6 : 4;
      add(g, mat(you && !dark ? new THREE.Color('#0b0b0d') : casing, width + 1.6, 0.85, false, 0), 0.35, order);
      add(g.clone(), mat(color, width, 1, false, animate ? 1 : 0), 0.35, order + 1);
    });
    dirty = true;
  }

  // ---------- markers: ordinary page elements, so they stay sharp and are read out ----------
  let shown: Mark[] = [];
  function markers() {
    shown.forEach((m) => m.el.remove());
    shown = data ? marks(data) : [];
    pins.append(...shown.map((m) => m.el));
    dirty = true;
  }
  function picked() {
    for (const m of shown) if (m.place) m.el.classList.toggle('on', shot.picks.includes(m.place));
    ring.setColumns((data?.places ?? []).filter((p) => shot.picks.includes(p.id)).map((p) => toXZ(p.lng, p.lat)));
    dirty = true;
  }
  const spot = new THREE.Vector3();
  const onScreen = (m: Mark): XZ => { const [x, z] = toXZ(m.lng, m.lat); spot.set(x, 0.3, z).project(camera); return [((spot.x + 1) / 2) * size.w, ((1 - spot.y) / 2) * size.h]; };
  function pin() {
    untangle(shown, onScreen);
    for (const m of shown) {
      const [x, y] = onScreen(m);
      const on = spot.z < 1 && Math.abs(spot.x) < 1.3 && Math.abs(spot.y) < 1.3;
      m.el.style.visibility = on ? '' : 'hidden';
      if (on) m.el.style.transform = `translate(${x}px, ${y}px) translate(-50%, ${m.anchor === 'bottom' ? '-100%' : '-50%'})`;
    }
  }

  // ---------- the city, a square kilometre at a time ----------
  let opened = false; // the ground's list of tiles has come
  interface Slot { model?: TileModel; rise: number; plain: boolean }
  const tiles = new Map<string, Slot>();
  let loading = 0, misses = 0, built = 0;
  const queue: Array<() => void> = []; // tiles are built one per frame so the map never stalls
  const seed = (name: string) => { let h = 7; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
  const drop = (name: string) => { const t = tiles.get(name); if (t?.model) { scene.remove(t.model.group); t.model.dispose(); } tiles.delete(name); };
  let widen: (() => void) | null = null; // asks for more of the country around, once it's in view
  let wanted: string[] = [], near: (name: string) => boolean = () => true;
  const ray = new THREE.Vector3();
  /** The ground on screen, as a grid of points. What the page covers, what's past the horizon and what's beyond the haze are left out. */
  function onGround(): XZ[] {
    const out: XZ[] = [], { x, y, z } = camera.position, most = Math.max(460, view.radius * 2.3), { room } = shot;
    const left = room.x ? (room.x - 210) / size.w : 0, end = room.x ? 1 : Math.min(1, (room.y + room.h + 60) / size.h);
    for (let i = -1; i <= 15; i++) for (let j = -1; j <= 41; j++) { // close rows: near the horizon one step is a long way
      ray.set((left + ((1 - left) * i) / 14) * 2 - 1, 1 - ((end * j) / 40) * 2, 0.5).unproject(camera).sub(camera.position).normalize();
      if (ray.y > -0.02) continue;
      const t = -y / ray.y;
      if (t < most) out.push([x + ray.x * t, z + ray.z * t]);
    }
    return out;
  }
  function choose() {
    const d = view.radius;
    camera.updateMatrixWorld();
    // Nearest to the front of the view first: that's where missing detail shows.
    const f = d * 0.2 * Math.sin(view.phi), at: XZ = [controls.target.x + Math.sin(view.theta) * f, controls.target.z + Math.cos(view.theta) * f];
    if (d > 700) widen?.();
    wanted = d > DETAIL_TO ? [] : tilesUnder(onGround(), at, ground, MOST_TILES);
    // Abroad, what stands further back comes from smaller files without the smallest buildings.
    near = (name) => { const [x, z] = tileCentre(name); return ground.sg || Math.hypot(x - at[0], z - at[1]) < Math.max(150, Math.min(d * 0.5, 230)); };
    const keep = new Set(wanted);
    for (const name of tiles.keys()) if (!keep.has(name)) drop(name);
    for (const name of wanted) { // full detail up close; no trees where they'd be specks
      const t = tiles.get(name), [x, z] = tileCentre(name);
      if (t?.model) world.treeDetail(t.model, d < 480 && Math.hypot(x - at[0], z - at[1]) < 260 ? (d < 240 ? 2 : 1) : 0);
    }
    pump();
  }
  function pump() {
    for (const name of wanted) {
      if (loading >= 6) return;
      const now = tiles.get(name), plain = !near(name);
      if (now && (plain || !now.plain)) continue;
      const slot: Slot = { plain, model: now?.model, rise: now?.model ? now.rise : still ? 1 : 0 };
      tiles.set(name, slot);
      loading++;
      const mine = ground;
      mine.load(name, stop.signal, plain).then((t) => {
        queue.push(() => {
          if (dead || tiles.get(name) !== slot) return;
          const [x, z] = tileCentre(name);
          if (slot.model) { scene.remove(slot.model.group); slot.model.dispose(); }
          slot.model = world.build(t, seed(name));
          slot.model.group.position.set(x, 0, z);
          slot.model.group.scale.y = Math.max(slot.rise, 0.001);
          scene.add(slot.model.group);
          built++;
          choose();
          world.shadowsChanged();
          dirty = true;
        });
        dirty = true;
      }).catch(() => {
        if (dead) return;
        // Left in place, so it isn't asked for again until the view moves away and back.
        // In Singapore that means the city can't be shown at all. Abroad the ground stays plain, and the crew's map still works.
        if (mine === ground && ++misses >= 6 && built === 0 && ground.sg) fail();
      }).finally(() => { loading--; if (!dead) pump(); kick(); });
    }
  }

  // ---------- drawing ----------
  const size = { w: 1, h: 1 };
  function resize() {
    const [w, h] = [container.clientWidth, container.clientHeight];
    if (!w || !h) return;
    Object.assign(size, { w, h });
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    dirty = true;
  }
  let dirty = true, raf = 0, last = 0, drawn = 0, settled = '', slow = 0, ready = false;
  let ambient = animate; // traffic, routes and the pig keep moving; dropped on a device that can't keep up
  let cost = 0; // milliseconds the last picture took; below zero while that's still being timed
  let restAt = 0; // and rested when nobody has touched the screen for a while, to spare the battery
  const wake = () => { restAt = performance.now() + REST_AFTER; kick(); };
  function draw() {
    view.setFromVector3(offset.copy(camera.position).sub(controls.target));
    camera.near = Math.max(1, view.radius * 0.05);
    camera.far = view.radius * 3 + 3200;
    camera.setViewOffset(size.w, size.h, (0.5 - focus.x) * size.w, (0.5 - focus.y) * size.h, size.w, size.h);
    px.value = (2 * view.radius * Math.tan((camera.fov * Math.PI) / 360)) / size.h;
    const hub = data?.dest?.kind === 'place' ? data.dest : data?.middle, k = Math.max(1, view.radius / 260);
    ring.root.visible = !data || !!hub;
    if (hub) ring.place(...toXZ(hub.lng, hub.lat), k * 0.8); else ring.place(...HOME, 1);
    ring.sizeColumns(Math.max(0.6, view.radius / 260));
    world.follow(camera, controls.target, view.radius);
    renderer.render(scene, camera);
    pin();
  }
  function tick(now: number) {
    raf = 0;
    if (dead || document.hidden) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const lively = ambient && now < restAt;
    if (move) fly(dt);
    else if (data) {
      controls.target.set(Math.min(HALF.x, Math.max(-HALF.x, controls.target.x)), 0, Math.min(HALF.z, Math.max(-HALF.z, controls.target.z)));
      controls.update();
    }
    queue.shift()?.();
    for (const t of tiles.values()) {
      if (!t.model || t.rise >= 1) continue; // buildings rise as their tile arrives
      t.rise = Math.min(1, t.rise + dt / 0.6);
      t.model.group.scale.y = 1 - (1 - t.rise) ** 3 || 0.001;
      if (t.rise === 1) world.shadowsChanged();
      dirty = true;
    }
    const where = `${Math.round(controls.target.x / 12)},${Math.round(controls.target.z / 12)},${Math.round(Math.log(view.radius || 1) * 8)},${Math.round(view.theta * 5)},${Math.round(focus.y * 6)},${size.w}x${size.h}`;
    // Streets passed over on a long flight aren't worth fetching.
    if (where !== settled && opened && size.w > 1 && !(move?.climb && move.t < 0.75)) { settled = where; draw(); choose(); }
    if (!ready && opened && size.w > 1 && !queue.length && (built >= 6 || (!loading && !move))) { ready = true; opts.onReady(); }
    // Moving the map draws every frame; traffic alone is fine at 30 a second and is kinder to batteries.
    if (cost < 0) cost = now + cost; // how long the last picture held everything up
    // On a device that takes long over each one, leave the page time in between: its buttons and words come first.
    const wait = cost > 250 && !touched && now - drawn < Math.min(2500, cost * 2);
    if (!wait && (dirty || (lively && now - drawn > 32))) {
      const since = drawn ? Math.min(0.1, (now - drawn) / 1000) : 0;
      if (lively) world.time.value += since;
      dirty = ring.step(since);
      draw();
      // Too slow for a while: less sharp first, then no idle animation and no flights between screens.
      if (!queue.length && drawn) slow = now - drawn > 250 ? slow + 5 : now - drawn > 55 ? slow + 1 : Math.max(0, slow - 0.5);
      if (slow > 14) { slow = 0; if (density > 1) { density = Math.max(1, density - 0.5); renderer.setPixelRatio(density); resize(); } else { ambient = false; weak = true; } }
      drawn = now;
      cost = -now;
    } else if (!lively && !wait) drawn = 0;
    // One more turn after a picture, to time it: a quiet spell must not look like a slow device.
    if (lively || dirty || cost < 0 || move || queue.length || loading || (data && now < restAt)) kick();
  }
  const kick = () => { if (!raf && !dead && !document.hidden) { if (!drawn) last = performance.now(); raf = requestAnimationFrame(tick); } };

  function apply(smooth: boolean) {
    controls.enabled = !!data;
    canvas.style.touchAction = data ? 'none' : 'pan-y';
    ring.set(shot.people, shot.lit);
    ring.setPig(!data);
    ring.face(data ? 0 : Math.PI);
    aim();
    go(smooth);
    wake();
  }
  const sized = new ResizeObserver(() => { const before = size.w; resize(); aim(); if (before === 1 || !touched) go(before !== 1); kick(); });
  sized.observe(container);
  document.addEventListener('visibilitychange', wake, { signal: stop.signal });
  for (const e of ['pointerdown', 'keydown', 'wheel', 'scroll'] as const) window.addEventListener(e, wake, { passive: true, signal: stop.signal });

  if (data) ground = groundFor(data);
  resize();
  markers();
  overlays();
  picked();
  apply(false);
  /** Lays the ground: the list of tiles, and the picture of everything around for far away. */
  function lay() {
    const mine = ground, current = () => !dead && mine === ground;
    for (const name of [...tiles.keys()]) drop(name);
    queue.length = 0;
    wanted = [];
    opened = false;
    settled = '';
    misses = built = 0;
    world.setHome(mine.sg);
    widen = null;
    const around = (t: THREE.Texture) => { if (!current()) { t.dispose(); return; } world.setIsland(t); dirty = true; kick(); };
    if (mine.sg) {
      new THREE.TextureLoader().load(`${FILES}/${dark ? 'night' : 'day'}.webp`, (t) => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; around(t); });
    } else {
      around(farPicture(null, dark));
      const whole = mine.overview(stop.signal);
      whole.then((o) => { if (current()) around(farPicture(o, dark)); }).catch(() => {}); // plain ground stays
      widen = () => { widen = null; Promise.all([whole, mine.overview(stop.signal, true)]).then(([o, closer]) => { if (current()) around(farPicture(o, dark, closer)); }).catch(() => {}); };
    }
    mine.open().then(() => { if (current()) { opened = true; kick(); } }).catch(() => { if (current()) { if (mine.sg) fail(); else if (!ready) { ready = true; opts.onReady(); } } });
  }
  lay();

  return {
    show(next: Shot) {
      const before = shot, was = data;
      shot = next;
      data = next.map;
      const at = data ? groundFor(data) : singapore, moved = at !== ground;
      if (moved) { ground = at; lay(); }
      if (data !== was) { markers(); overlays(); }
      if (data !== was || before.picks.join() !== next.picks.join()) picked();
      const [a, b] = [before.room, next.room], shifted = Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.w - b.w) + Math.abs(a.h - b.h) > 8;
      if (data !== was || (!data && before.view !== next.view) || (shifted && !touched)) { apply(!moved); return; } // another country is a cut, not a flight
      ring.set(next.people, next.lit);
      dirty = true;
      wake();
    },
    set3d(on: boolean) { three = on; view.setFromVector3(offset.copy(camera.position).sub(controls.target)); goal.at.copy(controls.target); goal.view.set(view.radius, on ? PITCH : 0.001, on ? TURN : 0); go(true); wake(); },
    recentre() { aim(); go(true); wake(); },
    destroy() {
      dead = true;
      stop.abort();
      cancelAnimationFrame(raf);
      sized.disconnect();
      controls.dispose();
      for (const name of [...tiles.keys()]) drop(name);
      for (const o of over.children as THREE.Mesh[]) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
      ring.dispose();
      world.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
      pins.remove();
    },
  };
}
