/**
 * The long sponsor bar under the large tracking boards (result + points, race results, race stats, position chart):
 * the logos uploaded in the TRACKING GFX tab, spread evenly left and right of the SSL emblem in the middle, drawn as
 * one transparent picture the size of the bar and shown through the titles' image field SPONSORS.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { PNG } from 'pngjs';
import { AssetCtx } from '../assets.js';
import { getSetting } from '../../db/db.js';
import { badRequest } from '../errors.js';
import { normalizeLogo, trimBox } from '../logo.js';
import { joinVmixPath } from '../paths.js';

type Canvas = typeof import('@napi-rs/canvas');
let canvasMod: Canvas | null | undefined;
function canvas(): Canvas | null {
  if (canvasMod === undefined) { try { canvasMod = createRequire(import.meta.url)('@napi-rs/canvas') as Canvas; } catch { canvasMod = null; } }
  return canvasMod;
}

/**
 * The bars as designed (pt; the picture is drawn at 2×): the bar's box, and the two zones the logos share, left and
 * right of the emblem. With the design's two logos a side, each sits in the middle of its half of a zone, exactly
 * where the PDF has its SPONSOR placeholders.
 */
export const SPONSOR_BARS = {
  /** position chart (p54) */
  wide: { x: 395, y: 742.9, w: 1130, h: 65, zones: [[435, 875], [1045, 1485]] as [number, number][] },
  /** race results, race stats (p28): as wide as their panel, 322–1598 (Adam, 8 Dec; the PDF's bar was the chart's) */
  full: { x: 322, y: 742.9, w: 1276, h: 65, zones: [[362, 875], [1045, 1558]] as [number, number][] },
  /** result + points (p27) */
  narrow: { x: 495, y: 742.9, w: 930, h: 65, zones: [[517.5, 891.5], [1028.5, 1402.5]] as [number, number][] },
} as const;
export type SponsorBarKind = keyof typeof SPONSOR_BARS;
const SCALE = 2;
/** a logo's size on the bar (pt): the same visual weight for every logo (a wordmark like the design's SPONSOR about
 * 136 × 20, as drawn), never taller or wider than this. A stacked or square logo (emblem over its name) may be up to 48
 * tall on the 65 bar: at 36 it came out visibly smaller than the wordmarks beside it (Adam, 10 Dec). */
const LOGO_SIDE = 52, MAX_H = 48, MAX_W = 170;
/** a logo's size by hand (% of its automatic size), from the TRACKING GFX tab */
export const SCALE_MIN = 50, SCALE_MAX = 200;
/** how much a logo's ink density counts: a light, open logo (thin lines, a lot of space inside its box) is drawn larger
 * than a solid one of the same box, so they look the same size (0 = box area only) */
const DENSITY_WEIGHT = 0.5;

const dirOf = (ctx: AssetCtx) => path.join(ctx.assetsDir, 'Tracking', 'sponsors');
const SAFE = /^[a-z0-9_-]+\.png$/i;

/** An uploaded logo: its background cleared, trimmed and stored (PNG); returns its file name. */
export function saveSponsorLogo(ctx: AssetCtx, buf: Buffer): string {
  const png = normalizeLogo(buf);
  const name = `logo_${crypto.createHash('sha1').update(png).digest('hex').slice(0, 12)}.png`;
  fs.mkdirSync(dirOf(ctx), { recursive: true });
  fs.writeFileSync(path.join(dirOf(ctx), name), png);
  return name;
}
export function sponsorLogoFile(ctx: AssetCtx, name: string): string {
  if (!SAFE.test(name)) throw badRequest('Bad logo name.');
  return path.join(dirOf(ctx), name);
}

/** Where each logo goes on the bar: centres spread evenly over the zones, the left one taking the odd one. */
export function sponsorSlots(kind: SponsorBarKind, n: number): { cx: number; maxW: number }[] {
  const bar = SPONSOR_BARS[kind];
  const left = Math.ceil(n / 2), right = n - left;
  const out: { cx: number; maxW: number }[] = [];
  for (const [[a, b], m] of [[bar.zones[0], left], [bar.zones[1], right]] as const) {
    const step = (b - a) / Math.max(1, m);
    for (let i = 0; i < m; i++) out.push({ cx: a + step * (i + 0.5), maxW: Math.min(MAX_W, step * 0.86) });
  }
  return out;
}

