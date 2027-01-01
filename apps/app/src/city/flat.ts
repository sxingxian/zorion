// The crew map for devices that can't draw the 3D city: the same streets, buildings, ring and markers, seen from above and
// drawn with the browser's ordinary 2D canvas, so it needs nothing of the graphics chip. The streets are painted once onto
// a picture a little larger than the screen; moving the map slides that picture, and a fresh one follows when it rests.
import { type Ground, type Overview, groundFor, singapore } from '@zorion/city/ground';
import { type Building, type CityTile, HALF, type Label, type Road, TILE, type XZ, tileCentre, tilesUnder } from '@zorion/city/tile';
import { type MapData, type Mark, framed, marks, reducedMotion, untangle } from '../mapmarks';
import type { Shot } from './map';

const LOOK = {
  light: { sea: '#bcd3f5', green: '#cfe2c6', town: '#eceaf2', built: '#dfdce8', edge: '#d6d3df', road: '#ffffff', main: '#ffffff', side: '#c4c0d1', shade: '#b3aec3', roof: '#f8f7fb', rim: '#d0ccdb', rail: '#b9b5c6', text: '#3c3946', halo: '#ffffff', ink: '#26252c', dim: '#ffffff' },
  dark: { sea: '#15244d', green: '#1a2e2b', town: '#1b1824', built: '#262130', edge: '#121019', road: '#4a4259', main: '#8a6488', side: '#2a2538', shade: '#211d2d', roof: '#3f3952', rim: '#5b5274', rail: '#4a4359', text: '#e6dff2', halo: '#13101b', ink: '#f5f5f7', dim: '#4a4555' },
} as const;
const CLOSEST = 11.5, FURTHEST = 0.1; // pixels to one unit (10 metres)
const STREETS_FROM = 0.9, PLAIN_FROM = 0.5; // further out than this (abroad, the second), the simple overview stands in for streets and buildings
const DETAIL_FROM = 2; // and from here on, every building
const MARGIN = 0.25; // how much the picture reaches past each edge of the screen
const MOST_TILES = 64;

