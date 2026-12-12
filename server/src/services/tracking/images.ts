/**
 * Pictures the tracking titles show through image fields (vMix SetImage), drawn once and kept in the assets folder,
 * which the vMix PC mirrors: the race progress bars, one PNG per team and per percent (at most 101 a team).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { AssetCtx } from '../assets.js';
import { getSetting } from '../../db/db.js';
import { joinVmixPath } from '../paths.js';
import { nationColours } from '../nationColours.js';

type Canvas = typeof import('@napi-rs/canvas');
let canvasMod: Canvas | null | undefined;
function canvas(): Canvas | null {
  if (canvasMod === undefined) { try { canvasMod = createRequire(import.meta.url)('@napi-rs/canvas') as Canvas; } catch { canvasMod = null; } }
  return canvasMod;
}

/** Size of a progress bar picture: the bar's box in the title (240 × 10 pt) at 2×. */
export const BAR = { w: 480, h: 20, start: 12, end: 470 };

/** The progress bar of a team filled to `pct` (0–100): a rounded line in the team's gradient, its end at the fill. */
export function drawProgressBar(colours: string[], pct: number): Buffer | null {
  const c = canvas();
  if (!c) return null;
  const cv = c.createCanvas(BAR.w, BAR.h);
  const g = cv.getContext('2d');
  const x0 = BAR.start, x1 = BAR.start + (BAR.end - BAR.start) * Math.max(0, Math.min(100, pct)) / 100;
  if (x1 - x0 < 1) return cv.toBuffer('image/png');
  // near-black stops vanish on the dark panel: leave them out when the team has other colours
  const dark = (h: string) => { const n = parseInt(h.slice(1), 16); return ((n >> 16) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11) < 40; };
  const bright = colours.filter((c) => !dark(c));
  const stops = bright.length ? bright : colours.length ? colours : ['#d8e1ef'];
  const grad = g.createLinearGradient(x0, 0, Math.max(x1, x0 + 1), 0);
  stops.forEach((col, i) => grad.addColorStop(stops.length === 1 ? 0 : i / (stops.length - 1), col));
  if (stops.length === 1) grad.addColorStop(1, stops[0]);
  g.strokeStyle = grad;
  g.lineWidth = 15;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(x0 + 7, BAR.h / 2);
  g.lineTo(Math.max(x0 + 7, x1 - 7), BAR.h / 2);
  g.stroke();
  return cv.toBuffer('image/png');
}

/**
 * The path vMix opens for a team's bar at `pct` (rounded to whole percent), drawing the file the first time.
 * '' when nothing can be drawn (no canvas) – the field is then left empty.
 */
export function progressBarPath(ctx: AssetCtx, code: string, pct: number): string {
  const p = Math.round(Math.max(0, Math.min(100, pct)));
  const safe = (code || 'XXX').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const rel = `Tracking/progress/${safe}/${safe}_${String(p).padStart(3, '0')}.png`;
  const abs = path.join(ctx.assetsDir, rel);
  if (!fs.existsSync(abs)) {
    const png = drawProgressBar(nationColours(ctx.db, safe), p);
    if (!png) return '';
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, png);
  }
  const root = getSetting(ctx.db, 'paths.vmixAssetsRoot');
  return root ? joinVmixPath(root, rel) : abs;
}

/** The position chart's picture: 430 × 300 pt at 2×, five mark columns (S … F) over four 75 pt rows. */
export const CHART = { w: 860, h: 600, cols: [39.6, 234, 429.2, 624, 818], row0: 84, pitch: 150 };

export interface ChartLine { code: string; ranks: (number | null)[] }

