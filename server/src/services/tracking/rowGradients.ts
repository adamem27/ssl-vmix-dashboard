/**
 * The rows of the tracking boards (the large ones: result + points, race results, race stats, position chart; the small
 * ones: leaderboards, projected results, timing at mark) in their teams'
 * gradients, as the PNG generator draws them (version 1 of the team's gradient; the team's colours when it has none
 * yet): one picture per team and board, shown through the image fields ROWBG 1–4 under each row.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AssetCtx } from '../assets.js';
import { getSetting } from '../../db/db.js';
import { encodePng } from '../png.js';
import { joinVmixPath } from '../paths.js';
import { nationColours } from '../nationColours.js';
import { Gradient, gradientVersions, renderElement } from '../generator/render.js';

/** A row's box on each board (pt, from finals-broadcast_ssl26_v2.pdf p27, p28, p54; rows 75 pt apart from y 405.5).
 * The chart's row leaves a gap where the white F pill of the background shows through. */
export const ROW_BARS = {
  finish: { x: 495, w: 930.25, h: 75, hole: null as [number, number] | null },
  results: { x: 322.25, w: 1275.75, h: 75, hole: null as [number, number] | null },
  chart: { x: 395, w: 1130.25, h: 75, hole: [1426.75, 1471.98] as [number, number] | null },
  // the small boards (leaderboards, timing at mark: the panel's inside, rows 40 px) and the wider projected board
  small: { x: 97, w: 288, h: 40, hole: null as [number, number] | null },
  // the projected board with 1–4 race columns (ssl_trk_projected_1…_4, a column 34 px); the row runs on over the
  // light pill of the race being sailed (Adam): its number turns white on the gradient
  proj1: { x: 97, w: 387 - 3 * 34, h: 40, hole: null as [number, number] | null },
  proj2: { x: 97, w: 387 - 2 * 34, h: 40, hole: null as [number, number] | null },
  proj3: { x: 97, w: 387 - 34, h: 40, hole: null as [number, number] | null },
  proj4: { x: 97, w: 387, h: 40, hole: null as [number, number] | null },
} as const;
export type RowBarKind = keyof typeof ROW_BARS;
export const ROW_H = 75;
const SCALE = 2;

/** The team's gradient: version 1 from the PNG generator, else one made from its colours; null when it has none. */
export function teamGradient(db: AssetCtx['db'], code: string): Gradient | null {
  try {
    const row = db.prepare('SELECT g.spec FROM gen_gradients g JOIN teams t ON t.id = g.team_id WHERE upper(t.code) = ? AND g.variant = 1').get(code.toUpperCase()) as { spec: string } | undefined;
    if (row) return JSON.parse(row.spec) as Gradient;
  } catch { /* no generator tables */ }
  const cols = nationColours(db, code);
  return cols.length ? gradientVersions(cols)[0] : null;
}

export function drawRowGradient(kind: RowBarKind, g: Gradient): Buffer {
  const bar = ROW_BARS[kind];
  const W = Math.round(bar.w * SCALE), H = bar.h * SCALE;
  const r = renderElement({ width: W, height: H, radius: 0, opacity: 100, flip: false, angleOffset: 0, strokeWidth: 0, strokeColor: '#000000', strokeGradient: false, strokeAngle: 0, strokeOpacity: 0, pattern: false, patternOpacity: 0, patternScale: 100 }, g);
  const hole = bar.hole ? bar.hole.map((v) => (v - bar.x) * SCALE) : null;
  return encodePng(W, H, (x, y) => {
    const o = (y * W + x) * 4;
    if (hole && x >= hole[0] && x < hole[1]) return [0, 0, 0, 0];
    return [r.data[o], r.data[o + 1], r.data[o + 2], r.data[o + 3]];
  });
}

/** The row picture of a team for a board ('' when the team has no colours: the dark row shows). */
export function rowGradientPath(ctx: AssetCtx, kind: RowBarKind, code: string): string {
  if (!code) return '';
  const g = teamGradient(ctx.db, code);
  if (!g) return '';
  const key = crypto.createHash('sha1').update(`${kind}|${JSON.stringify(g)}`).digest('hex').slice(0, 10);
  const rel = `Tracking/rows/${code.toUpperCase().replace(/[^A-Z0-9]/g, '')}_${kind}_${key}.png`;
  const abs = path.join(ctx.assetsDir, rel);
  if (!fs.existsSync(abs)) {
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, drawRowGradient(kind, g));
  }
  const root = getSetting(ctx.db, 'paths.vmixAssetsRoot');
  return root ? joinVmixPath(root, rel) : abs;
}
