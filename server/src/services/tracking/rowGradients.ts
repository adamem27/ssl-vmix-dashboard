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
import { createTemplate, getStrokeGradient, listTemplates, outputRel, plannedJobs, updateTemplate, Job, Template } from '../generator/generator.js';

/** A row's box on each board (px; the large boards from finals-broadcast_ssl26_v2.pdf p27, p28, p54, rows 75 apart from
 * y 405.5). The chart's row leaves a gap where the white F pill of the background shows through. */
export const ROW_BARS = {
  finish: { x: 495, w: 930.25, h: 75, hole: null as [number, number] | null },
  results: { x: 322.25, w: 1275.75, h: 75, hole: null as [number, number] | null },
  chart: { x: 395, w: 1130.25, h: 75, hole: [1426.75, 1471.98] as [number, number] | null },
  // the small boards (leaderboards, timing at mark): rows 40 px, the field 289 px from x 97 (the PNG generator's Bar
  // small); the panel's inside ends at x 385, where its right edge is (measured on the titles' backgrounds), so the
  // bar's last column stays clear and the edge shows on every row (Adam, 9 Dec: the bars covered the frame)
  small: { x: 97, w: 289, h: 40, hole: [385, 386] as [number, number] | null },
  // the projected board with 2–4 race columns (ssl_trk_projected_2…_4, a column 34 px); the row runs on under the
  // light pill of the race being sailed (the pill is over the rows since the v6 titles)
  proj1: { x: 97, w: 387 - 3 * 34, h: 40, hole: null as [number, number] | null },
  proj2: { x: 97, w: 387 - 2 * 34, h: 40, hole: null as [number, number] | null },
  proj3: { x: 97, w: 387 - 34, h: 40, hole: null as [number, number] | null },
  proj4: { x: 97, w: 387, h: 40, hole: null as [number, number] | null },
} as const;
export type RowBarKind = keyof typeof ROW_BARS;
export const ROW_H = 75;

/** the PNG generator's element (its file name) each board's rows were made of before the tracking bars (TRACKING_BARS) */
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

/**
 * The tracking boards' bars as elements of the PNG generator of their own, one per row size (Adam, 8 Dec: every bar
 * from the generator, the bars with the waves of Provisional overall, new ones where the size differs). They are made
 * from the generator's results bar (bar_results, the bars of Provisional overall): its gradient version, waves, stroke
 * and the rest, at the row's size, square corners (the rows sit edge to edge) and the waves scaled with the height.
 * Kept in step with it (syncTrackingBars): a change to the results bar changes these too.
 */
export const TRACKING_BARS: Record<Exclude<RowBarKind, 'proj1'>, { fileName: string; name: string }> = {
  small: { fileName: 'trk_bar_small', name: 'Tracking bar small' },
  proj2: { fileName: 'trk_bar_proj2', name: 'Tracking bar projected 2 races' },
  proj3: { fileName: 'trk_bar_proj3', name: 'Tracking bar projected 3 races' },
  proj4: { fileName: 'trk_bar_proj4', name: 'Tracking bar projected 4 races' },
  finish: { fileName: 'trk_bar_finish', name: 'Tracking bar result + points' },
  results: { fileName: 'trk_bar_results', name: 'Tracking bar race results' },
  chart: { fileName: 'trk_bar_chart', name: 'Tracking bar position chart' },
};

/** the generator's element the tracking bars are made from: the results bar of Provisional overall (bar_results), else
 * one named like it */
function barSource(list: Template[]): Template | null {
  const own = new Set(Object.values(TRACKING_BARS).map((b) => b.fileName));
  const cand = list.filter((t) => !own.has(t.fileName.toLowerCase()));
  return cand.find((t) => t.fileName.toLowerCase() === 'bar_results')
    ?? cand.find((t) => /result|overall/i.test(t.fileName) && /bar/i.test(t.fileName))
    ?? cand.find((t) => /result|overall/i.test(t.fileName)) ?? null;
}

/** what a tracking bar's element is: the source's settings at the row's size */
function barSpec(src: Template, kind: keyof typeof TRACKING_BARS) {
  const { id: _i, sort: _s, name: _n, fileName: _f, ...own } = src;
  const bar = ROW_BARS[kind];
  const h = bar.h;
  return {
    ...own, name: TRACKING_BARS[kind].name, fileName: TRACKING_BARS[kind].fileName,
    width: Math.round(bar.w), height: h, radius: 0, corner: 'round' as const, cutX: 0, cutY: 0, notch: undefined, padBottom: undefined,
    scope: 'teams' as const, enabled: true,
    patternScale: Math.max(5, Math.round(own.patternScale * (h / Math.max(1, own.height)) * 10) / 10),
  };
}

/** The tracking bars in the PNG generator made or brought in step with the results bar; nothing without one. */
export function syncTrackingBars(db: AssetCtx['db']): boolean {
  let list: Template[];
  try { list = listTemplates(db); } catch { return false; }
  const src = barSource(list);
  if (!src) return false;
  let changed = false;
  for (const kind of Object.keys(TRACKING_BARS) as (keyof typeof TRACKING_BARS)[]) {
    const want = barSpec(src, kind);
    const have = list.find((t) => t.fileName.toLowerCase() === want.fileName);
    if (!have) { createTemplate(db, want); changed = true; continue; }
    const { id: _i, sort: _s, ...cur } = have;
    const norm = (o: object) => JSON.stringify(Object.entries(o).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b)));
    if (norm(cur) !== norm({ ...cur, ...want })) { updateTemplate(db, have.id, want); changed = true; }
  }
  return changed;
}

