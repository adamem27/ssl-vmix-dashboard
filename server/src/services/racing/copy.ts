// The public 2D player stands on the dashboard in the cloud, the races are set up in the studio. So the cloud one can be
// a copy of the studio's (started with STUDIO_COPY=1, because everything of its own is replaced): over the connection of
// relay.ts the studio sends what a race is worked out from (events, teams, groups, buoys, courses, trackers on the boats,
// starts, boats out, penalties, times by hand) each time something changes. The cloud then works the race out itself,
// from the positions the trackers send it. No phone numbers, PINs, sailors or graphics go there.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { nowIso, type DB } from '../../db/db.js';
import { previewFile, type AssetCtx } from '../assets.js';
import { ensureTracker } from './manage.js';

export type Row = Record<string, string | number | null>;
export type Tables = Record<string, Row[]>;
export interface Picture { id: string; teamId: string; slot: string; stamp: string; mime: string; data: string }

/** Rows others hang on (deleting one deletes those): changed in place. In the order they are written. */
const KEPT: [table: string, key: string, unique?: string][] = [['events', 'id'], ['teams', 'id', 'code'], ['fleet_sets', 'id'], ['fleets', 'id'], ['trk_marks', 'id', 'name'], ['trk_races', 'id']];
/** The rest: written anew as a whole. */
const PLAIN = ['event_teams', 'fleet_slots', 'trk_team_trackers', 'trk_race_boats', 'trk_course_points', 'trk_courses', 'trk_wind', 'trk_messages', 'trk_passing_overrides', 'trk_race_marks', 'trk_swaps'];
const SETTINGS = ['public.site'];
const MAX_PICTURE = 8 * 1024 * 1024;

// ---------- the studio's side ----------

/** What the cloud needs, table by table. Trackers only by their number (IMEI) and name. */
export function studioTables(db: DB): Tables {
  const all: Tables = { trackers: db.prepare(`SELECT id, key, label, kind FROM trk_trackers ORDER BY id`).all() as Row[] };
  for (const t of [...KEPT.map(([n]) => n), ...PLAIN]) all[t] = db.prepare(`SELECT * FROM ${t}`).all() as Row[];
  all.settings = db.prepare(`SELECT key, value FROM settings WHERE key IN (${SETTINGS.map(() => '?').join(',')})`).all(...SETTINGS) as Row[];
  return all;
}

/** Remembers what was sent: only tables that changed go out, with the trackers they speak of. */
export class Changes {
  private sent = new Map<string, string>();
  forget() { this.sent.clear(); }
  of(db: DB): Tables | null {
    const all = studioTables(db), out: Tables = {};
    for (const [name, rows] of Object.entries(all)) {
      const h = createHash('sha1').update(JSON.stringify(rows)).digest('base64');
      if (this.sent.get(name) !== h) { out[name] = rows; this.sent.set(name, h); }
    }
    if (!Object.keys(out).length) return null;
    out.trackers = all.trackers;
    return out;
  }
}

/** The teams' flags the cloud does not have yet, or has an older one of; one at a time. */
export function nextPicture(ctx: AssetCtx, have: Record<string, string>): Picture | null {
  const rows = ctx.db.prepare(`SELECT a.id, a.owner_id, a.slot, a.updated_at FROM assets a JOIN teams t ON t.id = a.owner_id
    WHERE a.owner_type = 'team' AND a.slot IN ('flag_small', 'flag_big') ORDER BY a.slot DESC`).all() as { id: string; owner_id: string; slot: string; updated_at: string }[];
  const small = new Set(rows.filter((r) => r.slot === 'flag_small').map((r) => r.owner_id));
  for (const r of rows) {
    if (have[r.id] === r.updated_at || (r.slot === 'flag_big' && small.has(r.owner_id))) continue;
    have[r.id] = r.updated_at; // also when it cannot be read: not asked again until it changes
    const f = previewFile(ctx, r.id);
    if (!f || fs.statSync(f.path).size > MAX_PICTURE) continue;
    return { id: r.id, teamId: r.owner_id, slot: r.slot, stamp: r.updated_at, mime: f.mime, data: fs.readFileSync(f.path).toString('base64') };
  }
  return null;
}

