// Sharing a confirmed plan: plain-text details plus a picture of the plan, drawn on a canvas in the
// browser. Nothing leaves the device until the person picks where to share it.
import { ART, ICONS } from '@zorion/core';

export interface Plan {
  name: string;
  when: string;
  place?: { name: string; address?: string | null; lat?: number; lng?: number } | null;
  food?: { name: string; icon?: string } | null;
  going: number;
  link: string;
  gold: boolean;
}

const INK = '#0b0b0d';
const SNOW = '#f5f5f7';
const MUTED = '#a4a4ae';
const CARD = '#1a1a1e';
const DISPLAY = "'Bricolage Grotesque Variable', 'Rubik Variable', system-ui, sans-serif";
const BODY = "'Rubik Variable', system-ui, sans-serif";

export function mapUrl(p: Plan['place']): string | null {
  if (!p) return null;
  const q = p.lat != null && p.lng != null ? `${p.lat},${p.lng}` : [p.name, p.address].filter(Boolean).join(', ');
  return q ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}` : null;
}

export function planText(p: Plan): string {
  const lines = [`${p.name} is on`, `When: ${p.when}`];
  if (p.place) lines.push(`Where: ${p.place.name}${p.place.address ? `, ${p.place.address}` : ''}`);
  if (p.food) lines.push(`Food: ${p.food.name}`);
  lines.push(`Going: ${p.going}`);
  const map = mapUrl(p.place);
  if (map) lines.push(`Map: ${map}`);
  lines.push(`Plan: ${p.link}`);
  return lines.join('\n');
}

const svgImage = (inner: string, viewBox: string, color: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" color="${color}">${inner}</svg>`)}`;
  });

/** Breaks text into at most `max` lines that fit `width`, ending the last with "…" if it runs over. */
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number, max: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (ctx.measureText(next).width <= width || !line) line = next;
    else { lines.push(line); line = w; }
  }
  if (line) lines.push(line);
  if (lines.length <= max) return lines;
  const kept = lines.slice(0, max);
  let last = kept[max - 1]!;
  while (last && ctx.measureText(`${last}…`).width > width) last = last.slice(0, -1);
  kept[max - 1] = `${last.trimEnd()}…`;
  return kept;
}

/** A 1080×1350 picture of the plan (fits chats and stories). */
export async function planImage(p: Plan): Promise<Blob | null> {
  const W = 1080, H = 1350, X = 84;
  const accent = p.gold ? '#f5c242' : '#ffa6fc';
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  await Promise.all([document.fonts.load(`700 96px ${DISPLAY}`), document.fonts.load(`500 40px ${BODY}`), document.fonts.load(`700 40px ${BODY}`)]).catch(() => {});

  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, W, H);
  // Soft glow in the corner, in the theme colour.
  const glow = ctx.createRadialGradient(W - 120, 140, 20, W - 120, 140, 620);
  glow.addColorStop(0, `${accent}55`);
  glow.addColorStop(1, `${accent}00`);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // Brand row.
  const pig = await svgImage(p.gold ? ART.headStarRim! : ART.headChefRim!, '-6 -14 132 126', SNOW).catch(() => null);
  if (pig) ctx.drawImage(pig, X - 6, 72, 92, 88);
  ctx.fillStyle = SNOW;
  ctx.font = `700 44px ${DISPLAY}`;
  ctx.textBaseline = 'middle';
  ctx.fillText('Zorion', X + 100, 118);

  // Big pig.
  const big = await svgImage(p.gold ? ART.headStarRim! : ART.headChefRim!, '-6 -14 132 126', SNOW).catch(() => null);
  if (big) ctx.drawImage(big, W - X - 250, 200, 250, 238);

  // "It's on" pill and the meetup's name (shrinks to stay within two lines).
  ctx.font = `700 40px ${BODY}`;
  ctx.textBaseline = 'middle';
  const pill = "It's on";
  const pw = ctx.measureText(pill).width + 56;
  ctx.fillStyle = accent;
  ctx.beginPath(); ctx.roundRect(X, 250, pw, 72, 36); ctx.fill();
  ctx.fillStyle = INK;
  ctx.fillText(pill, X + 28, 287);

  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = SNOW;
  const titleW = W - 2 * X - 270;
  let size = 112;
  let title: string[] = [];
  for (size of [112, 96, 80, 68]) {
    ctx.font = `700 ${size}px ${DISPLAY}`;
    title = wrap(ctx, p.name, titleW, 9);
    if (title.length <= 2) break;
  }
  ctx.font = `700 ${size}px ${DISPLAY}`;
  title = wrap(ctx, p.name, titleW, 2);
  const lh = Math.round(size * 1.04);
  title.forEach((t, i) => ctx.fillText(t, X, 340 + size + i * lh));
  const y = Math.max(520, 340 + size + (title.length - 1) * lh + 64);

  // Detail card: When, Where, then Food and Going side by side.
  const inner = W - 2 * X - 96;
  const left = X + 48;
  type Cell = { label: string; main: string[]; sub: string[]; icon?: string };
  const cell = (label: string, value: string, width: number, icon?: string, sub?: string): Cell => {
    ctx.font = `700 44px ${BODY}`;
    const main = wrap(ctx, value, width - (icon ? 64 : 0), 2);
    ctx.font = `400 34px ${BODY}`;
    return { label, main, sub: sub ? wrap(ctx, sub, width, 2) : [], icon };
  };
  const tall = (c: Cell) => 34 + c.main.length * 54 + c.sub.length * 44;
  const rows: Cell[][] = [[cell('When', p.when, inner)]];
  if (p.place) rows.push([cell('Where', p.place.name, inner, undefined, p.place.address ?? undefined)]);
  const half = (inner - 48) / 2;
  const goingText = `${p.going} ${p.going === 1 ? 'person' : 'people'}`;
  rows.push(p.food ? [cell('Food', p.food.name, half, p.food.icon), cell('Going', goingText, half)] : [cell('Going', goingText, inner)]);
  const heights = rows.map((r) => Math.max(...r.map(tall)));
  const gap = 56;
  const cardH = 48 + heights.reduce((s, h) => s + h, 0) + gap * (rows.length - 1) + 44;
  ctx.fillStyle = CARD;
  ctx.beginPath(); ctx.roundRect(X, y, W - 2 * X, cardH, 40); ctx.fill();

  let ry = y + 48;
  for (const [i, row] of rows.entries()) {
    if (i > 0) { ctx.fillStyle = '#33333b'; ctx.fillRect(left, ry - gap / 2, inner, 2); }
    for (const [j, c] of row.entries()) {
      const cx = left + j * (half + 48);
      ctx.fillStyle = MUTED; ctx.font = `500 30px ${BODY}`;
      ctx.fillText(c.label.toUpperCase(), cx, ry + 24);
      let tx = cx;
      if (c.icon && ICONS[c.icon]) {
        const ic = await svgImage(ICONS[c.icon]!, '0 0 24 24', accent).catch(() => null);
        if (ic) ctx.drawImage(ic, tx, ry + 46, 48, 48);
        tx += 64;
      }
      ctx.fillStyle = SNOW; ctx.font = `700 44px ${BODY}`;
      c.main.forEach((t, k) => ctx.fillText(t, tx, ry + 34 + 50 + k * 54));
      ctx.fillStyle = MUTED; ctx.font = `400 34px ${BODY}`;
      c.sub.forEach((t, k) => ctx.fillText(t, cx, ry + 34 + c.main.length * 54 + 40 + k * 44));
    }
    ry += heights[i]! + gap;
  }

  // Footer.
  ctx.fillStyle = MUTED; ctx.font = `500 32px ${BODY}`;
  ctx.fillText('Plan and map in the link', X, H - 64);
  ctx.fillStyle = accent; ctx.font = `700 32px ${DISPLAY}`;
  const brand = 'Good fortune, fair walk.';
  ctx.fillText(brand, W - X - ctx.measureText(brand).width, H - 64);

  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
}

/** Opens the share sheet with the text and the picture where the device can share files. Returns false if nothing could be shared. */
export async function sharePlan(p: Plan): Promise<'shared' | 'cancelled' | 'unsupported'> {
  const text = planText(p);
  if (!navigator.share) return 'unsupported';
  try {
    const blob = await planImage(p).catch(() => null);
    const file = blob ? new File([blob], `${p.name.replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '') || 'plan'}.png`, { type: 'image/png' }) : null;
    if (file && navigator.canShare?.({ files: [file], text })) await navigator.share({ title: p.name, text, files: [file] });
    else await navigator.share({ title: p.name, text });
    return 'shared';
  } catch (e) {
    return (e as Error)?.name === 'AbortError' ? 'cancelled' : 'unsupported';
  }
}
