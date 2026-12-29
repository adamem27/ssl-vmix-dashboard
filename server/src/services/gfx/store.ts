// The HTML graphics module: graphics (templates), playlists and the files they use. Stored in a table of its own
// (made here, not by a migration, so the module stays in one place) and in data/assets/gfx.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { getSetting, setSetting, type DB } from '../../db/db.js';
import { badRequest, notFound } from '../errors.js';

export type Kind = 'template' | 'playlist';
export interface Doc { id: string; kind: Kind; name: string; json: any; sort: number; updatedAt: string }

export function ensureGfxTables(db: DB) {
  db.exec(`CREATE TABLE IF NOT EXISTS gfx_docs (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    json TEXT NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS gfx_docs_kind ON gfx_docs(kind, sort);`);
}

const MAX_JSON = 4 * 1024 * 1024;
const idRe = /^[\w-]{1,64}$/;

// The shapes are checked at the top; what is inside an element is read with defaults by the renderer.
const num = (d: number, min = -1e6, max = 1e6) => z.number().finite().min(min).max(max).catch(d);
export const templateSchema = z.object({
  id: z.string().regex(idRe),
  name: z.string().trim().min(1).max(120),
  category: z.string().max(60).catch(''),
  width: num(1920, 16, 8192), height: num(1080, 16, 8192),
  layer: num(20, 1, 999).transform(Math.round),
  duration: num(0, 0, 86400),
  replace: z.enum(['sequential', 'overlap']).catch('sequential'),
  fields: z.array(z.object({ key: z.string().regex(/^[\w-]{1,40}$/), label: z.string().max(80), type: z.string().max(20), default: z.string().max(20000).catch(''), options: z.array(z.string().max(200)).max(200).optional(), hint: z.string().max(300).optional() })).max(100).catch([]),
  sources: z.array(z.object({ key: z.string().regex(/^[\w-]{1,40}$/), kind: z.enum(['sheet', 'url']), sheet: z.string().max(80).optional(), column: z.string().max(80).optional(), value: z.string().max(300).optional(), many: z.boolean().optional(), sortBy: z.string().max(80).optional(), limit: z.number().int().min(0).max(1000).optional(), url: z.string().max(500).optional(), path: z.string().max(200).optional() })).max(20).catch([]),
  elements: z.array(z.any()).max(500),
  timing: z.object({ in: num(0, 0, 20000), out: num(0, 0, 20000) }).optional(),
  notes: z.string().max(2000).optional(),
}).passthrough();

export const itemSchema = z.object({
  id: z.string().regex(idRe), templateId: z.string().regex(idRe), name: z.string().max(120).catch(''),
  values: z.record(z.string(), z.string().max(20000)).catch({}),
  layer: z.number().int().min(1).max(999).nullable().catch(null), duration: z.number().min(0).max(86400).nullable().catch(null),
  hotkey: z.string().max(20).optional(), color: z.string().max(20).optional(), skip: z.boolean().optional(),
});
export const playlistSchema = z.object({
  id: z.string().regex(idRe), name: z.string().trim().min(1).max(120),
  items: z.array(itemSchema).max(500), mode: z.enum(['manual', 'auto']).catch('manual'), loop: z.boolean().catch(false),
});

const now = () => new Date().toISOString();
const row = (r: any): Doc => ({ id: r.id, kind: r.kind, name: r.name, json: JSON.parse(r.json), sort: r.sort, updatedAt: r.updated_at });

export class GfxStore {
  constructor(readonly db: DB, readonly dir: string) { ensureGfxTables(db); fs.mkdirSync(dir, { recursive: true }); }

  list(kind: Kind): Doc[] { return (this.db.prepare('SELECT * FROM gfx_docs WHERE kind = ? ORDER BY sort, name').all(kind) as any[]).map(row); }
  get(kind: Kind, id: string): Doc | null { const r = this.db.prepare('SELECT * FROM gfx_docs WHERE kind = ? AND id = ?').get(kind, id); return r ? row(r) : null; }
  need(kind: Kind, id: string): Doc { const d = this.get(kind, id); if (!d) throw notFound(kind === 'template' ? 'Graphic' : 'Playlist'); return d; }

