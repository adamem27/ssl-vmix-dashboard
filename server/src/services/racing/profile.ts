// The profile of a tracker: how often it takes a position and how often it sends what it has collected. Queclink trackers
// get it as a command (AT+GTFRI, "fixed report"), over the connection on which they report or by SMS, and confirm it with
// +ACK:GTFRI carrying the command's serial number.
// Layouts: GL320M Series @Track Air Interface Protocol 3.03, GL300 @Track Air Interface Protocol R13.03 (new version) and
// the GL300 manual (first version). A model without a layout here is never sent anything.
import { nowIso, type DB } from '../../db/db.js';
import { badRequest } from '../errors.js';
import type { TrackMessage } from './parser.js';

/** The trackers refuse a command with more positions per message than this. */
export const MAX_BATCH = 15;
const MAX_COLLECT = 3600;
/** An unanswered command goes out again with a later message of the tracker, a few times. */
const AGAIN_MS = 30_000, MAX_TRIES = 5;

export type ProfileState = '' | 'waiting' | 'set' | 'failed' | 'changed';

interface Layout { password: string; minCollect: number; fields: (collect: number, send: number) => (string | number)[] }
// Every field is given a value (those of the documentation): an empty one is not said to keep what is set.
// mode 1 = by time, no message without a GPS fix, all day; the "ignition on" intervals are the same as the usual ones.
const start = (c: number, s: number) => [1, 1, '', '', '0000', '0000', c, s, c, s];
const movement = [1000, 1000, 0, 5, 50, 5, 0]; // distance, mileage, movement detection off, its speed, distance and count, corner off
const LAYOUT: Record<string, Layout> = {
  GL320M: { password: 'gl320m', minCollect: 1, fields: (c, s) => [...start(c, s), '', ...movement, '00'] },
  'GL300 (new)': { password: 'gl300', minCollect: 1, fields: (c, s) => [...start(c, s), '001F', ...movement, 0, 0] },
  GL300: { password: 'gl300', minCollect: 5, fields: (c, s) => [...start(c, s), '001F', ...movement, ''] },
};

interface Row { id: number; key: string; label: string; model: string | null; cmd_password: string; collect_s: number | null; send_s: number | null; profile_state: ProfileState; profile_serial: string | null; profile_sent_at: number | null; profile_tries: number }

/** What a model allows; null = we cannot set it. */
export const profileLimits = (model: string | null) => { const l = model ? LAYOUT[model] : undefined; return l ? { minCollect: l.minCollect } : null; };

export function profileCommand(t: Pick<Row, 'model' | 'cmd_password' | 'collect_s' | 'send_s' | 'profile_serial'>): string | null {
  const l = t.model ? LAYOUT[t.model] : undefined;
  if (!l || !t.collect_s || !t.send_s || !t.profile_serial) return null;
  return `AT+GTFRI=${[t.cmd_password || l.password, ...l.fields(t.collect_s, t.send_s), t.profile_serial].join(',')}$`;
}

