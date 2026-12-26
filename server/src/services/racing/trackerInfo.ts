// What is known about each tracker as a thing: the number on its sticker, its SIM card, serial number, state and notes.
// Only the IMEI matters for receiving data. SIM data stays out of the overview, the player, the public site and the feeds:
// it is read by the Trackers page alone.
import { nowIso, type DB } from '../../db/db.js';
import { badRequest, conflict, notFound } from '../errors.js';
import { ensureTracker } from './manage.js';
import { measured, profileCommand, profileLimits, type ProfileState } from './profile.js';

export const STATES = ['ok', 'repair', 'lost'] as const;
export interface TrackerInput { key?: unknown; label?: unknown; phone?: unknown; iccid?: unknown; operator?: unknown; pin?: unknown; validUntil?: unknown; serial?: unknown; state?: unknown; notes?: unknown; kind?: unknown; cmdPassword?: unknown }
interface Row { id: number; key: string; label: string; model: string | null; phone: string; iccid: string; iccid_seen: string | null; operator: string; pin: string; valid_until: string | null; serial: string; state: string; notes: string; last_msg_at: number | null; last_fix_at: number | null; cmd_password: string; collect_s: number | null; send_s: number | null; profile_state: ProfileState; profile_serial: string | null; profile_sent_at: number | null }

const REAL = `kind NOT IN ('archive', 'sim')`;
const text = (v: unknown, max: number, what: string) => { const s = String(v ?? '').trim(); if (s.length > max) throw badRequest(`${what}: at most ${max} characters.`); return s; };
const compact = (v: unknown) => String(v ?? '').replace(/[\s()./-]/g, '');

/** One field as it is stored. An empty value clears it. */
const CLEAN: Record<string, (v: unknown) => string | null> = {
  label: (v) => text(v, 40, 'Our number'),
  phone: (v) => { const s = compact(v); if (s && !/^\+?\d{5,15}$/.test(s)) throw badRequest(`Phone number “${String(v).trim()}”: digits, with + and the country code.`); return s; },
  iccid: (v) => { const s = compact(v).toUpperCase(); if (s && !/^\d{17,21}[\dF]?$/.test(s)) throw badRequest(`SIM card number “${String(v).trim()}”: 18 to 22 digits. In Excel set the column to Text first.`); return s; },
  operator: (v) => text(v, 60, 'Operator'),
  pin: (v) => { const s = compact(v); if (s && !/^\d{4,8}$/.test(s)) throw badRequest('PIN: 4 to 8 digits. Excel drops a leading 0 unless the column is Text.'); return s; },
  valid_until: (v) => { const s = text(v, 10, 'Valid until'); if (s && (!/^20\d\d-\d\d-\d\d$/.test(s) || !Number.isFinite(Date.parse(s)) || new Date(s).toISOString().slice(0, 10) !== s)) throw badRequest(`Valid until “${s}”: a date such as 2027-05-31.`); return s || null; },
  serial: (v) => text(v, 60, 'Serial number'),
  state: (v) => { const s = String(v ?? 'ok') || 'ok'; if (!(STATES as readonly string[]).includes(s)) throw badRequest('State: ok, repair or lost.'); return s; },
  notes: (v) => text(v, 1000, 'Note'),
  cmd_password: (v) => { const s = String(v ?? '').trim(); if (s && !/^[\w-]{4,20}$/.test(s)) throw badRequest('Tracker password: 4 to 20 letters or digits.'); return s; },
};
const COLUMN: Record<string, string> = { validUntil: 'valid_until', cmdPassword: 'cmd_password' };

/** The number of a tracker is on one tracker only; archive and simulated ones do not count. */
export function numberTaken(db: DB, label: string, exceptId = 0): string | null {
  const r = label ? (db.prepare(`SELECT key FROM trk_trackers WHERE label = ? COLLATE NOCASE AND id <> ? AND ${REAL} LIMIT 1`).get(label, exceptId) as { key: string } | undefined) : undefined;
  return r?.key ?? null;
}

const cleanKey = (v: unknown) => { const k = String(v ?? '').trim(); if (!/^[\w:.\-]{3,64}$/.test(k)) throw badRequest(k ? `IMEI “${k}”: 3 to 64 letters or digits.` : 'Type the IMEI.'); return k; };
const get = (db: DB, id: number) => { const r = db.prepare('SELECT * FROM trk_trackers WHERE id = ?').get(id) as Row | undefined; if (!r) throw notFound('Tracker'); return r; };
const heard = (db: DB, r: Row) => r.last_msg_at != null || r.last_fix_at != null || !!db.prepare('SELECT 1 FROM trk_positions WHERE tracker_id = ? LIMIT 1').get(r.id);