/** Lines of each boat's place at each mark (S, M1, G2, M3, F), in the team's gradient, a dot at each mark. */
export function drawPositionChart(lines: (ChartLine & { colours: string[] })[], marks: number): Buffer | null {
  const c = canvas();
  if (!c) return null;
  const cv = c.createCanvas(CHART.w, CHART.h);
  const g = cv.getContext('2d');
  const n = Math.max(2, marks);
  const xOf = (i: number) => CHART.cols[0] + (CHART.cols[CHART.cols.length - 1] - CHART.cols[0]) * (i / (n - 1));
  const yOf = (rank: number) => CHART.row0 + CHART.pitch * (rank - 1);
  for (const l of lines) {
    const pts = l.ranks.map((r, i) => (r ? { x: xOf(i), y: yOf(r) } : null)).filter((p): p is { x: number; y: number } => !!p);
    if (!pts.length) continue;
    const dark = (h: string) => { const v = parseInt(h.slice(1), 16); return ((v >> 16) * 0.3 + ((v >> 8) & 255) * 0.59 + (v & 255) * 0.11) < 40; };
    const cols = l.colours.filter((x) => !dark(x));
    const stops = cols.length ? cols : ['#d8e1ef'];
    const grad = g.createLinearGradient(xOf(0), 0, xOf(n - 1), 0);
    stops.forEach((col, i) => grad.addColorStop(stops.length === 1 ? 0 : i / (stops.length - 1), col));
    if (stops.length === 1) grad.addColorStop(1, stops[0]);
    g.strokeStyle = grad; g.fillStyle = grad; g.lineWidth = 7; g.lineJoin = 'round';
    g.beginPath();
    pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
    g.stroke();
    for (const p of pts) { g.beginPath(); g.arc(p.x, p.y, 13, 0, Math.PI * 2); g.fill(); }
  }
  return cv.toBuffer('image/png');
}

/** The chart's file for these places (drawn once per change of places; only the last few are kept). */
export function positionChartPath(ctx: AssetCtx, lines: ChartLine[], marks: number): string {
  const key = `${marks}|${lines.map((l) => `${l.code}:${l.ranks.map((r) => r ?? '-').join('')}`).join('|')}`;
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const rel = `Tracking/chart/chart_${h.toString(16).padStart(8, '0')}.png`;
  const abs = path.join(ctx.assetsDir, rel);
  if (!fs.existsSync(abs)) {
    const png = drawPositionChart(lines.map((l) => ({ ...l, colours: nationColours(ctx.db, l.code) })), marks);
    if (!png) return '';
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, png);
  }
  const root = getSetting(ctx.db, 'paths.vmixAssetsRoot');
  return root ? joinVmixPath(root, rel) : abs;
}

/** A picture from the titles' own artwork (server/fixtures/<dir>), copied once to the assets folder for vMix. */
function fixturePiecePath(ctx: AssetCtx, dir: string, sub: string, name: string): string {
  const safe = name.replace(/[^a-z0-9]/gi, '');
  const rel = `Tracking/${sub}/${safe}.png`;
  const abs = path.join(ctx.assetsDir, rel);
  if (!fs.existsSync(abs)) {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const src = [path.join(here, '..', '..', '..', 'fixtures', dir, `${safe}.png`), path.join(here, '..', '..', 'fixtures', dir, `${safe}.png`)].find((p) => fs.existsSync(p));
    if (!src) return '';
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.copyFileSync(src, abs);
  }
  const root = getSetting(ctx.db, 'paths.vmixAssetsRoot');
  return root ? joinVmixPath(root, rel) : abs;
}

/**
 * A piece of the split times board (strip1–4: a row's background, cap: the rounded bottom), from the title's own
 * artwork (fixtures/tracking-marks), copied to the assets folder for vMix. The board grows a row per boat.
 */
export function marksPiecePath(ctx: AssetCtx, name: string): string {
  return fixturePiecePath(ctx, 'tracking-marks', 'marks', name);
}

/** The start counter's time pill in green (fixtures/tracking-countdown/go.png): shown from the start on. */
export function countdownGoPath(ctx: AssetCtx): string {
  return fixturePiecePath(ctx, 'tracking-countdown', 'countdown', 'go');
}

/**
 * A piece of the knockout additions (fixtures/tracking-knockout): the cut line and its flash for the small boards, the
 * result and the detailed results (cut/glow + small/finish/results), the FINALIST tab (finalist) and the result's
 * pills (kogrand, kopetit). Copied once into assets: a changed piece goes into a new sub folder (knockout-v2…).
 */
export function knockoutPiecePath(ctx: AssetCtx, name: string): string {
  return fixturePiecePath(ctx, 'tracking-knockout', 'knockout-v1', name);
}
