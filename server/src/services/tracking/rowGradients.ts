/**
 * The rows of the tracking boards (the large ones: result + points, race results, race stats, position chart; the small
 * ones: leaderboards, projected results, timing at mark) in their teams' colours, made of the PNG generator's elements
 * (Adam, 7 Dec): Bar small on the small boards, Bar on the result board, Bar long on the others. Where a board's row is
 * the element's own size (the small boards' 289 × 40 is Bar small's) the generator's own file goes in as it is;
 * elsewhere the generator's renderer draws the element (its gradient version, waves, stroke and the rest of its
 * settings) at the row's size. A team the generator has no gradient for gets one from its colours. One picture per
 * team and board, shown through the image fields ROWBG 1–4 under each row.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AssetCtx } from '../assets.js';
import { getSetting } from '../../db/db.js';
import { encodePng } from '../png.js';
import { joinVmixPath } from '../paths.js';
import { nationColours } from '../nationColours.js';
import { ElementSpec, Gradient, gradientVersions, renderElement } from '../generator/render.js';
import { getStrokeGradient, listTemplates, outputRel, plannedJobs, Job } from '../generator/generator.js';

/** A row's box on each board (px; the large boards from finals-broadcast_ssl26_v2.pdf p27, p28, p54, rows 75 apart from
 * y 405.5). The chart's row leaves a gap where the white F pill of the background shows through. */
export const ROW_BARS = {
  finish: { x: 495, w: 930.25, h: 75, hole: null as [number, number] | null },
  results: { x: 322.25, w: 1275.75, h: 75, hole: null as [number, number] | null },
  chart: { x: 395, w: 1130.25, h: 75, hole: [1426.75, 1471.98] as [number, number] | null },
  // the small boards (leaderboards, timing at mark): the panel's inside between its 1 px edges at x 96 and 386, rows
  // 40 px = the PNG generator's Bar small (289 × 40) as it is
  small: { x: 97, w: 289, h: 40, hole: null as [number, number] | null },
  // the projected board with 1–4 race columns (ssl_trk_projected_1…_4, a column 34 px); the row runs on over the
  // light pill of the race being sailed (Adam): its number turns white on the gradient
  proj1: { x: 97, w: 387 - 3 * 34, h: 40, hole: null as [number, number] | null },
  proj2: { x: 97, w: 387 - 2 * 34, h: 40, hole: null as [number, number] | null },
  proj3: { x: 97, w: 387 - 34, h: 40, hole: null as [number, number] | null },
  proj4: { x: 97, w: 387, h: 40, hole: null as [number, number] | null },
} as const;
export type RowBarKind = keyof typeof ROW_BARS;
export const ROW_H = 75;

/** the PNG generator's element (its file name) each board's rows are made of */
export const ROW_ELEMENT: Record<RowBarKind, string> = {
  finish: 'bar', results: 'bar_long', chart: 'bar_long', small: 'bar_small', proj1: 'bar_small', proj2: 'bar_small', proj3: 'bar_small', proj4: 'bar_small',
};
const PLAIN: ElementSpec = { width: 1, height: 1, radius: 0, opacity: 100, flip: false, angleOffset: 0, strokeWidth: 0, strokeColor: '#000000', strokeGradient: false, strokeAngle: 0, strokeOpacity: 0, pattern: false, patternOpacity: 0, patternScale: 100 };

/** The team's colours when the generator has no gradient for it: version 1 from the generator, else from its colours. */
export function teamGradient(db: AssetCtx['db'], code: string): Gradient | null {
  try {
    const row = db.prepare('SELECT g.spec FROM gen_gradients g JOIN teams t ON t.id = g.team_id WHERE upper(t.code) = ? AND g.variant = 1').get(code.toUpperCase()) as { spec: string } | undefined;
    if (row) return JSON.parse(row.spec) as Gradient;
  } catch { /* no generator tables */ }
  const cols = nationColours(db, code);
  return cols.length ? gradientVersions(cols)[0] : null;
}

