/**
 * Field maps of the TRACKING GFX titles (ssl_trk_*). The names are the contract with the GT titles: Show control
 * matches them loosely (case, spaces, GT's 15-character cut), so "POS 1.Text" also fills "pos1.Text".
 * Rows are numbered from 1 in race order; rows beyond the boats in the race are sent empty.
 */
import { fmtClock, fmtGapMeters, fmtGapTime, leaderboard, marksTiming, projectedStanding, BoardRow } from './calc.js';
import { FeedSnapshot } from './feed.js';

export const TRACKING_GRAPHICS = [
  { id: 'trk_countdown', label: 'Tracking: counter start', input: 'ssl_trk_countdown' },
  { id: 'trk_leader', label: 'Tracking: distance to leader', input: 'ssl_trk_leader' },
  { id: 'trk_points', label: 'Tracking: distance + projected points', input: 'ssl_trk_leader_points' },
  { id: 'trk_marks', label: 'Tracking: timing at marks', input: 'ssl_trk_marks' },
  { id: 'trk_results', label: 'Tracking: race results', input: 'ssl_trk_results' },
] as const;
export type TrackingGraphicId = (typeof TRACKING_GRAPHICS)[number]['id'];

/** What the dashboard knows about the teams of the race. */
export interface TeamInfo { teamId: string; code: string; name: string; flag: string }
export interface FieldContext {
  /** actor id → team */
  teams: Map<string, TeamInfo>;
  /** group standing before this race, best first (Results tab) */
  standing: { teamId: string; points: number }[];
  pointsByPlace: number[];
  groupLabel: string;
  rows?: number;
  staleAfterS?: number;
}

type F = Map<string, string>;
const ROWS = 8;

function teamOf(ctx: FieldContext, r: { actorId?: string; nationality: string; name: string }) {
  const t = r.actorId ? ctx.teams.get(r.actorId) : undefined;
  const byCode = t ?? [...ctx.teams.values()].find((x) => x.code === r.nationality);
  return { code: byCode?.code || r.nationality, name: (byCode?.name || r.name).toUpperCase(), flag: byCode?.flag ?? '', teamId: byCode?.teamId ?? '' };
}

export function board(s: FeedSnapshot, ctx: FieldContext): BoardRow[] {
  return leaderboard({ ranks: s.ranks, live: s.live, actors: s.actors, startTime: s.race?.startTime, staleAfterS: ctx.staleAfterS, now: s.now });
}

function header(f: F, s: FeedSnapshot, ctx: FieldContext) {
  f.set('RACE.Text', (s.race?.name ?? '').toUpperCase());
  f.set('GROUP.Text', ctx.groupLabel.toUpperCase());
}

function blankRows(f: F, from: number, n: number, names: string[]) {
  for (let i = from; i <= n; i++) for (const k of names) f.set(`${k} ${i}.${k === 'FLAG' ? 'Source' : 'Text'}`, '');
}

/** Counter start: time left to the official start; after the start the race clock. */
export function countdownFields(s: FeedSnapshot, ctx: FieldContext): F {
  const f: F = new Map();
  header(f, s, ctx);
  const start = Date.parse(s.race?.startTime ?? '');
  if (!Number.isFinite(start)) { f.set('COUNTDOWN.Text', ''); f.set('STATUS.Text', ''); return f; }
  const left = (start - s.now) / 1000;
  // shown as a countdown clock: 04:59 … 00:00 (rounded up, so 00:00 is the start itself)
  f.set('COUNTDOWN.Text', left > 0 ? fmtClock(Math.ceil(left)) : fmtClock(-left));
  f.set('STATUS.Text', left > 0 ? 'START IN' : s.phase === 'finished' ? 'FINISHED' : 'RACE TIME');
  return f;
}

