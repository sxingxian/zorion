// Makes vector tiles for tests, in the same layout OpenFreeMap serves.
import { PbfWriter } from 'pbf';
export interface Shape { type: 2 | 3; rings: Array<Array<[number, number]>>; is?: Record<string, string | number | boolean> }
export function vectorTile(layers: Record<string, Shape[]>): Uint8Array {
  const out = new PbfWriter();
  for (const [name, shapes] of Object.entries(layers)) out.writeMessage(3, (_, w) => {
    const keys: string[] = [], values: Array<string | number | boolean> = [], index = <T>(list: T[], v: T) => { const i = list.indexOf(v); return i < 0 ? list.push(v) - 1 : i; };
    w.writeVarintField(15, 2);
    w.writeStringField(1, name);
    for (const s of shapes) w.writeMessage(2, (_s, f) => {
      f.writePackedVarint(2, Object.entries(s.is ?? {}).flatMap(([k, v]) => [index(keys, k), index(values, v)]));
      f.writeVarintField(3, s.type);
      const g: number[] = [], zig = (n: number) => ((n << 1) ^ (n >> 31)) >>> 0;
      let [x, y] = [0, 0];
      for (const ring of s.rings) {
        ring.forEach(([a, b], i) => { if (i < 2) g.push(i ? ((ring.length - 1) << 3) | 2 : (1 << 3) | 1); g.push(zig(a - x), zig(b - y)); [x, y] = [a, b]; });
        if (s.type === 3) g.push((1 << 3) | 7);
      }
      f.writePackedVarint(4, g);
    }, s);
    for (const k of keys) w.writeStringField(3, k);
    for (const v of values) w.writeMessage(4, (x, f) => { if (typeof x === 'string') f.writeStringField(1, x); else if (typeof x === 'boolean') f.writeBooleanField(7, x); else f.writeDoubleField(3, x); }, v);
    w.writeVarintField(5, 4096);
  }, null);
  return out.finish();
}