export function createFlat(container: HTMLElement, first: Shot, opts: { dark: boolean; onMoved: (moved: boolean) => void }) {
  const look = opts.dark ? LOOK.dark : LOOK.light, still = reducedMotion(), stop = new AbortController();
  const style = getComputedStyle(container), accent = style.getPropertyValue('--accent').trim() || '#ffa6fc', family = style.fontFamily;
  let shot = first, data: MapData | null = first.map, ground: Ground = data ? groundFor(data) : singapore;
  let dead = false, touched = false;

  const canvas = document.createElement('canvas'), pins = document.createElement('div');
  canvas.className = 'city-canvas';
  canvas.style.touchAction = 'none';
  pins.className = 'city-pins';
  container.append(canvas, pins);
  const pen = canvas.getContext('2d')!, picture = document.createElement('canvas'), ink = picture.getContext('2d')!;
  const density = Math.min(window.devicePixelRatio || 1, 2), size = { w: 1, h: 1 };

  // ---------- where we're looking ----------
  interface Eye { x: number; z: number; s: number; fx: number; fy: number } // the spot at (fx, fy) on screen, and the scale
  const eye: Eye = { x: 0, z: 0, s: 5, fx: 0, fy: 0 };
  let painted: Eye | null = null, glide: { from: Eye; to: Eye; t: number } | null = null;
  const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
  function aim(): Eye {
    const { room } = shot, label = data?.dest?.kind === 'place' ? 52 : 0, w = room.w, h = room.h - label;
    const to = { ...eye, fx: room.x + w / 2, fy: room.y + label + h / 2 }, points = data ? framed(data).map(([a, b]) => ground.toXZ(a, b)) : [];
    if (!points.length) return to;
    const xs = points.map((p) => p[0]), zs = points.map((p) => p[1]), [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    const up = Math.min(38, h * 0.15), down = Math.min(66, h * 0.27); // a marker's name hangs below it, and the map's credit lies along the bottom
    const fit = Math.min((w - 2 * Math.min(64, w * 0.14)) / Math.max(0.1, x1 - x0), (h - up - down) / Math.max(0.1, z1 - z0));
    return { ...to, fy: to.fy + (up - down) / 2, x: (x0 + x1) / 2, z: (z0 + z1) / 2, s: clamp(fit, FURTHEST, points.length > 1 ? CLOSEST : 7) };
  }
  const setTouched = (v: boolean) => { if (v !== touched) { touched = v; opts.onMoved(v); } };
  function go(smooth: boolean) {
    setTouched(false);
    const to = aim();
    if (smooth && !still) glide = { from: { ...eye }, to, t: 0 }; else { glide = null; Object.assign(eye, to); }
    kick();
  }

  // ---------- the streets ----------
  const tiles = new Map<string, CityTile | null>(); // by detail and name; null while it's on its way, or didn't come
  const plain = () => !ground.sg && eye.s < DETAIL_FROM, key = (name: string, less = plain()) => (less ? `~${name}` : name);
  let around: Overview | null = null, wanted: string[] = [], loading = 0, opened = false, due = 0, timer = 0, lean = false, asked = '';
  function lay() {
    const mine = ground, current = () => !dead && mine === ground;
    tiles.clear();
    around = painted = null;
    wanted = [];
    opened = false;
    mine.open().then(() => { if (current()) { opened = true; repaint(0); } }).catch(() => {}); // the crew's map still works on plain ground
    asked = '';
  }
  /** The country around. Abroad it costs a few large files, so only once someone zooms out that far. */
  function widen() {
    const which = ground.sg ? 'all' : eye.s > PLAIN_FROM * 1.1 ? asked : eye.s > 0.22 ? 'closer' : 'all';
    if (which === asked) return;
    const mine = ground;
    asked = which;
    mine.overview(stop.signal, which === 'closer').then((o) => { if (!dead && mine === ground && asked === which) { around = o; repaint(0); } }).catch(() => {});
  }
  function choose() {
    widen();
    if (!opened || eye.s < (ground.sg ? STREETS_FROM : PLAIN_FROM)) { wanted = []; return; }
    const reach: XZ[] = [], [w, h] = [size.w / eye.s, size.h / eye.s], [x0, z0] = [eye.x - eye.fx / eye.s, eye.z - eye.fy / eye.s];
    for (let x = x0; ; x += TILE * 0.9) { for (let z = z0; ; z += TILE * 0.9) { reach.push([Math.min(x, x0 + w), Math.min(z, z0 + h)]); if (z > z0 + h) break; } if (x > x0 + w) break; }
    wanted = tilesUnder(reach, [eye.x, eye.z], ground, MOST_TILES);
    if (tiles.size > 120) for (const k of tiles.keys()) if (!wanted.includes(k.replace('~', ''))) tiles.delete(k);
    pump();
  }
  function pump() {
    for (const name of wanted) {
      if (loading >= 6) return;
      const mine = ground, less = plain(), k = key(name);
      if (tiles.has(k)) continue;
      tiles.set(k, null);
      loading++;
      mine.load(name, stop.signal, less).then((t) => { if (mine === ground && !dead) { tiles.set(k, t); repaint(160); } }).catch(() => {}).finally(() => { loading--; if (!dead) pump(); });
    }
  }
  /** Paints a fresh picture soon; several reasons at once make one picture. */
  function repaint(wait: number) {
    const at = performance.now() + wait;
    if (timer && at >= due) return;
    clearTimeout(timer);
    due = at;
    timer = window.setTimeout(() => { timer = 0; if (!dead) { paint(); kick(); } }, wait);
  }

  function paint() {
    if (size.w < 2) return;
    choose();
    const began = performance.now(), [mx, my] = [size.w * MARGIN, size.h * MARGIN], [w, h] = [size.w + 2 * mx, size.h + 2 * my], g = ink, s = eye.s;
    picture.width = Math.round(w * density);
    picture.height = Math.round(h * density);
    g.setTransform(density, 0, 0, density, 0, 0);
    g.lineJoin = g.lineCap = 'round';
    const [dx, dz] = [eye.fx + mx - eye.x * s, eye.fy + my - eye.z * s];
    // Everything below is drawn from `o`, where the shape's own (0, 0) lies.
    const line = (p: readonly XZ[], o: XZ, up = 0) => { for (let i = 0; i < p.length; i++) { const x = (p[i]![0] + o[0]) * s + dx, y = (p[i]![1] + o[1]) * s + dz - up; if (i) g.lineTo(x, y); else g.moveTo(x, y); } };
    const seen = (p: readonly XZ[], o: XZ, more: number) => { let [a, b, c, d] = [Infinity, Infinity, -Infinity, -Infinity]; for (const q of p) { a = Math.min(a, q[0]); c = Math.max(c, q[0]); b = Math.min(b, q[1]); d = Math.max(d, q[1]); } return (c + o[0]) * s + dx > -more && (a + o[0]) * s + dx < w + more && (d + o[1]) * s + dz > -more && (b + o[1]) * s + dz < h + more; };
    const fill = (shapes: XZ[][][], o: XZ, color: string) => { g.fillStyle = color; for (const rings of shapes) { if (!seen(rings[0]!, o, 2)) continue; g.beginPath(); for (const p of rings) { line(p, o); g.closePath(); } g.fill('evenodd'); } };
    const O: XZ = [0, 0], here = wanted.flatMap((name) => { const t = tiles.get(key(name)) ?? tiles.get(key(name, !plain())); return t ? [{ t, o: tileCentre(name) }] : []; });
    const roads = here.flatMap(({ t, o }) => t.roads.flatMap((r) => (seen(r.p, o, 12) ? [{ r, o }] : []))).sort((a, b) => a.r.w - b.r.w);
    const stroke = (list: Array<{ r: Road; o: XZ }>, color: string, width: (w: number) => number) => {
      g.strokeStyle = color;
      for (let i = 0; i < list.length;) { // streets of one width are one stroke, which is far quicker
        const { w: same } = list[i]!.r;
        g.lineWidth = width(same);
        g.beginPath();
        for (; i < list.length && list[i]!.r.w === same; i++) line(list[i]!.r.p, list[i]!.o);
        g.stroke();
      }
    };

    // sea and land; in Singapore there's town wherever there are streets, and the rest of the land is green
    const far = (around?.roads ?? []).filter((r) => seen(r.p, O, 6)).sort((a, b) => a.w - b.w).map((r) => ({ r, o: O }));
    g.fillStyle = ground.sg ? look.sea : look.town;
    g.fillRect(0, 0, w, h);
    if (ground.sg) {
      const wide = (v: number) => () => Math.max(3, v * s);
      fill(around?.land ?? [], O, look.green);
      if (around?.land) { g.save(); g.beginPath(); for (const p of around.land.flat()) { line(p, O); g.closePath(); } g.clip('evenodd'); stroke(far, look.town, wide(60)); g.restore(); }
      g.save();
      g.fillStyle = look.sea;
      for (const { o } of here) g.fillRect((o[0] - TILE / 2) * s + dx, (o[1] - TILE / 2) * s + dz, TILE * s, TILE * s);
      g.beginPath();
      for (const { t, o } of here) for (const rings of t.land) for (const p of rings) { line(p, o); g.closePath(); }
      g.clip('evenodd');
      g.fillStyle = look.green;
      g.fillRect(0, 0, w, h);
      stroke(roads.filter(({ r }) => r.w < 1.1), look.town, wide(7.8));
      g.fillStyle = g.strokeStyle = look.town;
      g.lineWidth = wide(3.4)();
      g.beginPath();
      for (const { t, o } of here) for (const b of t.buildings) if (seen(b.p, o, 20)) { line(b.p, o); g.closePath(); }
      g.fill();
      g.stroke();
      g.restore();
    } else {
      if (around?.town.length) { g.fillStyle = look.built; g.beginPath(); for (const p of around.town.flat()) if (seen(p, O, 2)) { line(p, O); g.closePath(); } g.fill('nonzero'); }
      fill(around?.green ?? [], O, look.green);
      fill(around?.water ?? [], O, look.sea);
      g.fillStyle = look.town;
      for (const { o } of here) g.fillRect((o[0] - TILE / 2) * s + dx - 0.5, (o[1] - TILE / 2) * s + dz - 0.5, TILE * s + 1, TILE * s + 1);
      for (const { t, o } of here) fill(t.more!.green, o, look.green);
      for (const { t, o } of here) fill(t.more!.water, o, look.sea);
      g.strokeStyle = look.rail;
      g.lineWidth = Math.max(0.8, 0.16 * s);
      for (const { t, o } of here) for (const p of t.more!.rails) if (seen(p, o, 2)) { g.beginPath(); line(p, o); g.stroke(); }
    }

    // streets: a faint edge, then the street; by night the big ones glow
    const width = (v: number) => Math.max(v < 0.5 ? 0.7 : v < 0.8 ? 1.3 : 2.1, v * s * (s < 3.5 ? 1.5 : 1.15));
    const big = roads.filter(({ r }) => r.w >= 0.8);
    if (!here.length) { stroke(far, look.edge, (v) => (v > 1.1 ? 3.6 : 2.4)); stroke(far, look.main, (v) => (v > 1.1 ? 2.4 : 1.3)); }
    if (opts.dark) {
      g.globalCompositeOperation = 'lighter';
      for (const [grow, alpha] of [[24, 0.05], [11, 0.09]] as const) stroke(here.length ? big : far, `rgba(255,150,205,${alpha})`, (v) => (here.length ? width(v) : 2) + grow * Math.min(1, s / 6));
      g.globalCompositeOperation = 'source-over';
    }
    stroke(roads, look.edge, (v) => width(v) + 1.6);
    stroke(roads.filter(({ r }) => r.w < 0.8), look.road, width);
    stroke(big, look.main, width);

    // buildings stand up a little: two-tone sides and a roof, the nearest last
    const list: Array<{ b: Building; o: XZ; z: number }> = [];
    if (!lean || s > 2.6) for (const { t, o } of here) for (const b of t.buildings) if (b.kind !== 4 && seen(b.p, o, 50)) list.push({ b, o, z: o[1] + b.p.reduce((m, q) => Math.max(m, q[1]), -Infinity) });
    list.sort((a, b) => a.z - b.z);
    for (const { b, o } of list) {
      const up = Math.min(46, Math.max(s > 2.5 ? 1.5 : 0.8, b.h * s * 0.42)), low = Math.min(up, b.base * s * 0.42), n = b.p.length;
      if (s > 1.6) for (let i = 0; i < n; i++) {
        const [a, e] = [b.p[i]!, b.p[(i + 1) % n]!];
        g.fillStyle = Math.abs(e[0] - a[0]) > Math.abs(e[1] - a[1]) ? look.side : look.shade;
        g.beginPath();
        g.moveTo((a[0] + o[0]) * s + dx, (a[1] + o[1]) * s + dz - low);
        g.lineTo((e[0] + o[0]) * s + dx, (e[1] + o[1]) * s + dz - low);
        g.lineTo((e[0] + o[0]) * s + dx, (e[1] + o[1]) * s + dz - up);
        g.lineTo((a[0] + o[0]) * s + dx, (a[1] + o[1]) * s + dz - up);
        g.fill();
      }
      g.fillStyle = look.roof;
      g.beginPath();
      line(b.p, o, up);
      g.closePath();
      g.fill();
      if (s < 3) continue;
      const r = opts.dark && b.h > 1.2 ? Math.abs(Math.sin((b.p[0]![0] + o[0]) * 129 + (b.p[0]![1] + o[1]) * 782) * 43758.5) % 1 : 0;
      g.strokeStyle = r > 0.8 ? 'rgba(255,206,140,.55)' : r > 0.45 ? 'rgba(255,166,252,.34)' : look.rim; // some are lit
      g.lineWidth = r > 0.45 ? 1 : 0.7;
      g.stroke();
    }

    label(here, [dx, dz], w, h);
    painted = { ...eye };
    if (performance.now() - began > 450) lean = true; // a slow device leaves small buildings out
  }

  /** Street names along their streets, the biggest streets first, never on top of each other. */
  function label(here: Array<{ t: CityTile; o: XZ }>, [dx, dz]: XZ, w: number, h: number) {
    const g = ink, s = eye.s, least = s > 5.5 ? 5 : s > 2.2 ? 4 : s > STREETS_FROM ? 3 : 1, all: Array<{ l: Label; x: number; y: number }> = [];
    const add = (l: Label, o: XZ) => { const x = (l.at[0] + o[0]) * s + dx, y = (l.at[1] + o[1]) * s + dz; if (l.rank <= least && x > 0 && y > 0 && x < w && y < h) all.push({ l, x, y }); };
    for (const l of (ground.sg || !here.length ? around?.labels : undefined) ?? []) add(l, [0, 0]);
    for (const { t, o } of here) for (const l of t.more?.labels ?? []) add(l, o);
    all.sort((a, b) => a.l.rank - b.l.rank || b.l.room - a.l.room);
    g.font = `600 11px ${family}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const taken: Array<[number, number, number, number]> = [], said = new Map<string, XZ[]>();
    for (const { l, x, y } of all) {
      if (taken.length >= 40) break;
      const near = said.get(l.name) ?? [];
      if (near.some(([a, b]) => Math.hypot(a - x, b - y) < 260)) continue;
      const long = g.measureText(l.name).width, turn = Math.abs(l.turn) > Math.PI / 2 ? l.turn - Math.sign(l.turn) * Math.PI : l.turn;
      if (l.room * s < long * 0.5) continue;
      const bw = Math.abs(Math.cos(turn)) * long + 14, bh = Math.abs(Math.sin(turn)) * long + 16;
      if (taken.some(([a, b, c, d]) => Math.abs(a - x) < (c + bw) / 2 && Math.abs(b - y) < (d + bh) / 2)) continue;
      taken.push([x, y, bw, bh]);
      said.set(l.name, [...near, [x, y]]);
      g.save();
      g.translate(x, y);
      g.rotate(turn);
      g.lineWidth = 3.5;
      g.strokeStyle = look.halo;
      g.strokeText(l.name, 0, 0);
      g.fillStyle = look.text;
      g.fillText(l.name, 0, 0);
      g.restore();
    }
  }

  // ---------- the crew, over the streets ----------
  let shown: Mark[] = [];
  const placed = () => { for (const m of shown) if (m.place) m.el.classList.toggle('on', shot.picks.includes(m.place)); };
  function markers() {
    shown.forEach((m) => m.el.remove());
    shown = data ? marks(data) : [];
    pins.append(...shown.map((m) => m.el));
    placed();
  }
  function crew(g: CanvasRenderingContext2D, at: (lng: number, lat: number) => XZ) {
    if (!data) return;
    const path = (p: [number, number][]) => { g.beginPath(); p.forEach(([a, b], i) => { const [x, y] = at(a, b); if (i) g.lineTo(x, y); else g.moveTo(x, y); }); };
    g.lineJoin = g.lineCap = 'round';
    for (const p of data.people) {
      if (p.kind !== 'rough') continue;
      g.beginPath();
      g.arc(...at(p.lng, p.lat), (data.roughRadius / 10) * eye.s, 0, 7);
      g.fillStyle = opts.dark ? 'rgba(245,245,247,.1)' : 'rgba(38,37,44,.09)';
      g.fill();
      g.setLineDash([5, 6]);
      g.lineWidth = 2;
      g.strokeStyle = opts.dark ? 'rgba(245,245,247,.6)' : 'rgba(38,37,44,.5)';
      g.stroke();
      g.setLineDash([]);
    }
    for (const r of [...data.routes].sort((a, b) => Number(a.kind === 'you') - Number(b.kind === 'you'))) { // yours on top
      if (r.line.length < 2) continue;
      const you = r.kind === 'you';
      path(r.line);
      g.lineWidth = you ? 9 : 6.5;
      g.strokeStyle = you || opts.dark ? '#0b0b0d' : '#ffffff';
      g.stroke();
      g.lineWidth = you ? 5 : 3;
      g.strokeStyle = you ? accent : look.ink;
      g.stroke();
    }
    const hub = data.dest?.kind === 'place' ? data.dest : data.middle;
    if (!hub) return;
    const [x, y] = at(hub.lng, hub.lat), n = Math.max(1, shot.people), gap = n > 1 ? Math.min(0.16, 1.6 / n) : 0;
    g.lineCap = 'butt';
    for (const edge of [true, false]) for (let i = 0; i < n; i++) { // the ring, lying flat: one part for each person
      const [a, b] = [i, i + 1].map((k) => -Math.PI / 2 + (k / n) * 2 * Math.PI) as [number, number], more = edge ? 0.05 : 0;
      g.beginPath();
      g.arc(x, y, 30, a + gap / 2 - more, b - gap / 2 + more);
      g.lineWidth = edge ? 15 : 10;
      g.strokeStyle = edge ? (opts.dark ? '#0b0b0d' : look.ink) : i < shot.lit ? accent : look.dim;
      g.stroke();
    }
  }

  // ---------- drawing ----------
  let raf = 0, before = 0;
  const kick = () => { if (!raf && !dead) { before = performance.now(); raf = requestAnimationFrame(frame); } };
  function frame(now: number) {
    raf = 0;
    if (dead) return;
    if (glide) {
      glide.t = Math.min(1, glide.t + Math.min(0.05, (now - before) / 1000) / 0.45);
      const { from, to, t } = glide, e = 1 - (1 - t) ** 3;
      Object.assign(eye, { x: from.x + (to.x - from.x) * e, z: from.z + (to.z - from.z) * e, s: from.s * (to.s / from.s) ** e, fx: from.fx + (to.fx - from.fx) * e, fy: from.fy + (to.fy - from.fy) * e });
      if (t === 1) glide = null;
      before = now;
    }
    const g = pen, sx = (x: number) => (x - eye.x) * eye.s + eye.fx, sy = (z: number) => (z - eye.z) * eye.s + eye.fy;
    g.setTransform(density, 0, 0, density, 0, 0);
    g.fillStyle = look.town;
    g.fillRect(0, 0, size.w, size.h);
    const same = painted && painted.x === eye.x && painted.z === eye.z && painted.s === eye.s && painted.fx === eye.fx && painted.fy === eye.fy;
    if (painted) {
      const k = eye.s / painted.s, [x, y] = [sx(painted.x) - (painted.fx + size.w * MARGIN) * k, sy(painted.z) - (painted.fy + size.h * MARGIN) * k], [w, h] = [size.w * (1 + 2 * MARGIN) * k, size.h * (1 + 2 * MARGIN) * k];
      g.drawImage(picture, x, y, w, h);
      if (!same && !glide) repaint(x > 0 || y > 0 || x + w < size.w || y + h < size.h ? 60 : 180);
    } else repaint(0);
    const at = (lng: number, lat: number): XZ => { const [x, z] = ground.toXZ(lng, lat); return [sx(x), sy(z)]; };
    crew(g, at);
    untangle(shown, (m) => at(m.lng, m.lat));
    for (const m of shown) { const [x, y] = at(m.lng, m.lat); m.el.style.transform = `translate(${x}px, ${y}px) translate(-50%, ${m.anchor === 'bottom' ? '-100%' : '-50%'})`; }
    if (glide) kick(); else if (painted && !same) repaint(180);
  }

  // ---------- moving it by hand: one finger slides, two fingers or the wheel zoom ----------
  const fingers = new Map<number, XZ>();
  const middle = (): [XZ, number] => { const p = [...fingers.values()], x = p.reduce((a, q) => a + q[0], 0) / p.length, y = p.reduce((a, q) => a + q[1], 0) / p.length; return [[x, y], p.length > 1 ? Math.hypot(p[0]![0] - p[1]![0], p[0]![1] - p[1]![1]) : 0]; };
  const spot = (e: MouseEvent): XZ => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  /** Zooms by `k` and slides, keeping the point that was under `a` under `b`. */
  function shift(a: XZ, b: XZ, k: number) {
    glide = null;
    const x = eye.x + (a[0] - eye.fx) / eye.s, z = eye.z + (a[1] - eye.fy) / eye.s;
    eye.s = clamp(eye.s * k, FURTHEST, CLOSEST * 1.6);
    eye.x = clamp(x - (b[0] - eye.fx) / eye.s, -HALF.x, HALF.x);
    eye.z = clamp(z - (b[1] - eye.fy) / eye.s, -HALF.z, HALF.z);
    setTouched(true);
    kick();
  }
  const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void) => canvas.addEventListener(type, fn, { signal: stop.signal, passive: false });
  on('pointerdown', (e) => { if (data) { fingers.set(e.pointerId, spot(e)); canvas.setPointerCapture(e.pointerId); } });
  on('pointermove', (e) => {
    if (!fingers.has(e.pointerId)) return;
    const [a, d] = middle();
    fingers.set(e.pointerId, spot(e));
    const [b, l] = middle();
    shift(a, b, d && l ? l / d : 1);
  });
  for (const end of ['pointerup', 'pointercancel'] as const) on(end, (e) => { fingers.delete(e.pointerId); });
  on('wheel', (e) => { if (!data) return; e.preventDefault(); const p = spot(e); shift(p, p, Math.exp(-clamp(e.deltaY, -120, 120) * (e.ctrlKey ? 0.01 : 0.003))); });

  function resize() {
    const [w, h] = [container.clientWidth, container.clientHeight];
    if (!w || !h || (w === size.w && h === size.h)) return;
    Object.assign(size, { w, h });
    canvas.width = Math.round(w * density);
    canvas.height = Math.round(h * density);
    painted = null;
  }
  const sized = new ResizeObserver(() => { resize(); if (!touched) go(false); kick(); });
  sized.observe(container);
  resize();
  markers();
  lay();
  go(false);
  document.fonts?.load(`600 11px ${family}`).then(() => { if (!dead) repaint(0); }).catch(() => {});

  return {
    show(next: Shot) {
      const was = shot, old = data;
      shot = next;
      data = next.map;
      const at = data ? groundFor(data) : ground, moved = at !== ground;
      if (moved) { ground = at; lay(); }
      if (data !== old) markers(); else placed();
      const [a, b] = [was.room, next.room], shifted = Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.w - b.w) + Math.abs(a.h - b.h) > 8;
      if (data !== old || (shifted && !touched)) go(!moved && !!old); else kick();
    },
    recentre() { go(true); },
    destroy() {
      dead = true;
      stop.abort();
      clearTimeout(timer);
      cancelAnimationFrame(raf);
      sized.disconnect();
      canvas.remove();
      pins.remove();
    },
  };
}
