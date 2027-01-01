import type { CityTile, XZ } from '@zorion/city/tile';
/** The streets as a walkable network, so a route follows real roads wherever a pin is dropped. */
export function streets(tiles: Array<{ at: XZ; t: CityTile }>) {
  const id = new Map<string, number>(), xs: number[] = [], zs: number[] = [], to: number[][] = [], len: number[][] = [];
  const node = (x: number, z: number) => { const k = `${Math.round(x * 4)},${Math.round(z * 4)}`; let n = id.get(k); if (n === undefined) { n = xs.length; id.set(k, n); xs.push(x); zs.push(z); to.push([]); len.push([]); } return n; };
  const link = (a: number, b: number, k = 1) => { if (a === b) return; const d = Math.hypot(xs[a]! - xs[b]!, zs[a]! - zs[b]!) * k; to[a]!.push(b); len[a]!.push(d); to[b]!.push(a); len[b]!.push(d); };
  for (const { at, t } of tiles) for (const r of t.roads) {
    if (r.w >= 1.3) continue;
    let prev = -1;
    r.p.forEach(([x, z], i) => { // long stretches get extra stops, so crossings and pins have somewhere to join
      const [X, Z] = [x + at[0], z + at[1]];
      if (i) { const [a, b] = [xs[prev]!, zs[prev]!], n = Math.ceil(Math.hypot(X - a, Z - b) / 2.5); for (let s = 1; s < n; s++) { const m = node(a + ((X - a) * s) / n, b + ((Z - b) * s) / n); link(prev, m); prev = m; } }
      const n = node(X, Z); if (i) link(prev, n); prev = n;
    });
  }
  // Join stops that nearly touch: streets meet there even where the map's points don't.
  const cell = new Map<string, number[]>(), C = 1.5;
  xs.forEach((x, i) => { const k = `${Math.floor(x / C)},${Math.floor(zs[i]! / C)}`; (cell.get(k) ?? cell.set(k, []).get(k)!).push(i); });
  const near = (x: number, z: number, r: number) => { const out: number[] = [], [a, b, n] = [Math.floor(x / C), Math.floor(z / C), Math.ceil(r / C)]; for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) for (const k of cell.get(`${a + i},${b + j}`) ?? []) if (Math.hypot(xs[k]! - x, zs[k]! - z) <= r) out.push(k); return out; };
  xs.forEach((x, i) => { for (const k of near(x, zs[i]!, 1.35)) if (k > i) link(i, k, 1.1); });
  // Only the largest connected part counts.
  const part = new Int32Array(xs.length).fill(-1); let best = 0, size = 0;
  for (let i = 0, c = 0; i < xs.length; i++) { if (part[i]! >= 0) continue; const s = [i]; part[i] = c; let n = 0; while (s.length) { const a = s.pop()!; n++; for (const b of to[a]!) if (part[b]! < 0) { part[b] = c; s.push(b); } } if (n > size) { size = n; best = c; } c++; }
  const snap = (x: number, z: number) => { for (const r of [4, 12, 40, 120]) { let b = -1, d = 1e9; for (const k of near(x, z, r)) if (part[k] === best) { const e = Math.hypot(xs[k]! - x, zs[k]! - z); if (e < d) { d = e; b = k; } } if (b >= 0) return b; } return -1; };
  /** Walks outward from one point to everywhere; then `path` reads off the way back from anyone. */
  const from = (start: number) => {
    const dist = new Float64Array(xs.length).fill(Infinity), via = new Int32Array(xs.length).fill(-1), heap: Array<[number, number]> = [[0, start]]; dist[start] = 0;
    while (heap.length) {
      const top = heap[0]!, last = heap.pop()!;
      if (heap.length) { heap[0] = last; for (let i = 0; ;) { let m = i * 2 + 1; if (m >= heap.length) break; if (m + 1 < heap.length && heap[m + 1]![0] < heap[m]![0]) m++; if (heap[m]![0] >= heap[i]![0]) break; [heap[i], heap[m]] = [heap[m]!, heap[i]!]; i = m; } }
      const [d, a] = top; if (d > dist[a]!) continue;
      to[a]!.forEach((b, k) => { const e = d + len[a]![k]!; if (e < dist[b]!) { dist[b] = e; via[b] = a; heap.push([e, b]); for (let i = heap.length - 1; i;) { const p = (i - 1) >> 1; if (heap[p]![0] <= heap[i]![0]) break; [heap[i], heap[p]] = [heap[p]!, heap[i]!]; i = p; } } });
    }
    return { dist, path: (n: number): XZ[] => { const out: XZ[] = []; for (let a = n; a >= 0; a = via[a]!) out.push([xs[a]!, zs[a]!]); return out; } };
  };
  return { snap, from, at: (n: number): XZ => [xs[n]!, zs[n]!], count: xs.length, share: size / xs.length };
}