export function trackerDetails(db: DB) {
  return (db.prepare(`SELECT * FROM trk_trackers WHERE ${REAL} ORDER BY label = '', label, key`).all() as Row[]).map((r) => ({
    id: r.id, key: r.key, label: r.label, model: r.model, phone: r.phone, iccid: r.iccid, /** read from the tracker's own status message */ iccidSeen: r.iccid_seen,
    operator: r.operator, pin: r.pin, validUntil: r.valid_until, serial: r.serial, state: r.state, notes: r.notes, /** has sent something: its IMEI is right and it cannot be deleted */ heard: heard(db, r),
    /** opens the tracker to commands; empty = the one of the factory */ cmdPassword: r.cmd_password,
    collectS: r.collect_s, sendS: r.send_s, profileState: r.profile_state, profileSentAt: r.profile_sent_at, /** null = this model cannot be set from here */ limits: profileLimits(r.model), /** the command as text, for an SMS */ command: profileCommand(r), measured: measured(db, r.id),
  }));
}

export function updateTracker(db: DB, id: number, v: TrackerInput) {
  const cur = get(db, id), set: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) { const col = COLUMN[k] ?? k; if (CLEAN[col] && x !== undefined) set[col] = CLEAN[col](x); }
  if (v.kind !== undefined) set.kind = text(v.kind, 20, 'Kind');
  if (v.key !== undefined && String(v.key).trim() !== cur.key) {
    const key = cleanKey(v.key);
    if (heard(db, cur)) throw badRequest('This tracker has already sent data, so its IMEI is right.');
    if (db.prepare('SELECT 1 FROM trk_trackers WHERE key = ?').get(key)) throw conflict(`A tracker with the IMEI ${key} is already in the list.`);
    set.key = key;
  }
  if (typeof set.label === 'string' && set.label.toLowerCase() !== cur.label.toLowerCase()) { const other = numberTaken(db, set.label, id); if (other) throw conflict(`${set.label} is already the tracker with the IMEI ${other}.`); }
  const cols = Object.keys(set);
  if (cols.length) db.prepare(`UPDATE trk_trackers SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...cols.map((c) => set[c]), nowIso(), id);
}

/** A new tracker. One that has already reported by itself is that tracker: it takes over what was typed. */
export function addTracker(db: DB, v: TrackerInput): number {
  const { key, ...rest } = v, k = cleanKey(key);
  return db.transaction(() => { const id = ensureTracker(db, k); updateTracker(db, id, filled(rest)); return id; })();
}
/** Empty fields say nothing here, so they never clear what is known. */
const filled = (v: TrackerInput) => Object.fromEntries(Object.entries(v).filter(([, x]) => x != null && String(x).trim() !== '')) as TrackerInput;

/** A pasted list: known IMEIs are updated, others added; all rows or none. */
export function importTrackers(db: DB, rows: unknown) {
  if (!Array.isArray(rows) || !rows.length) throw badRequest('The list is empty.');
  if (rows.length > 500) throw badRequest('At most 500 trackers at a time.');
  return db.transaction(() => {
    let added = 0;
    const seen = new Set<string>(), work = rows.map((r: TrackerInput, i) => {
      const at = <T>(f: () => T): T => { try { return f(); } catch (e) { throw badRequest(`Line ${i + 1}: ${(e as Error).message}`); } }, key = at(() => cleanKey(r?.key));
      if (seen.has(key)) throw badRequest(`Line ${i + 1}: the IMEI ${key} is in the list twice.`);
      seen.add(key);
      if (!db.prepare('SELECT 1 FROM trk_trackers WHERE key = ?').get(key)) added++;
      return { at, id: ensureTracker(db, key), v: filled({ ...r, key: undefined }) };
    });
    // numbers may change places within the list
    for (const w of work) if (w.v.label) db.prepare(`UPDATE trk_trackers SET label = '' WHERE id = ?`).run(w.id);
    for (const w of work) w.at(() => updateTracker(db, w.id, w.v));
    return { added, updated: work.length - added };
  })();
}

/** Only one typed by mistake: a tracker that has sent data belongs to replays. */
export function deleteTracker(db: DB, id: number) {
  if (heard(db, get(db, id))) throw badRequest('This tracker has sent data, so it stays. Set its state to Lost or In repair instead.');
  db.prepare('DELETE FROM trk_trackers WHERE id = ?').run(id);
}