/** Wishes a profile for some trackers. Those that cannot have it are named with the reason and left as they were. */
export function setProfile(db: DB, v: { ids?: unknown; collectS?: unknown; sendS?: unknown }) {
  const ids = Array.isArray(v.ids) ? [...new Set(v.ids.map(Number))] : [], collect = Number(v.collectS), send = Number(v.sendS);
  if (!ids.length || ids.length > 500 || !ids.every(Number.isInteger)) throw badRequest('Choose the trackers.');
  if (!Number.isInteger(collect) || collect < 1 || collect > MAX_COLLECT) throw badRequest(`A position every 1 to ${MAX_COLLECT} seconds.`);
  if (!Number.isInteger(send) || send < collect || send % collect || send / collect > MAX_BATCH) throw badRequest(`1 to ${MAX_BATCH} positions in one message.`);
  const get = db.prepare(`SELECT * FROM trk_trackers WHERE id = ? AND kind NOT IN ('archive', 'sim')`);
  const put = db.prepare(`UPDATE trk_trackers SET collect_s = ?, send_s = ?, profile_state = 'waiting', profile_serial = ?, profile_sent_at = NULL, profile_tries = 0, updated_at = ? WHERE id = ?`);
  const set: number[] = [], skipped: { id: number; name: string; reason: string }[] = [];
  db.transaction(() => {
    for (const id of ids) {
      const t = get.get(id) as Row | undefined;
      if (!t) continue;
      const lim = profileLimits(t.model), skip = (reason: string) => skipped.push({ id, name: t.label || t.key, reason });
      if (!t.model) skip('it has not sent anything yet, so its model is not known');
      else if (!lim) skip(`the command for a ${t.model} is not known here`);
      else if (collect < lim.minCollect) skip(`a ${t.model} takes a position every ${lim.minCollect} s at most`);
      else {
        const serial = (((parseInt(t.profile_serial ?? '', 16) || Math.floor(Math.random() * 0xf000)) % 0xfffe) + 1).toString(16).toUpperCase().padStart(4, '0');
        put.run(collect, send, serial, nowIso(), id);
        set.push(id);
      }
    }
  })();
  return { set, skipped };
}

/** Stops asking and forgets the wish; what the tracker already does stays as it is. */
export function forgetProfile(db: DB, id: number) {
  db.prepare(`UPDATE trk_trackers SET collect_s = NULL, send_s = NULL, profile_state = '', profile_sent_at = NULL, profile_tries = 0 WHERE id = ?`).run(id);
}

/** The command to send to a tracker now, as it is reachable at this moment. */
export function dueCommand(db: DB, imei: string, now = Date.now()): string | null {
  const t = db.prepare(`SELECT * FROM trk_trackers WHERE key = ? AND profile_state = 'waiting'`).get(imei) as Row | undefined;
  if (!t || (t.profile_sent_at != null && now - t.profile_sent_at < AGAIN_MS)) return null;
  const text = t.profile_tries < MAX_TRIES ? profileCommand(t) : null;
  if (!text) { db.prepare(`UPDATE trk_trackers SET profile_state = 'failed' WHERE id = ?`).run(t.id); return null; }
  db.prepare('UPDATE trk_trackers SET profile_sent_at = ?, profile_tries = profile_tries + 1 WHERE id = ?').run(now, t.id);
  return text;
}

/** The tracker confirms a command: ours (also one sent by SMS, or answered late), or one of somebody else. */
export function confirmProfile(db: DB, id: number, msg: TrackMessage) {
  if (msg.kind !== 'ACK' || msg.type !== 'GTFRI') return;
  const t = db.prepare('SELECT * FROM trk_trackers WHERE id = ?').get(id) as Row;
  if (!t.profile_state) return;
  if (t.profile_serial && msg.serial?.toUpperCase() === t.profile_serial) db.prepare(`UPDATE trk_trackers SET profile_state = 'set' WHERE id = ?`).run(id);
  else if (t.profile_state === 'set') db.prepare(`UPDATE trk_trackers SET profile_state = 'changed' WHERE id = ?`).run(id);
}

const median = (a: number[]) => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : null);
/** What a tracker really does: the usual time between its positions and between its messages, from the last ones received. */
export function measured(db: DB, id: number, now = Date.now()): { collectS: number; sendS: number } | null {
  const rows = db.prepare('SELECT t, received_at AS r FROM trk_positions WHERE tracker_id = ? AND t > ? ORDER BY t DESC LIMIT 60').all(id, now - 15 * 60_000) as { t: number; r: number }[];
  const gaps = (v: number[]) => v.slice(1).map((x, i) => (v[i] - x) / 1000);
  const collect = median(gaps(rows.map((x) => x.t))), sent = [...new Set(rows.map((x) => x.r))].sort((a, b) => b - a), send = median(gaps(sent));
  return rows.length < 4 || collect == null || send == null ? null : { collectS: Math.max(1, Math.round(collect)), sendS: Math.max(1, Math.round(send)) };
}
