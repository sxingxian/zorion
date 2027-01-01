// The landing page's city: the app's own 3D Singapore (@zorion/city) in daylight and at night, with one camera that
// follows the scroll. The visitor and their made-up friends stand on real streets; the routes and the fair middle are worked out here,
// in the browser, and nothing about where a visitor puts them is sent anywhere.
import * as THREE from 'three';
import { createRing } from '@zorion/city/ring';
import { type TileModel, createWorld } from '@zorion/city/scene';
import { type CityTile, type XZ, loadTile, tileCentre, toXZ } from '@zorion/city/tile';
import { streets } from './streets';

// Kampong Glam down to Marina Bay, from the app's map files. Never inlined: the security policy has no data: requests.
const FILES = import.meta.glob<string>('../../app/public/city/v1/{1,2,3,4,5}_{2,3,4,5,6}.zct', { eager: true, query: '?url&no-inline', import: 'default' });
const TILES = Object.entries(FILES).map(([path, url]) => ({ name: path.slice(path.lastIndexOf('/') + 1, -4), url }));
const REST_AFTER = 45_000; // milliseconds without a touch before the traffic stops, to spare the battery

const HOME = toXZ(103.858584, 1.300923);
const seed = (name: string) => { let h = 7; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = (t: number) => t * t * t * (t * (6 * t - 15) + 10);
const NAMES = ['Lucky Trotter', 'Midnight Oven', 'Pink Hat Kitchen', 'Fair Middle', 'Star Table', 'The Snout', 'Poetry Corner', 'Good Fortune', 'Second Helping', 'Corner Stool', 'Late Supper', 'The Long Table', 'Two Doors Down', 'Old Bridge', 'Five Stools', 'Table for Six', 'The Back Room', 'Upstairs', 'Side Street', 'Warm Plate', 'Last Order', 'Small Hours'];

/** Camera stops, one per section: [turn, up, distance, height, screen x, screen y]. `hub` follows the middle, `spot` the chosen place. */
type Stop = { turn: number; up: number; far: number; y: number; fx: number; fy: number; at: 'home' | 'hub' | 'spot' };
const P = Math.PI;
const WIDE: Stop[] = [
  { at: 'home', turn: P + 0.3, up: 0.115, far: 84, y: 9.5, fx: 0.5, fy: 0.62 },
  { at: 'home', turn: P + 0.62, up: 0.4, far: 84, y: 7, fx: 0.69, fy: 0.55 },
  { at: 'home', turn: P + 0.16, up: 0.46, far: 84, y: 7, fx: 0.69, fy: 0.55 },
  { at: 'hub', turn: P + 0.3, up: 0.86, far: 350, y: 0, fx: 0.67, fy: 0.54 },
  { at: 'hub', turn: P + 0.05, up: 0.66, far: 205, y: 0, fx: 0.68, fy: 0.56 },
  { at: 'spot', turn: P - 0.45, up: 0.3, far: 96, y: 7, fx: 0.69, fy: 0.62 },
  { at: 'home', turn: P + 0.5, up: 0.27, far: 72, y: 8.5, fx: 0.25, fy: 0.56 },
  { at: 'home', turn: P + 0.3, up: 0.12, far: 100, y: 9.5, fx: 0.5, fy: 0.57 },
];
const TALL: Stop[] = [
  { at: 'home', turn: P + 0.3, up: 0.09, far: 118, y: 9.5, fx: 0.5, fy: 0.5 },
  { at: 'home', turn: P + 0.62, up: 0.42, far: 132, y: 8, fx: 0.5, fy: 0.27 },
  { at: 'home', turn: P + 0.16, up: 0.48, far: 132, y: 8, fx: 0.5, fy: 0.25 },
  { at: 'hub', turn: P + 0.3, up: 0.98, far: 720, y: 0, fx: 0.49, fy: 0.3 },
  { at: 'hub', turn: P + 0.05, up: 0.78, far: 350, y: 0, fx: 0.47, fy: 0.27 },
  { at: 'spot', turn: P - 0.45, up: 0.34, far: 150, y: 7, fx: 0.5, fy: 0.37 },
  { at: 'home', turn: P + 0.5, up: 0.3, far: 132, y: 8.5, fx: 0.5, fy: 0.21 },
  { at: 'home', turn: P + 0.3, up: 0.09, far: 128, y: 9.5, fx: 0.5, fy: 0.51 },
];

export interface Place { id: number; name: string; you: number; longest: number; at: XZ }
export interface Plan { longest: number; you: number; places: Place[] }
export interface Options {
  people: Array<{ dx: number; dz: number }>;
  sky: HTMLElement;
  /** Nothing moves by itself: the camera cuts from stop to stop and the traffic stands still. */
  still: boolean;
  /** Called every frame with where things are on screen, so the page can place its own pins. */
  onFrame: (project: (at: XZ, y?: number) => { x: number; y: number; on: boolean }, s: { night: number; p: number; horizon: number; from: readonly [number, number]; people: XZ[]; places: Place[]; spot: XZ | null; hub: XZ }) => void;
  onPlan: (plan: Plan) => void;
  /** The first picture is on screen. */
  onReady: () => void;
  onFail: () => void;
}

export function mount(el: HTMLElement, opts: Options) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setClearColor(0, 0);
  let still = opts.still;
  let density = Math.min(devicePixelRatio || 1, matchMedia('(pointer: coarse)').matches ? 1.5 : 2);
  renderer.setPixelRatio(density);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const stop = new AbortController();
  const fail = () => { if (!dead) opts.onFail(); };
  const canvas = renderer.domElement;
  Object.assign(canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', display: 'block' });
  el.append(canvas);
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); fail(); });

  // ---------- two skies over one city: afternoon and night ----------
  const worlds = [createWorld(renderer, false), createWorld(renderer, true)];
  for (const { sky } of worlds) { const m = sky.material as THREE.Material; m.toneMapped = false; m.needsUpdate = true; sky.visible = false; } // the haze isn't tone mapped, so the sky behind it mustn't be either
  const ring = (i: number, gold: boolean) => createRing(worlds[i]!.scene, { dark: i === 1, gold, color: gold ? '#f5c242' : '#ffa6fc', still: opts.still, changed: () => { moved = true; kick(); } });
  const rings = [ring(0, false), ring(1, false), ring(1, true)];
  const camera = new THREE.PerspectiveCamera(30, 1, 1, 4000);

  const tiles: Array<{ at: XZ; t: CityTile; name: string }> = [];
  const models: TileModel[][] = [[], []];
  let net: ReturnType<typeof streets> | null = null;
  const jobs: Array<() => void> = [];

  // ---------- who starts where, and the middle that's fair to them ----------
  let people: number[] = [], trees: Array<ReturnType<ReturnType<typeof streets>['from']>> = [], spots: Array<{ id: number; n: number }> = [], hub: XZ = [...HOME], hubNode = -1, places: Place[] = [], chosen: number | null = null;
  const minutes = (units: number) => Math.max(1, Math.round((units * 10) / 80));
  function solve(final: boolean) {
    if (!net) return;
    let best = -1, score = Infinity;
    const first = trees[0]!.dist;
    for (let n = 0; n < first.length; n++) {
      let most = 0, sum = 0;
      for (const t of trees) { const d = t.dist[n]!; if (d > most) most = d; sum += d; }
      const s = most + sum * 0.012;
      if (s < score) { score = s; best = n; }
    }
    hubNode = best; hub = net.at(best);
    if (final || !places.length) {
      places = spots.map(({ id, n }) => ({ id, name: NAMES[id]!, you: minutes(trees[0]!.dist[n]!), longest: minutes(Math.max(...trees.map((t) => t.dist[n]!))), raw: Math.max(...trees.map((t) => t.dist[n]!)), at: net!.at(n) })).sort((a, b) => a.raw - b.raw).slice(0, 5);
    }
    routes();
    opts.onPlan({ longest: minutes(Math.max(...trees.map((t) => t.dist[best]!))), you: minutes(trees[0]!.dist[best]!), places });
    moved = true;
  }
  const findStreets = () => { net = streets(tiles); people = opts.people.map((p) => net!.snap(HOME[0] + p.dx, HOME[1] + p.dz)); };
  function findPlaces() {
    // Made-up places on real streets, spread evenly around the neighbourhood.
    NAMES.forEach((_, id) => { const a = id * 2.39996, r = 9 + 11 * Math.sqrt(id), n = net!.snap(HOME[0] + Math.cos(a) * r, HOME[1] + 6 + Math.sin(a) * r); if (n >= 0 && !spots.some((s) => s.n === n)) spots.push({ id, n }); });
    solve(true);
  }

  // ---------- routes along the streets ----------
  const over = [new THREE.Group(), new THREE.Group()], px = { value: 0.1 }, grow = { value: 0 }, show = { value: 0 };
  over.forEach((g, i) => worlds[i]!.scene.add(g));
  const line = (i: number, you: boolean, casing: boolean, n: number) => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
    uniforms: { c: { value: new THREE.Color(casing ? (i ? '#0b0b0d' : '#ffffff') : you ? '#ffa6fc' : i ? '#f5f5f7' : '#26252c') }, w: { value: (you ? 3 : 2) + (casing ? 1.6 : 0) }, o: { value: casing ? 0.85 : 1 }, flow: { value: casing || still ? 0 : 1 }, px, grow, show, tm: worlds[i]!.time, n: { value: n * 0.37 } },
    vertexShader: 'attribute vec2 off;attribute vec2 ds;uniform float w,px;varying vec2 d;void main(){d=ds;gl_Position=projectionMatrix*modelViewMatrix*vec4(position.x+off.x*w*px,position.y,position.z+off.y*w*px,1.);}',
    fragmentShader: 'uniform vec3 c;uniform float o,flow,tm,px,n,grow,show;varying vec2 d;void main(){if(d.y>grow)discard;float s=smoothstep(.55,1.,fract(d.x/(px*130.)-tm*.55+n));gl_FragColor=vec4(c,show*o*mix(1.,.7+.3*s,flow));\n#include <colorspace_fragment>\n}',
  });
  const mats = [0, 1].map((i) => opts.people.map((_, n) => [line(i, n === 0, true, n), line(i, n === 0, false, n)] as const));
  function routes() {
    for (const g of over) { for (const o of g.children as THREE.Mesh[]) o.geometry.dispose(); g.clear(); }
    trees.forEach((t, n) => {
      const pts = t.path(hubNode).reverse(), pos: number[] = [], off: number[] = [], ds: number[] = [], idx: number[] = [], total = t.dist[hubNode]! || 1; // from them to the middle
      let d = 0;
      for (let k = 1; k < pts.length; k++) {
        const [a, b] = [pts[k - 1]!, pts[k]!], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < 1e-6) continue;
        const [ux, uz] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l], s = pos.length / 3;
        for (const [q, along] of [[a, -1], [b, 1]] as const) for (const side of [-1, 1]) { pos.push(q[0], 0, q[1]); off.push(ux * along - uz * side, uz * along + ux * side); ds.push(along < 0 ? d : d + l, (along < 0 ? d : d + l) / total); }
        idx.push(s, s + 1, s + 2, s + 1, s + 3, s + 2); d += l;
      }
      if (!idx.length) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('off', new THREE.Float32BufferAttribute(off, 2)); g.setAttribute('ds', new THREE.Float32BufferAttribute(ds, 2)); g.setIndex(idx);
      over.forEach((to, i) => mats[i]![n]!.forEach((m, k) => { const o = new THREE.Mesh(k ? g.clone() : g, m); o.position.y = 0.35; o.renderOrder = (n === 0 ? 6 : 4) + k; o.frustumCulled = false; to.add(o); }));
    });
  }

  // ---------- dusk: the night city spreads out from the ring ----------
  let shot: THREE.FramebufferTexture | null = null;
  const veil = { t: { value: null as THREE.Texture | null }, at: { value: new THREE.Vector2(0.5, 0.5) }, r: { value: 0 }, a: { value: 1 } };
  const duskScene = new THREE.Scene(), duskCam = new THREE.Camera();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: veil, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: 'varying vec2 q;void main(){q=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: 'uniform sampler2D t;uniform vec2 at;uniform float r,a;varying vec2 q;void main(){vec2 d=(q-at)*vec2(a,1.);d.y*=1.5;float l=length(d),m=1.-smoothstep(r-.26,r,l),e=smoothstep(r-.34,r-.13,l)*(1.-smoothstep(r-.13,r,l));vec3 c=texture2D(t,q).rgb;gl_FragColor=vec4(c*m+vec3(1.,.65,.98)*e*.3*m,m);}',
  }));
  quad.frustumCulled = false;
  duskScene.add(quad);

  // ---------- state ----------
  const size = { w: 1, h: 1 };
  let dead = false, raf = 0, last = 0, drawn = 0, ready = false, moved = true, slow = 0, restAt = 0;
  let goal = 0, p = 0, lit = 0, litGoal = opts.people.length, litAt = 0, night = 0, nightGoal = 0, gold = false, column = -1, columnAt = '';
  const ringAt: XZ = [...HOME]; let ringSize = 1;
  const target = new THREE.Vector3(), view = new THREE.Spherical(), v = new THREE.Vector3();
  const wide = () => size.w >= 900 && size.w / size.h > 1.05;
  // On smaller laptops the words take more of the width, so the map steps back and to the right.
  const stops = () => { const f = clamp((1360 - size.w) / 400); return !wide() ? TALL : f ? WIDE.map((s) => (s.at === 'hub' ? { ...s, far: s.far * (1 + 0.3 * f), fx: s.fx + 0.065 * f } : s)) : WIDE; };
  const anchor = (s: Stop): XZ => (s.at === 'home' ? HOME : s.at === 'hub' ? hub : spot() ?? hub);
  const spot = (): XZ | null => places.find((x) => x.id === chosen)?.at ?? null;

  function pose(t: number, now: number) {
    const S = stops(), i = Math.min(S.length - 1, Math.max(0, Math.floor(t))), a = S[i]!, b = S[Math.min(S.length - 1, i + 1)]!, e = ease(clamp((t - i - 0.12) / 0.76)), m = (x: number, y: number) => x + (y - x) * e;
    const [A, B] = [anchor(a), anchor(b)], drift = still ? 0 : Math.sin(now / 9000) * 0.035;
    target.set(m(A[0], B[0]), m(a.y, b.y), m(A[1], B[1]));
    view.set(a.far * (b.far / a.far) ** e, P / 2 - m(a.up, b.up), m(a.turn, b.turn) + drift);
    camera.position.setFromSpherical(view).add(target);
    camera.lookAt(target);
    camera.near = Math.max(1, view.radius * 0.05);
    camera.far = view.radius * 3 + 3200;
    camera.aspect = size.w / size.h;
    camera.setViewOffset(size.w, size.h, (0.5 - m(a.fx, b.fx)) * size.w, (0.5 - m(a.fy, b.fy)) * size.h, size.w, size.h);
    camera.updateMatrixWorld();
    horizon = size.h * (m(a.fy, b.fy) - Math.tan(m(a.up, b.up)) / (2 * Math.tan((camera.fov * P) / 360)));
    px.value = (2 * view.radius * Math.tan((camera.fov * P) / 360)) / size.h;
  }
  const project = (at: XZ, y = 0.3) => { v.set(at[0], y, at[1]).project(camera); return { x: ((v.x + 1) / 2) * size.w, y: ((1 - v.y) / 2) * size.h, on: v.z < 1 && Math.abs(v.x) < 1.2 && Math.abs(v.y) < 1.2 }; };
  const pass = (i: number) => { const w = worlds[i]!; renderer.toneMappingExposure = worlds[i]!.exposure; w.follow(camera, target, view.radius); renderer.render(w.scene, camera); };

  /** The sky is painted once per size, so the headline can stand between it and the towers. */
  let skySize = ''; const skyAt: [number, number] = [0, 0];
  let horizon = 0; // where the sky meets the sea, in pixels from the top
  function paintSkies() {
    const key = `${size.w}x${size.h}`; if (key === skySize) return; skySize = key;
    opts.sky.replaceChildren();
    const keepP = p;
    worlds.forEach((w, i) => {
      pose(i ? stops().length - 1 : 0, 0);
      skyAt[i] = horizon;
      w.follow(camera, target, view.radius);
      const hidden = w.scene.children.filter((o) => o !== w.sky && o.visible); hidden.forEach((o) => (o.visible = false));
      worlds[i]!.sky.visible = true; renderer.toneMappingExposure = worlds[i]!.exposure;
      renderer.render(w.scene, camera);
      hidden.forEach((o) => (o.visible = true)); worlds[i]!.sky.visible = false;
      const c = document.createElement('canvas'); c.width = canvas.width; c.height = canvas.height; c.getContext('2d')!.drawImage(canvas, 0, 0);
      Object.assign(c.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', opacity: i ? '0' : '1' });
      opts.sky.append(c);
    });
    p = keepP;
  }

  function resize() {
    const [w, h] = [el.clientWidth, el.clientHeight]; if (!w || !h) return;
    Object.assign(size, { w, h });
    renderer.setSize(w, h, false);
    shot?.dispose(); shot = null; skySize = ''; moved = true;
  }
  const sized = new ResizeObserver(() => { resize(); kick(); });
  sized.observe(el);

  function step(dt: number, now: number) {
    const k = (rate: number) => (still ? 1 : 1 - Math.exp(-dt * rate));
    p += (goal - p) * k(7); if (Math.abs(goal - p) < 0.0005) p = goal;
    if (lit !== litGoal && now > litAt) { lit += lit < litGoal ? 1 : -1; litAt = now + (lit < litGoal ? 330 : 90); if (still) lit = litGoal; }
    night = still ? nightGoal : clamp(night + Math.sign(nightGoal - night) * (dt / (nightGoal ? 1.9 : 1)));
    if (Math.abs(nightGoal - night) < 0.01) night = nightGoal;
    // The ring is Zorion's at home, and becomes the middle on the map.
    const map = clamp(p - 2.45, 0, 1) * (1 - clamp(p - 5.45, 0, 1)), onMap = map > 0.5, want = onMap ? hub : HOME;
    for (const j of [0, 1] as const) ringAt[j] += (want[j] - ringAt[j]) * k(9);
    ringSize = onMap ? Math.max(1, view.radius / 260) * 0.8 : 1;
    const reveal = p > 2.6 && p < 4.5;
    grow.value = still ? (reveal ? 1 : 0) : clamp(grow.value + (reveal ? dt / 1.3 : -dt * 4)); show.value = clamp(grow.value * 6);
    const S = p > 3.5 && p < 5.5 ? spot() : null, key = S ? S.join() : '';
    if (key !== columnAt) { columnAt = key; rings.slice(0, 2).forEach((r) => r.setColumns(S ? [S] : [])); }
    const isGold = gold && night > 0.5;
    rings.forEach((r, i) => {
      r.root.visible = !(p > 4.5 && p < 5.5) && (i === 0 || (i === 2) === isGold);
      r.set(opts.people.length, lit); r.face(onMap ? 0 : P); r.setPig(!onMap); r.place(ringAt[0], ringAt[1], ringSize); r.sizeColumns(Math.max(0.6, view.radius / 260)); if (r.step(dt)) moved = true;
    });
  }
  function draw(now: number) {
    pose(p, now);
    const d = view.radius;
    models.forEach((set, i) => set.forEach((m, n) => { const [x, z] = tiles[n]!.at, far = Math.hypot(x - target.x, z - target.z); worlds[i]!.treeDetail(m, d < 480 && far < 260 ? (d < 240 ? 2 : 1) : 0); }));
    if (night <= 0) pass(0);
    else if (night >= 1) pass(1);
    else {
      pass(1);
      if (!shot) { shot = new THREE.FramebufferTexture(canvas.width, canvas.height); veil.t.value = shot; }
      renderer.copyFramebufferToTexture(shot);
      pass(0);
      const c = project(HOME, 3); veil.at.value.set(c.x / size.w, 1 - c.y / size.h); veil.a.value = size.w / size.h; veil.r.value = ease(night) * (1.15 * Math.hypot(veil.a.value, 1.5) + 0.3);
      renderer.autoClear = false; renderer.render(duskScene, duskCam); renderer.autoClear = true;
    }
    const s = opts.sky.children as unknown as HTMLElement[]; s[1] && (s[1].style.opacity = String(ease(clamp(night * 1.4)))); for (const i of [0, 1]) if (s[i]) s[i]!.style.transform = `translateY(${horizon - skyAt[i]!}px)`; // the sky keeps to the horizon
    opts.onFrame(project, { night, p, horizon, from: skyAt, people: net ? people.map((n) => net!.at(n)) : [], places, spot: spot(), hub });
  }
  const wake = () => { restAt = performance.now() + REST_AFTER; kick(); };
  function tick(now: number) {
    raf = 0;
    if (dead || document.hidden) return;
    last = now;
    jobs.shift()?.(); // tiles are built one per frame, so the page never stalls
    const busy = moved || p !== goal || night !== nightGoal || lit !== litGoal, lively = !still && now < restAt;
    if (size.w > 1 && (busy || (lively && now - drawn > 31))) { // moving: every frame; traffic alone: 30 a second
      const since = Math.min(0.1, (now - (drawn || now)) / 1000);
      if (lively) for (const w of worlds) w.time.value += since;
      moved = false;
      step(since, now);
      if (ready) { paintSkies(); draw(now); }
      // Too slow for a while: less sharp first, then nothing that moves by itself.
      if (ready && drawn && !jobs.length) slow = now - drawn > 60 ? slow + 1 : Math.max(0, slow - 0.5);
      if (slow > 20) { slow = 0; if (density > 1) { density = Math.max(1, density - 0.5); renderer.setPixelRatio(density); resize(); } else still = true; }
      drawn = now;
    }
    if (busy || lively || jobs.length || moved) kick();
  }
  const kick = () => { if (!raf && !dead && !document.hidden) { const now = performance.now(); if (now - last > 200) last = drawn = now; raf = requestAnimationFrame(tick); } };

  for (const e of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'scroll', 'visibilitychange'] as const) document.addEventListener(e, wake, { passive: true, signal: stop.signal });

  const near = ({ name }: { name: string }) => { const [x, z] = tileCentre(name); return Math.hypot(x - HOME[0], z - HOME[1] - 40); };
  Promise.all(TILES.sort((a, b) => near(a) - near(b)).map(async ({ name, url }) => ({ name, at: tileCentre(name), t: await loadTile(url, stop.signal) }))).then((loaded) => {
    if (dead) return;
    tiles.push(...loaded);
    const first = nightGoal, other = 1 - first;
    const build = (i: number, n: number) => () => {
      const { t, at, name } = tiles[n]!, m = worlds[i]!.build(t, seed(name), models[1 - i]![n]);
      m.group.position.set(at[0], 0, at[1]);
      worlds[i]!.scene.add(m.group);
      worlds[i]!.shadowsChanged();
      models[i]![n] = m;
      moved = true;
    };
    tiles.forEach((_, n) => jobs.push(build(first, n)));
    jobs.push(findStreets, ...opts.people.map((_, i) => () => { trees[i] = net!.from(people[i]!); }), findPlaces, () => { ready = moved = true; draw(performance.now()); opts.onReady(); });
    tiles.forEach((_, n) => jobs.push(build(other, n)));
    kick();
  }).catch(fail);
  resize();
  wake();

  const ray = new THREE.Vector3();
  let dragAfter = 0;
  return {
    /** Where the page is scrolled to, in sections. */
    scroll(t: number, jump = false) { goal = t; if (jump) p = t; kick(); },
    set(s: { lit?: number; night?: boolean; gold?: boolean; chosen?: number | null; instant?: boolean }) {
      if (s.lit !== undefined) litGoal = s.lit; if (s.night !== undefined) nightGoal = s.night ? 1 : 0; if (s.gold !== undefined) gold = s.gold; if (s.chosen !== undefined) chosen = s.chosen;
      if (s.instant) { lit = litGoal; night = nightGoal; }
      moved = true; kick();
    },
    /** Moves a friend to the street nearest a point on screen. */
    drag(i: number, x: number, y: number, final: boolean) {
      const began = performance.now();
      if (!net || (!final && began < dragAfter)) return;
      pose(p, performance.now());
      ray.set((x / size.w) * 2 - 1, 1 - (y / size.h) * 2, 0.5).unproject(camera).sub(camera.position).normalize();
      if (ray.y > -0.01) return;
      const t = -camera.position.y / ray.y;
      this.put(i, camera.position.x + ray.x * t, camera.position.z + ray.z * t, final);
      dragAfter = performance.now() + (performance.now() - began) * 2; // a slow phone gets time to draw between steps
    },
    nudge(i: number, dx: number, dy: number) { if (!net) return; const [x, z] = net.at(people[i]!); this.put(i, x - dx * 9, z + dy * -9, true); },
    put(i: number, x: number, z: number, final: boolean) {
      if (!net) return;
      const n = net.snap(HOME[0] + clamp(x - HOME[0], -100, 100), HOME[1] + clamp(z - HOME[1], -85, 110));
      if (n < 0 || (n === people[i] && !final)) return;
      if (n !== people[i]) { people[i] = n; trees[i] = net.from(n); }
      solve(final);
    },
    setStill(v: boolean) { still = v; moved = true; wake(); },
    destroy() {
      dead = true; stop.abort(); cancelAnimationFrame(raf); sized.disconnect();
      rings.forEach((r) => r.dispose()); worlds.forEach((w) => w.dispose()); shot?.dispose(); renderer.dispose(); renderer.forceContextLoss(); canvas.remove(); opts.sky.replaceChildren();
    },
  };
}
