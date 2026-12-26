// The race's own clockwork: a scheduled race becomes "started" at its start time, a race whose boats are all in (or
// out, by a committee status) becomes "finished", and, when switched on, its points go into the group's results.
import { getSetting, nowIso, setSetting, type DB } from '../../db/db.js';
import type { LiveRaces } from './live.js';
import { sendResults } from './manage.js';

const AUTO_RESULTS = 'racing.autoResults';
const HOUR = 3600_000;
/** how long after the last finish the positions still belong to the race */
const AFTER_FINISH_MS = 5 * 60_000;

export const autoResults = (db: DB) => getSetting(db, AUTO_RESULTS) === '1';
export const setAutoResults = (db: DB, on: boolean) => setSetting(db, AUTO_RESULTS, on ? '1' : '0');

/** After a finished race a status, a time or a penalty was put right: with automatic results the group's points follow.
 * A race finished by hand with boats still out sends its first results when the last of them has a time or a status. */
export function resendResults(db: DB, live: LiveRaces, raceId: number, now = Date.now()) {
  live.invalidate(raceId);
  const r = db.prepare(`SELECT fleet_id, results_sent_at AS sent, COALESCE(actual_start, scheduled_start) AS start FROM trk_races WHERE id = ? AND status = 'finished'`).get(raceId) as { fleet_id: string | null; sent: string | null; start: number | null } | undefined;
  if (!r?.fleet_id || !autoResults(db)) return;
  if (!r.sent) {
    const boats = live.snapshot(raceId)?.actors ?? [];
    if (r.start == null || now - r.start > 24 * HOUR || !boats.some((a) => a.status === 'finished') || !boats.every((a) => a.status === 'finished' || a.committeeStatus)) return;
  }
  sendResults(db, live, raceId);
}

/** Moves the races on; returns the ids that changed. Races that started long ago are left as they are. */
export function raceDayTick(db: DB, live: LiveRaces, now = Date.now(), log: (m: string) => void = () => {}): number[] {
  const changed: number[] = [];
  for (const r of db.prepare(`SELECT id FROM trk_races WHERE status = 'scheduled' AND scheduled_start <= ? AND scheduled_start > ? AND actual_start IS NULL`).all(now, now - HOUR) as { id: number }[]) {
    db.prepare(`UPDATE trk_races SET status = 'started', actual_start = scheduled_start, updated_at = ? WHERE id = ?`).run(nowIso(), r.id);
    changed.push(r.id);
  }
  for (const r of db.prepare(`SELECT id, fleet_id FROM trk_races WHERE status = 'started' AND actual_start <= ? AND actual_start > ? AND (ends_at IS NULL OR ends_at > ?)`).all(now, now - 6 * HOUR, now) as { id: number; fleet_id: string | null }[]) {
    if (changed.includes(r.id)) continue;
    const snap = live.snapshot(r.id);
    const boats = snap?.actors ?? [];
    if (!snap || !snap.course.length || !boats.some((a) => a.status === 'finished') || !boats.every((a) => a.status === 'finished' || a.committeeStatus)) continue;
    db.prepare(`UPDATE trk_races SET status = 'finished', ends_at = ?, updated_at = ? WHERE id = ?`).run(now + AFTER_FINISH_MS, nowIso(), r.id);
    changed.push(r.id);
    if (r.fleet_id && autoResults(db)) {
      try { sendResults(db, live, r.id); log(`race ${r.id}: results sent`); } catch (e) { log(`race ${r.id}: results not sent: ${(e as Error).message}`); }
    }
  }
  for (const id of changed) live.invalidate(id);
  return changed;
}
