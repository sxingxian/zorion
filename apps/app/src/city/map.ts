// Zorion's own 3D map of Singapore, loaded only when a map is on screen. The city comes from this app's own address
// (/city/v1), so no map service sees who is looking or where. It has the same controls as map3d.ts, which takes
// over (through onFail) on a device that can't draw it.
import * as THREE from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import type { MapSettings } from '@zorion/core';
import { framed, marks, type Mark, reducedMotion } from '../mapmarks';
import type { MapData } from '../meetupmap';
import { type TileModel, createWorld } from './scene';
import { HALF, type XZ, decodeTile, tileCentre, tilesUnder, toXZ } from './tile';

const FILES = '/city/v1';
const PITCH = (55 * Math.PI) / 180; // from straight down, as in map3d.ts
const TURN = (18 * Math.PI) / 180;
const DETAIL_TO = 1500; // further out than this (15 km), the island picture stands in for buildings
const MOST_TILES = 40;

let list: Promise<ReadonlySet<string>> | undefined;
const tileList = () => (list ??= fetch(`${FILES}/index.json`).then((r) => (r.ok ? (r.json() as Promise<{ tiles: string[] }>) : Promise.reject(new Error(`map list: ${r.status}`)))).then((j) => new Set(j.tiles)).catch((e: unknown) => { list = undefined; throw e; }));

