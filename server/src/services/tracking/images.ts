/**
 * Pictures the tracking titles show through image fields (vMix SetImage), drawn once and kept in the assets folder,
 * which the vMix PC mirrors: the race progress bars, one PNG per team and per percent (at most 101 a team).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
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