// ---------- the cloud's side ----------

/** Puts the studio's tables in place of this dashboard's own: all of them or, when something does not fit, none. */
export function applyTables(db: DB, given: Tables) {
  const columns = (t: string) => new Set((db.prepare(`SELECT name FROM pragma_table_info(?)`).all(t) as { name: string }[]).map((c) => c.name));
  db.transaction(() => {
    db.pragma('defer_foreign_keys = ON');
    // the same tracker has another number in each database: matched by IMEI
    const tracker = new Map<number, number>();
    for (const t of given.trackers ?? []) tracker.set(Number(t.id), ensureTracker(db, String(t.key), { label: String(t.label ?? ''), kind: String(t.kind ?? 'queclink') } as Parameters<typeof ensureTracker>[2]));
    const write = (table: string, rows: Row[], key?: string) => {
      const known = columns(table);
      for (const r of rows) {
        const cols = Object.keys(r).filter((c) => known.has(c)); // the studio may have a newer version with more columns
        const vals = cols.map((c) => (/^tracker\d?_id$/.test(c) && r[c] != null ? tracker.get(Number(r[c])) ?? null : r[c]));
        const update = key && ` ON CONFLICT(${key}) DO UPDATE SET ${cols.filter((c) => c !== key).map((c) => `${c} = excluded.${c}`).join(', ')}`;
        db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})${update || ''}`).run(...vals);
      }
    };
    const gone = [...KEPT].reverse().filter(([t]) => given[t]);
    for (const [t, key] of gone) db.prepare(`DELETE FROM ${t} WHERE ${key} NOT IN (SELECT value FROM json_each(?))`).run(JSON.stringify(given[t].map((r) => r[key])));
    for (const [t, key, unique] of KEPT) {
      if (!given[t]) continue;
      if (unique) db.prepare(`UPDATE ${t} SET ${unique} = ${unique} || char(1) || ${key}`).run(); // two that swapped names do not collide on the way
      write(t, given[t], key);
    }
    for (const t of PLAIN) if (given[t]) { db.prepare(`DELETE FROM ${t}`).run(); write(t, given[t]); }
    for (const r of given.settings ?? []) if (SETTINGS.includes(String(r.key))) db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(r.key, r.value);
  })();
}

export const picturesHere = (db: DB): Record<string, string> => Object.fromEntries((db.prepare(`SELECT id, updated_at FROM assets WHERE owner_type = 'team' AND slot IN ('flag_small', 'flag_big')`).all() as { id: string; updated_at: string }[]).map((r) => [r.id, r.updated_at]));

export function applyPicture(ctx: AssetCtx, p: Picture) {
  const ext = ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg' } as Record<string, string>)[p.mime];
  if (!ext || !/^[\w-]{1,64}$/.test(p.id) || !['flag_small', 'flag_big'].includes(p.slot)) return;
  const rel = path.join('studio-copy', `${p.id}.${ext}`), file = path.join(ctx.assetsDir, rel), data = Buffer.from(p.data, 'base64');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  ctx.db.transaction(() => {
    ctx.db.prepare(`DELETE FROM assets WHERE id = ? OR (owner_type = 'team' AND owner_id = ? AND slot = ?)`).run(p.id, p.teamId, p.slot);
    ctx.db.prepare(`INSERT INTO assets (id, owner_type, owner_id, slot, storage_kind, stored_rel_path, original_filename, mime, size_bytes, check_status, created_at, updated_at) VALUES (?, 'team', ?, ?, 'upload', ?, ?, ?, ?, 'ok', ?, ?)`)
      .run(p.id, p.teamId, p.slot, rel, path.basename(rel), p.mime, data.length, nowIso(), p.stamp);
  })();
}