async function loadTile(name: string, signal: AbortSignal) {
  const r = await fetch(`${FILES}/${name}.zct`, { signal });
  if (!r.ok || !r.body) throw new Error(`map tile: ${r.status}`);
  return decodeTile(await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}

/** Whether this device can draw it: WebGL 2, and built-in gzip (Safari 16.4 and later). */
export const canDraw = (): boolean => {
  if (typeof DecompressionStream === 'undefined') return false;
  const gl = document.createElement('canvas').getContext('webgl2');
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return !!gl;
};

export function createMap(container: HTMLElement, first: MapData, settings: MapSettings, opts: { compact?: boolean; dark?: boolean; onFail: () => void }) {
  let data = first;
  let three = settings.start3d;
  let dead = false;
  const still = reducedMotion();
  const animate = settings.animate && !still;
  const dark = !!opts.dark;
  const accent = getComputedStyle(container).getPropertyValue('--accent').trim() || '#ffa6fc';
  const stop = new AbortController();
  const fail = () => { if (!dead) opts.onFail(); };

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  let density = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(density);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const canvas = renderer.domElement;
  canvas.className = 'city-canvas';
  const pins = document.createElement('div');
  pins.className = 'city-pins';
  // Both licences ask for this to be visible; the second page names the National Map and its licence.
  const credit = document.createElement('div');
  credit.className = 'city-credit';
  const link = (href: string, textContent: string) => Object.assign(document.createElement('a'), { href, textContent, target: '_blank', rel: 'noopener' });
  credit.append('Map data ', link('https://www.openstreetmap.org/copyright', '© OpenStreetMap'), ', ', link(`${FILES}/NOTICE.txt`, 'SLA'));
  container.append(canvas, pins, credit);
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); fail(); }, { signal: stop.signal });

  const world = createWorld(renderer, dark);
  const { scene } = world;
  const camera = new THREE.PerspectiveCamera(30, 1, 1, 4000);
  const controls = new MapControls(camera, canvas);
  Object.assign(controls, { enableDamping: !still, dampingFactor: 0.12, minDistance: 40, maxDistance: 7000, maxPolarAngle: 1.36, zoomToCursor: true });
  if (opts.compact) { // one finger scrolls the page; two move the map
    controls.touches.ONE = null;
    canvas.style.touchAction = 'pan-y';
    canvas.addEventListener('wheel', (e) => { controls.enableZoom = e.ctrlKey || e.metaKey; }, { capture: true, passive: true, signal: stop.signal });
  }

  // ---------- the camera ----------
  const view = new THREE.Spherical(), offset = new THREE.Vector3();
  let move: { t: number; from: THREE.Spherical; to: THREE.Spherical; a: THREE.Vector3; b: THREE.Vector3 } | null = null;
  const goal = { at: new THREE.Vector3(), view: new THREE.Spherical(300, PITCH, TURN) };
  const place = (at: THREE.Vector3, v: THREE.Spherical) => { controls.target.copy(at); camera.position.setFromSpherical(v).add(at); camera.lookAt(at); dirty = true; };
  controls.addEventListener('start', () => { move = null; });
  controls.addEventListener('change', () => { dirty = true; });
  function go(smooth: boolean) {
    if (!smooth || still) { move = null; place(goal.at, goal.view); return; }
    move = { t: 0, from: new THREE.Spherical().setFromVector3(offset.copy(camera.position).sub(controls.target)), to: goal.view.clone(), a: controls.target.clone(), b: goal.at.clone() };
    dirty = true;
  }

  /** The closest view, at the current tilt, that keeps every point clear of the edges. */
  function frame(points: [number, number][]) {
    if (!points.length) return;
    const at = points.map(([lng, lat]) => { const [x, z] = toXZ(lng, lat); return new THREE.Vector3(x, 0, z); });
    const box = new THREE.Box3().setFromPoints(at), mid = box.getCenter(new THREE.Vector3()), eye = new THREE.PerspectiveCamera(camera.fov, camera.aspect), p = new THREE.Vector3();
    const v = new THREE.Spherical(1, three ? PITCH : 0.001, three ? TURN : 0);
    const pad = opts.compact ? 40 : 64, [mx, my] = [1 - (2 * pad) / Math.max(size.w, pad * 3), 1 - (2 * pad) / Math.max(size.h, pad * 3)];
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

  // ---------- routes and rough areas ----------
  // Drawn over the buildings (faintly) and on the street (clearly), at the same thickness on screen however far out.
  const over = new THREE.Group(), px = { value: 0.1 };
  scene.add(over);
  function overlays() {
    for (const o of over.children as THREE.Mesh[]) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
    over.clear();
    const add = (g: THREE.BufferGeometry, m: THREE.Material, y: number, order: number) => { const o = new THREE.Mesh(g, m); o.position.y = y; o.renderOrder = order; o.frustumCulled = false; over.add(o); return o; };
    const plain = new THREE.Color(dark ? '#f5f5f7' : '#26252c');
    for (const p of data.people) {
      if (p.kind !== 'rough') continue;
      const [x, z] = toXZ(p.lng, p.lat), r = data.roughRadius / 10;
      const g = new THREE.CircleGeometry(r, 56).rotateX(-Math.PI / 2).translate(x, 0, z);
      add(g, new THREE.ShaderMaterial({
        transparent: true, depthTest: false, uniforms: { c: { value: plain }, px, r: { value: r } },
        vertexShader: 'varying vec2 q;void main(){q=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
        fragmentShader: 'uniform vec3 c;uniform float px,r;varying vec2 q;void main(){float d=length(q),e=1.-2.2*px/r,dash=step(.4,fract(atan(q.y,q.x)*28./6.2832));gl_FragColor=vec4(c,max(.13,step(e,d)*dash*.75));}',
      }), 0.4, 3);
    }
    data.routes.forEach((route, n) => {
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
    shown = marks(data);
    pins.append(...shown.map((m) => m.el));
    dirty = true;
  }
  const spot = new THREE.Vector3();
  function pin() {
    for (const m of shown) {
      const [x, z] = toXZ(m.lng, m.lat);
      spot.set(x, 0.3, z).project(camera);
      const on = spot.z < 1 && Math.abs(spot.x) < 1.3 && Math.abs(spot.y) < 1.3;
      m.el.style.visibility = on ? '' : 'hidden';
      if (on) m.el.style.transform = `translate(${((spot.x + 1) / 2) * size.w}px, ${((1 - spot.y) / 2) * size.h}px) translate(-50%, ${m.anchor === 'bottom' ? '-100%' : '-50%'})`;
    }
  }

  // ---------- the city, a square kilometre at a time ----------
  let have: ReadonlySet<string> = new Set();
  const tiles = new Map<string, { model?: TileModel; rise: number }>();
  let loading = 0, misses = 0, built = 0;
  const queue: Array<() => void> = []; // tiles are built one per frame so the map never stalls
  const seed = (name: string) => { let h = 7; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
  const drop = (name: string) => { const t = tiles.get(name); if (t?.model) { scene.remove(t.model.group); t.model.dispose(); } tiles.delete(name); };
  let wanted: string[] = [];
  const ray = new THREE.Vector3();
  /** The ground on screen, as a grid of points; past the horizon and beyond the haze are left out. */
  function onGround(): XZ[] {
    const out: XZ[] = [], { x, y, z } = camera.position, most = view.radius * 2.3;
    for (let i = -7; i <= 7; i++) for (let j = -7; j <= 7; j++) {
      ray.set(i / 6.5, j / 6.5, 0.5).unproject(camera).sub(camera.position).normalize();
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
    wanted = d > DETAIL_TO ? [] : tilesUnder(onGround(), at, have, MOST_TILES);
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
      if (tiles.has(name)) continue;
      const slot: { model?: TileModel; rise: number } = { rise: still ? 1 : 0 };
      tiles.set(name, slot);
      loading++;
      loadTile(name, stop.signal).then((t) => {
        queue.push(() => {
          if (dead || tiles.get(name) !== slot) return;
          const [x, z] = tileCentre(name);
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
        if (++misses >= 6 && built === 0) fail();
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
    camera.updateProjectionMatrix();
    dirty = true;
  }
  let dirty = true, raf = 0, last = 0, drawn = 0, onScreen = true, settled = '', slow = 0;
  let ambient = animate; // traffic and routes keep moving; dropped on a device that can't keep up
  function draw() {
    view.setFromVector3(offset.copy(camera.position).sub(controls.target));
    camera.near = Math.max(1, view.radius * 0.05);
    camera.far = view.radius * 3 + 3200;
    camera.updateProjectionMatrix();
    px.value = (2 * view.radius * Math.tan((camera.fov * Math.PI) / 360)) / size.h;
    world.follow(camera, controls.target, view.radius);
    renderer.render(scene, camera);
    pin();
  }
  function tick(now: number) {
    raf = 0;
    if (dead || !onScreen || document.hidden) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (move) {
      move.t = Math.min(1, move.t + dt / 0.9);
      const e = 1 - (1 - move.t) ** 3, turn = Math.atan2(Math.sin(move.to.theta - move.from.theta), Math.cos(move.to.theta - move.from.theta));
      place(offset.lerpVectors(move.a, move.b, e).clone(), new THREE.Spherical(move.from.radius * (move.to.radius / move.from.radius) ** e, move.from.phi + (move.to.phi - move.from.phi) * e, move.from.theta + turn * e));
      if (move?.t === 1) move = null;
    } else {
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
    const where = `${Math.round(controls.target.x / 12)},${Math.round(controls.target.z / 12)},${Math.round(Math.log(view.radius || 1) * 8)},${Math.round(view.theta * 5)}`;
    if (where !== settled && have.size) { settled = where; view.setFromVector3(offset.copy(camera.position).sub(controls.target)); choose(); }
    // Moving the map draws every frame; traffic alone is fine at 30 a second and is kinder to batteries.
    if (dirty || (ambient && now - drawn > 32)) {
      if (ambient) world.time.value += Math.min(0.1, (now - drawn) / 1000);
      dirty = false;
      draw();
      // Too slow for a while: less sharp first, then no idle animation.
      if (!queue.length && drawn) slow = now - drawn > 55 ? slow + 1 : Math.max(0, slow - 0.5);
      if (slow > 14) { slow = 0; if (density > 1) { density = Math.max(1, density - 0.5); renderer.setPixelRatio(density); resize(); } else ambient = false; }
      drawn = now;
    } else if (!ambient) drawn = 0;
    if (ambient || dirty || move || queue.length || loading || controls.enableDamping) kick();
  }
  const kick = () => { if (!raf && !dead && onScreen && !document.hidden) raf = requestAnimationFrame(tick); };

  const sized = new ResizeObserver(() => { const before = size.w; resize(); if (before === 1) go(false); kick(); });
  sized.observe(container);
  const seen = new IntersectionObserver(([e]) => { onScreen = !!e?.isIntersecting; kick(); });
  seen.observe(container);
  document.addEventListener('visibilitychange', kick, { signal: stop.signal });

  resize();
  frame(framed(data));
  go(false);
  markers();
  overlays();
  tileList().then((names) => { have = names; settled = ''; kick(); }).catch(fail);
  new THREE.TextureLoader().load(`${FILES}/${dark ? 'night' : 'day'}.webp`, (t) => {
    if (dead) { t.dispose(); return; }
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    world.setIsland(t);
    dirty = true;
    kick();
  });
  kick();

  return {
    update(next: MapData) { data = next; markers(); overlays(); frame(framed(data)); go(true); kick(); },
    set3d(on: boolean) { three = on; view.setFromVector3(offset.copy(camera.position).sub(controls.target)); goal.at.copy(controls.target); goal.view.set(view.radius, on ? PITCH : 0.001, on ? TURN : 0); go(true); kick(); },
    recentre() { frame(framed(data)); go(true); kick(); },
    destroy() {
      dead = true;
      stop.abort();
      cancelAnimationFrame(raf);
      sized.disconnect();
      seen.disconnect();
      controls.dispose();
      for (const name of [...tiles.keys()]) drop(name);
      for (const o of over.children as THREE.Mesh[]) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
      world.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
      pins.remove();
      credit.remove();
    },
  };
}
