/**
 * The race of TRACKING GFX as sheets for the HTML graphics: the same race, delay, places and group as the tracking
 * titles have. Column names are the contract with the graphics made in the editor.
 */
import { board, clockFields, fieldsFor, legInfo, raceNumber, type FieldContext } from './fields.js';
import type { FeedSnapshot } from './feed.js';

export interface LiveSheet { name: string; columns: string[]; rows: Record<string, string>[] }
export const TRACKING_SHEETS = {
  board: { name: 'Tracking board', columns: ['Place', 'Code', 'Team', 'Flag', 'Ranking', 'Gap', 'Speed', 'Projected', 'Finished', 'Status'] },
  race: { name: 'Tracking race', columns: ['Race', 'Race no', 'Group', 'Phase', 'Start', 'Clock label', 'Final time', 'Leg', 'Legs', 'Next mark', 'Distance', 'Wind'] },
  projected: { name: 'Tracking projected', columns: ['Place', 'Code', 'Team', 'Flag', 'Points', 'Projected', 'Move'] },
} as const;
export const isTrackingSheet = (n: string | undefined) => Object.values(TRACKING_SHEETS).some((s) => s.name === n);

/** `lag`: how far the graphics' race time is behind this computer's clock (the delay, a replay's shift), ms. */
export function trackingSheets(s: FeedSnapshot, ctx: FieldContext, lag: number): LiveSheet[] {
  const f = fieldsFor('trk_points', s, ctx) ?? new Map<string, string>();
  const t = (k: string) => (f.get(`${k}.Text`) ?? '').trim(), src = (k: string) => f.get(`${k}.Source`) ?? '';
  const many = (first: string, row: (k: number) => Record<string, string>) => { const out: Record<string, string>[] = []; for (let k = 1; t(`${first} ${k}`); k++) out.push(row(k)); return out; };
  const rows = board(s, ctx), lead = rows[0]?.roster ? [] : rows;
  const li = legInfo(s, lead, ctx.wind, ctx.tackAngles);
  const start = Date.parse(s.race?.startTime ?? ''), going = s.phase === 'racing';
  const clock = clockFields(s, ctx);
  return [
    { ...TRACKING_SHEETS.board, columns: [...TRACKING_SHEETS.board.columns], rows: many('POS', (k) => ({
      Place: t(`POS ${k}`), Code: t(`CODE ${k}`), Team: t(`TEAM ${k}`), Flag: src(`FLAG ${k}`), Ranking: (t(`RANK ${k}`) || t(`RANKH ${k}`)).replace(/[[\]]/g, ''),
      Gap: t(`GAP ${k}`), Speed: t(`SPEED ${k}`), Projected: t(`TOT ${k}`), Finished: rows[k - 1]?.finished ? '1' : '', Status: rows[k - 1]?.status ?? '',
    })) },
    { ...TRACKING_SHEETS.race, columns: [...TRACKING_SHEETS.race.columns], rows: s.race ? [{
      Race: s.race.name ?? '', 'Race no': String(ctx.raceNo ?? raceNumber(s.race.name) ?? ''), Group: ctx.groupLabel, Phase: s.phase,
      // the start on this computer's clock, so a clock element counts by itself to the second
      Start: Number.isFinite(start) ? new Date(start + lag).toISOString() : '',
      'Clock label': clock.get('STATUS.Text') ?? '', 'Final time': s.phase === 'finished' ? clock.get('CLOCK.Text') ?? '' : '',
      Leg: going && li.leg ? String(li.leg) : '', Legs: li.legs ? String(li.legs) : '', 'Next mark': going ? li.nextName : '', Distance: t('DTM'),
      Wind: ctx.wind == null ? '' : `${Math.round(ctx.wind)}°`,
    }] : [] },
    { ...TRACKING_SHEETS.projected, columns: [...TRACKING_SHEETS.projected.columns], rows: many('PPOS', (k) => ({
      Place: t(`PPOS ${k}`), Code: t(`PCODE ${k}`), Team: t(`PTEAM ${k}`), Flag: src(`PFLAG ${k}`), Points: t(`PTS ${k}`), Projected: t(`PROJ ${k}`), Move: t(`MOVE ${k}`),
    })) },
  ];
}