/** A row picture: the element `spec` drawn at the row's size in `g` (the chart's gap cut out). */
export function drawRowGradient(kind: RowBarKind, g: Gradient, spec: ElementSpec = PLAIN, stroke: Gradient | null = null): Buffer {
  const bar = ROW_BARS[kind];
  const W = Math.round(bar.w), H = bar.h;
  const r = renderElement({ ...spec, width: W, height: H }, g, 1, spec.strokeGradient && spec.strokeWidth > 0 ? stroke : null);
  const hole = bar.hole ? bar.hole.map((v) => Math.round(v - bar.x)) : null;
  return encodePng(W, H, (x, y) => {
    const o = (y * W + x) * 4;
    if (hole && x >= hole[0] && x < hole[1]) return [0, 0, 0, 0];
    return [r.data[o], r.data[o + 1], r.data[o + 2], r.data[o + 3]];
  });
}

// the generator's jobs (every element of every team, with what goes into its pixels), read again when the db changes
let jobsMemo: { db: unknown; n: number; jobs: Job[]; written: Map<string, string> } | null = null;
function generatorJobs(ctx: AssetCtx) {
  let n = -1;
  try { n = (ctx.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n; } catch { /* closed */ }
  if (jobsMemo && jobsMemo.db === ctx.db && jobsMemo.n === n) return jobsMemo;
  let jobs: Job[] = [], written = new Map<string, string>();
  try {
    jobs = plannedJobs(ctx);
    written = new Map((ctx.db.prepare('SELECT rel_path, hash FROM gen_outputs').all() as { rel_path: string; hash: string }[]).map((r) => [r.rel_path, r.hash]));
  } catch { /* no generator tables */ }
  jobsMemo = { db: ctx.db, n, jobs, written };
  return jobsMemo;
}

const vmixPath = (ctx: AssetCtx, rel: string) => {
  const root = getSetting(ctx.db, 'paths.vmixAssetsRoot');
  return root ? joinVmixPath(root, rel) : path.join(ctx.assetsDir, ...rel.split('/'));
};

/** The row picture of a team for a board ('' when the team has no colours: the dark row shows). */
export function rowGradientPath(ctx: AssetCtx, kind: RowBarKind, code: string): string {
  if (!code) return '';
  const bar = ROW_BARS[kind];
  const el = ROW_ELEMENT[kind];
  const { jobs, written } = generatorJobs(ctx);
  const job = jobs.find((j) => j.code.toUpperCase() === code.toUpperCase() && j.rel === outputRel(j.code, el));
  // the generator's own file when it is the row's size and up to date
  if (job && !bar.hole && job.spec.width === Math.round(bar.w) && job.spec.height === bar.h && written.get(job.rel) === job.hash
    && fs.existsSync(path.join(ctx.assetsDir, ...job.rel.split('/')))) return vmixPath(ctx, job.rel);
  // else the element drawn at the row's size (the team's gradient from its colours when the generator has none)
  let spec: ElementSpec = PLAIN, g: Gradient | null = job?.gradient ?? null;
  if (job) spec = job.spec;
  else {
    try {
      const t = listTemplates(ctx.db).find((x) => x.fileName === el);
      if (t) { const { id: _i, sort: _s, name: _n, fileName: _f, enabled: _e, variant: _v, ...own } = t; spec = own; }
    } catch { /* no generator tables */ }
    g = teamGradient(ctx.db, code);
  }
  if (!g) return '';
  let stroke: Gradient | null = null;
  try { stroke = spec.strokeGradient && spec.strokeWidth > 0 ? getStrokeGradient(ctx.db) : null; } catch { /* no generator tables */ }
  const key = crypto.createHash('sha1').update(JSON.stringify([kind, bar, spec, g, stroke, 2])).digest('hex').slice(0, 10);
  const rel = `Tracking/rows/${code.toUpperCase().replace(/[^A-Z0-9]/g, '')}_${kind}_${key}.png`;
  const abs = path.join(ctx.assetsDir, rel);
  if (!fs.existsSync(abs)) {
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, drawRowGradient(kind, g, spec, stroke));
  }
  return vmixPath(ctx, rel);
}