/** Distance to leader (and, with `points`, the projected group standing). */
export function leaderFields(s: FeedSnapshot, ctx: FieldContext, withPoints = false): F {
  const f: F = new Map();
  header(f, s, ctx);
  const n = ctx.rows ?? ROWS;
  const rows = board(s, ctx);
  rows.slice(0, n).forEach((r, i) => {
    const t = teamOf(ctx, r);
    const k = i + 1;
    f.set(`POS ${k}.Text`, String(r.position));
    f.set(`TEAM ${k}.Text`, t.name);
    f.set(`CODE ${k}.Text`, t.code);
    f.set(`FLAG ${k}.Source`, t.flag);
    let gap: string;
    if (r.finished) gap = i === 0 || r.gapToWinnerS == null ? (r.raceTimeS != null ? fmtClock(r.raceTimeS) : 'FINISHED') : fmtGapTime(r.gapToWinnerS);
    else if (r.stale) gap = 'NO DATA';
    else gap = i === 0 ? 'LEADER' : fmtGapMeters(r.gapMeters);
    f.set(`GAP ${k}.Text`, gap);
    f.set(`SPEED ${k}.Text`, r.finished || r.stale ? '' : `${r.speedKn.toFixed(1)} KN`);
  });
  blankRows(f, rows.length + 1, n, ['POS', 'TEAM', 'CODE', 'FLAG', 'GAP', 'SPEED']);
  if (withPoints) {
    const order = rows.map((r) => teamOf(ctx, r).teamId).filter(Boolean);
    const proj = projectedStanding(ctx.standing, order, ctx.pointsByPlace);
    const info = new Map([...ctx.teams.values()].map((t) => [t.teamId, t]));
    proj.slice(0, n).forEach((p, i) => {
      const t = info.get(p.teamId);
      const k = i + 1;
      f.set(`PPOS ${k}.Text`, String(p.position));
      f.set(`PTEAM ${k}.Text`, (t?.name ?? '').toUpperCase());
      f.set(`PCODE ${k}.Text`, t?.code ?? '');
      f.set(`PFLAG ${k}.Source`, t?.flag ?? '');
      f.set(`PTS ${k}.Text`, String(p.points));
      f.set(`PROJ ${k}.Text`, String(p.projected));
      f.set(`MOVE ${k}.Text`, p.move > 0 ? `▲${p.move}` : p.move < 0 ? `▼${-p.move}` : '–');
    });
    blankRows(f, proj.length + 1, n, ['PPOS', 'PTEAM', 'PCODE', 'PFLAG', 'PTS', 'PROJ', 'MOVE']);
  }
  return f;
}

/** Timing at the last mark the leader passed. */
export function marksFields(s: FeedSnapshot, ctx: FieldContext): F {
  const f: F = new Map();
  header(f, s, ctx);
  const n = ctx.rows ?? ROWS;
  const m = marksTiming(s.splits);
  f.set('MARK.Text', m ? m.markName.toUpperCase() : '');
  f.set('MARKNO.Text', m ? `${m.index}/${m.count}` : '');
  const rows = m?.rows ?? [];
  rows.slice(0, n).forEach((r, i) => {
    const t = teamOf(ctx, { nationality: r.nationality, name: r.name });
    const k = i + 1;
    f.set(`POS ${k}.Text`, String(r.rank));
    f.set(`TEAM ${k}.Text`, t.name);
    f.set(`CODE ${k}.Text`, t.code);
    f.set(`FLAG ${k}.Source`, t.flag);
    f.set(`TIME ${k}.Text`, r.label);
  });
  blankRows(f, rows.length + 1, n, ['POS', 'TEAM', 'CODE', 'FLAG', 'TIME']);
  return f;
}

/** Race results with times: finished boats in finish order, race time and gap to the winner. */
export function resultsFields(s: FeedSnapshot, ctx: FieldContext): F {
  const f: F = new Map();
  header(f, s, ctx);
  const n = ctx.rows ?? ROWS;
  const rows = board(s, ctx).filter((r) => r.finished);
  rows.slice(0, n).forEach((r, i) => {
    const t = teamOf(ctx, r);
    const k = i + 1;
    f.set(`POS ${k}.Text`, String(r.position));
    f.set(`TEAM ${k}.Text`, t.name);
    f.set(`CODE ${k}.Text`, t.code);
    f.set(`FLAG ${k}.Source`, t.flag);
    f.set(`TIME ${k}.Text`, r.raceTimeS != null ? fmtClock(r.raceTimeS) : '');
    f.set(`GAP ${k}.Text`, i === 0 || r.gapToWinnerS == null ? '' : fmtGapTime(r.gapToWinnerS));
  });
  blankRows(f, rows.length + 1, n, ['POS', 'TEAM', 'CODE', 'FLAG', 'TIME', 'GAP']);
  return f;
}

export function fieldsFor(id: string, s: FeedSnapshot, ctx: FieldContext): F | null {
  switch (id) {
    case 'trk_countdown': return countdownFields(s, ctx);
    case 'trk_leader': return leaderFields(s, ctx);
    case 'trk_points': return leaderFields(s, ctx, true);
    case 'trk_marks': return marksFields(s, ctx);
    case 'trk_results': return resultsFields(s, ctx);
  }
  return null;
}