/** The share of a logo's trimmed box that is ink (0–1). */
function inkDensity(png: PNG, box: { x0: number; y0: number; w: number; h: number }): number {
  let a = 0;
  for (let y = box.y0; y < box.y0 + box.h; y++) for (let x = box.x0; x < box.x0 + box.w; x++) a += png.data[(y * png.width + x) * 4 + 3];
  return Math.max(0.02, a / 255 / Math.max(1, box.w * box.h));
}

/** The bar's picture with these logos (stored files, in order) and their sizes by hand (%, 100 = automatic); a fully
 * transparent bar when there are none. */
export function drawSponsorBar(kind: SponsorBarKind, logos: Buffer[], scales: number[] = []): Buffer | null {
  const c = canvas();
  if (!c) return null;
  const bar = SPONSOR_BARS[kind];
  const cv = c.createCanvas(Math.round(bar.w * SCALE), Math.round(bar.h * SCALE));
  const g = cv.getContext('2d');
  g.imageSmoothingQuality = 'high';
  const slots = sponsorSlots(kind, logos.length);
  const items = logos.map((buf) => {
    const png = PNG.sync.read(buf);
    const box = trimBox({ width: png.width, height: png.height, data: new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.length) });
    return { png, box, density: inkDensity(png, box) };
  });
  const meanDensity = items.reduce((a, x) => a + x.density, 0) / Math.max(1, items.length);
  items.forEach(({ png, box, density }, i) => {
    const hand = Math.max(SCALE_MIN, Math.min(SCALE_MAX, scales[i] ?? 100)) / 100;
    const weight = Math.pow(meanDensity / density, DENSITY_WEIGHT / 2);
    // by hand a logo may grow past the automatic limits, up to the bar's height less a margin and its slot's width
    const maxH = hand > 1 ? Math.max(MAX_H, Math.min(bar.h - 9, MAX_H * hand)) : MAX_H;
    const s = Math.min((LOGO_SIDE * weight * hand) / Math.sqrt(box.w * box.h), maxH / box.h, slots[i].maxW / box.w);
    const w = box.w * s, h = box.h * s;
    // the logo through a canvas of its own (drawn at once; an Image from a buffer may decode later)
    const src = c.createCanvas(png.width, png.height);
    const id = src.getContext('2d').createImageData(png.width, png.height);
    id.data.set(png.data);
    src.getContext('2d').putImageData(id, 0, 0);
    const dx = (slots[i].cx - bar.x - w / 2) * SCALE, dy = (bar.h / 2 - h / 2) * SCALE;
    g.drawImage(src, box.x0, box.y0, box.w, box.h, dx, dy, w * SCALE, h * SCALE);
  });
  return cv.toBuffer('image/png');
}

/** The bar's file for these logos (drawn once per list and bar; vMix reads it from the assets folder). */
export function sponsorBarPath(ctx: AssetCtx, kind: SponsorBarKind, names: string[], scale: Record<string, number> = {}): string {
  const key = crypto.createHash('sha1').update(`v2|${kind}|${names.map((n) => `${n}@${scale[n] ?? 100}`).join(',')}`).digest('hex').slice(0, 12);
  const rel = `Tracking/sponsors/bar_${kind}_${key}.png`;
  const abs = path.join(ctx.assetsDir, rel);
  if (!fs.existsSync(abs)) {
    const logos: Buffer[] = [], scales: number[] = [];
    for (const n of names) { try { logos.push(fs.readFileSync(sponsorLogoFile(ctx, n))); scales.push(scale[n] ?? 100); } catch { /* removed from disk: left out */ } }
    const png = drawSponsorBar(kind, logos, scales);
    if (!png) return '';
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, png);
  }
  const root = getSetting(ctx.db, 'paths.vmixAssetsRoot');
  return root ? joinVmixPath(root, rel) : abs;
}