/** the element a board's rows are made of: its tracking bar when the generator has it, else the older element */
function elementOf(kind: RowBarKind, list: Job[]): string {
  const trk = kind !== 'proj1' ? TRACKING_BARS[kind].fileName : null;
  return trk && list.some((j) => j.rel.toLowerCase().endsWith(`_${trk}.png`)) ? trk : ROW_ELEMENT[kind];
}

/**
 * The last row of a small board (row 4): its bottom corners follow the inside of the panel's rounded frame, so the bar
 * never pokes out over it (Adam, 8 and 9 Dec). Measured on the titles' backgrounds (the panel's fill, inside its edge
 * lines): from x 97 to 385, the corners' circles 24.2 px round from y 309.0; one pixel deeper, as the title's last row is
 * (41 px).
 */
/** the small boards' panel colour (#131313, 80 % opaque on the titles): what a solid row picture is drawn on */
export const PANEL = [19, 19, 19] as const;

export const LAST_ROW = { h: 41, r: 24.2, cy: 309.0 - 277 } as const;
const lastKinds = new Set<RowBarKind>(['small', 'proj1', 'proj2', 'proj3', 'proj4']);

/** A row picture: the element `spec` drawn at the row's size in `g` (the chart's gap cut out; the last row of a small
 * board with the panel's rounded corners). */
export function drawRowGradient(kind: RowBarKind, g: Gradient, spec: ElementSpec = PLAIN, stroke: Gradient | null = null, last = false, solid = false): Buffer {
  const bar = ROW_BARS[kind];
  const W = Math.round(bar.w), H = last ? LAST_ROW.h : bar.h;
  const r = renderElement({ ...spec, width: W, height: H }, g, 1, spec.strokeGradient && spec.strokeWidth > 0 ? stroke : null);
  const hole = bar.hole ? bar.hole.map((v) => Math.round(v - bar.x)) : null;
  // where the panel's inside ends on the right (a hole at the row's end is the frame's edge)
  const right = hole && hole[1] >= W ? hole[0] : W;
  const { r: R, cy } = LAST_ROW;
  const corner = (x: number, y: number) => {
    if (!last) return 1;
    const px = x + 0.5, py = y + 0.5;
    if (py <= cy) return 1;
    const cx = px < R ? R : px > right - R ? right - R : null;
    if (cx === null) return 1;
    return Math.max(0, Math.min(1, R - Math.hypot(px - cx, py - cy) + 0.5));
  };
  return encodePng(W, H, (x, y) => {
    const o = (y * W + x) * 4;
    if (hole && x >= hole[0] && x < hole[1]) return [0, 0, 0, 0];
    const m = corner(x, y);
    if (!solid) return [r.data[o], r.data[o + 1], r.data[o + 2], Math.round(r.data[o + 3] * m)];
    // solid: the bar over the panel's colour, nothing of what is under it shows through
    const a = r.data[o + 3] / 255;
    return [0, 1, 2].map((i) => Math.round(r.data[o + i] * a + PANEL[i] * (1 - a))).concat(Math.round(255 * m)) as [number, number, number, number];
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
    // the tracking bars made or brought in step with the results bar first (a change counts as a change of the db)
    if (syncTrackingBars(ctx.db)) n = (ctx.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n;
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

/** The row picture of a team for a board ('' when the team has no colours: the dark row shows). `last`: row 4 of a
 * small board, its bottom corners rounded like the panel's (drawn by the dashboard from the same element). `solid`: on
 * the panel's colour, not see-through (the bar that wipes in over another on a change of places). */
export function rowGradientPath(ctx: AssetCtx, kind: RowBarKind, code: string, last = false, solid = false): string {
  if (!code) return '';
  const bar = ROW_BARS[kind];
  const lastRow = last && lastKinds.has(kind);
  const { jobs, written } = generatorJobs(ctx);
  const el = elementOf(kind, jobs);
  const job = jobs.find((j) => j.code.toUpperCase() === code.toUpperCase() && j.rel === outputRel(j.code, el));
  // the generator's own file when it is the row's size and up to date
  if (job && !bar.hole && !lastRow && !solid && job.spec.width === Math.round(bar.w) && job.spec.height === bar.h && written.get(job.rel) === job.hash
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
  const key = crypto.createHash('sha1').update(JSON.stringify([kind, bar, spec, g, stroke, lastRow ? LAST_ROW : null, solid ? PANEL : null, 4])).digest('hex').slice(0, 10);
  const rel = `Tracking/rows/${code.toUpperCase().replace(/[^A-Z0-9]/g, '')}_${kind}${lastRow ? '_last' : ''}${solid ? '_solid' : ''}_${key}.png`;
  const abs = path.join(ctx.assetsDir, rel);
  if (!fs.existsSync(abs)) {
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, drawRowGradient(kind, g, spec, stroke, lastRow, solid));
  }
  return vmixPath(ctx, rel);
}