  save(kind: Kind, body: unknown): Doc {
    const parsed = (kind === 'template' ? templateSchema : playlistSchema).parse(body) as any;
    const json = JSON.stringify({ ...parsed, updatedAt: now() });
    if (json.length > MAX_JSON) throw badRequest('This graphic is too big to save (over 4 MB). Put pictures in the files, not in the graphic.');
    const had = this.get(kind, parsed.id);
    const sort = had?.sort ?? ((this.db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM gfx_docs WHERE kind = ?').get(kind) as { n: number }).n);
    this.db.prepare(`INSERT INTO gfx_docs (id, kind, name, json, sort, updated_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, json = excluded.json, updated_at = excluded.updated_at`).run(parsed.id, kind, parsed.name, json, sort, now());
    return this.need(kind, parsed.id);
  }
  remove(kind: Kind, id: string) { this.db.prepare('DELETE FROM gfx_docs WHERE kind = ? AND id = ?').run(kind, id); }
  reorder(kind: Kind, ids: string[]) {
    const st = this.db.prepare('UPDATE gfx_docs SET sort = ? WHERE kind = ? AND id = ?');
    this.db.transaction(() => ids.forEach((id, i) => st.run(i + 1, kind, id)))();
  }
  newId(p: string) { return `${p}${randomUUID().replace(/-/g, '').slice(0, 12)}`; }

  // ---------- files ----------
  files() {
    return fs.readdirSync(this.dir, { withFileTypes: true }).filter((f) => f.isFile() && !f.name.startsWith('.')).map((f) => {
      const st = fs.statSync(path.join(this.dir, f.name));
      return { name: f.name, size: st.size, kind: fileKind(f.name), url: `/gfx/files/${encodeURIComponent(f.name)}`, updatedAt: st.mtime.toISOString() };
    }).sort((a, b) => a.name.localeCompare(b.name));
  }
  filePath(name: string): string | null {
    if (!/^[^/\\]{1,200}$/.test(name) || name.startsWith('.')) return null;
    const p = path.join(this.dir, name);
    return path.dirname(p) === path.resolve(this.dir) && fs.existsSync(p) ? p : null;
  }
  saveFile(original: string, buf: Buffer): { name: string } {
    const ext = path.extname(original).toLowerCase();
    if (!FILE_TYPES[ext]) throw badRequest(`Files of type ${ext || '(none)'} are not taken. Pictures (PNG, JPG, WebP, SVG, GIF), videos (WebM, MP4) and fonts (WOFF2, WOFF, TTF, OTF) are.`);
    const base = path.basename(original, path.extname(original)).replace(/[^\p{L}\p{N} ._()-]+/gu, '_').trim().slice(0, 80) || 'file';
    let name = `${base}${ext}`;
    for (let i = 2; fs.existsSync(path.join(this.dir, name)); i++) name = `${base} ${i}${ext}`; // never over a file a graphic on air uses
    fs.writeFileSync(path.join(this.dir, name), buf);
    return { name };
  }
  removeFile(name: string) { const p = this.filePath(name); if (p) fs.rmSync(p); }

  // ---------- settings ----------
  config(): GfxConfig {
    let c: Partial<GfxConfig> = {};
    try { c = JSON.parse(getSetting(this.db, 'gfx.config') || '{}'); } catch { /* broken: defaults */ }
    return { ...DEFAULT_CONFIG, ...c, layers: c.layers?.length ? c.layers : DEFAULT_CONFIG.layers, channels: c.channels?.length ? c.channels : DEFAULT_CONFIG.channels };
  }
  setConfig(patch: unknown): GfxConfig {
    const p = configSchema.partial().parse(patch);
    const next = { ...this.config(), ...p };
    setSetting(this.db, 'gfx.config', JSON.stringify(next));
    return next;
  }
}

export const FILE_TYPES: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.webm': 'video/webm', '.mp4': 'video/mp4', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf',
};
export const fileKind = (n: string) => { const t = FILE_TYPES[path.extname(n).toLowerCase()] ?? ''; return t.startsWith('image') ? 'image' : t.startsWith('video') ? 'video' : t.startsWith('font') ? 'font' : 'other'; };

const configSchema = z.object({
  layers: z.array(z.object({ id: z.number().int().min(1).max(999), name: z.string().max(40) })).min(1).max(40),
  channels: z.array(z.object({ id: z.string().regex(/^[\w-]{1,30}$/), name: z.string().max(40), width: z.number().int().min(16).max(8192), height: z.number().int().min(16).max(8192) })).min(1).max(10),
  /** after a take, the next item of the playlist is ready */
  autoNext: z.boolean(),
  vmixInput: z.string().max(60),
});
export type GfxConfig = z.infer<typeof configSchema>;
export const DEFAULT_CONFIG: GfxConfig = {
  layers: [{ id: 10, name: 'Full screen' }, { id: 20, name: 'Lower third' }, { id: 30, name: 'Bug' }, { id: 40, name: 'Ticker' }, { id: 50, name: 'Top' }],
  channels: [{ id: 'program', name: 'Program', width: 1920, height: 1080 }],
  autoNext: true,
  vmixInput: 'vanto_gfx',
};
