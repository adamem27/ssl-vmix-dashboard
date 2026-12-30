// The dashboard's data for the HTML graphics: the same sheets vMix gets (Teams, Sailors, Results, …), with every
// picture path turned into an address the output page can load. Plus JSON from any web address.
import path from 'node:path';
import { getSetting } from '../../db/db.js';
import type { AssetCtx } from '../assets.js';
import { titleKey } from './fromTitle.js';
import { localCandidate } from '../paths.js';
import { isTrackingSheet, type LiveSheet } from '../tracking/sheets.js';
import { allSheets } from '../workbook.js';

export interface Source { key: string; kind: 'sheet' | 'url' | 'title'; sheet?: string; column?: string; value?: string; many?: boolean; sortBy?: string; limit?: number; row?: number; url?: string; path?: string }
type Row = Record<string, string>;

/** {{key}} with the values typed in (the server needs only this much of the placeholders). */
export function fillValues(s: string | undefined, values: Record<string, string>): string {
  return (s ?? '').replace(/\{\{\s*([\w-]+)\s*(?:\|[^{}]*)?\}\}/g, (_m, k: string) => values[k] ?? '');
}
const looksLikePath = (v: string) => /^([a-zA-Z]:[\\/]|\\\\|\/)/.test(v) && /\.(png|jpe?g|webp|gif|svg|webm|mp4|mov)$/i.test(v);

export class GfxDataSource {
  private cache: { sig: string; at: number; sheets: Map<string, Row[]> } | null = null;
  private urls = new Map<string, { at: number; data: unknown; pending?: Promise<unknown> }>();
  /** sheets that change by the second (the race of TRACKING GFX): asked for only by name, never kept */
  extra: (() => LiveSheet[]) | null = null;
  /** the fields the dashboard sends to a vMix title (Show control's graphic id), as "POS 1.Text" → value */
  titles: ((graphic: string) => Map<string, string> | null) | null = null;
  constructor(private ctx: AssetCtx, private fetcher: typeof fetch = fetch) {}

  /** A picture path of a sheet → /gfx/asset/… (only inside the assets folder). */
  assetUrl(v: string): string {
    const root = getSetting(this.ctx.db, 'paths.vmixAssetsRoot');
    const local = localCandidate(v, root, this.ctx.assetsDir);
    if (!local) return v;
    const base = path.resolve(this.ctx.assetsDir) + path.sep, abs = path.resolve(local);
    if (!abs.startsWith(base)) return v;
    return '/gfx/asset/' + abs.slice(base.length).split(path.sep).map(encodeURIComponent).join('/');
  }

  private sig() { return String((this.ctx.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n); }
  /** Every sheet, made again only when the database changed (or after a minute, for the clock-based ones). */
  sheets(): Map<string, Row[]> {
    const sig = this.sig();
    if (this.cache && this.cache.sig === sig && Date.now() - this.cache.at < 60_000) return this.cache.sheets;
    const m = new Map<string, Row[]>();
    try {
      for (const s of allSheets(this.ctx)) m.set(s.name, this.pictures(s.rows));
    } catch { /* no event yet: no sheets */ }
    this.cache = { sig, at: Date.now(), sheets: m };
    return m;
  }
  private pictures(rows: Record<string, unknown>[]): Row[] {
    return rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => { const t = String(v ?? ''); return [k, looksLikePath(t) ? this.assetUrl(t) : t]; })));
  }
  private live(): LiveSheet[] { try { return (this.extra?.() ?? []).map((s) => ({ ...s, rows: this.pictures(s.rows) })); } catch { return []; } }
  /** The same as one row, by loose names (pos1): text and picture fields. */
  title(graphic: string): Row {
    try {
      const f = [...(this.titles?.(graphic) ?? [])].filter(([k]) => /\.(Text|Source)$/.test(k) && !k.startsWith('~'));
      return this.pictures([Object.fromEntries(f.map(([k, v]) => [titleKey(k), v]))])[0];
    } catch { return {}; }
  }
  /** What a template can pick from: each sheet's columns and a few rows. */
  catalog() {
    return [...this.sheets().entries()].map(([name, rows]) => ({ name, columns: rows[0] ? Object.keys(rows[0]) : [], count: rows.length, sample: rows.slice(0, 3) }))
      .concat(this.live().map((s) => ({ name: s.name, columns: s.columns, count: s.rows.length, sample: s.rows.slice(0, 3) })));
  }
  teams() { return (this.sheets().get('Teams') ?? []).map((r) => ({ code: r.Code, name: r.Name })).filter((t) => t.code); }
  groups() { return [...new Set((this.sheets().get('Results') ?? []).map((r) => r.Group).filter(Boolean))]; }

  private async url(u: string): Promise<unknown> {
    const c = this.urls.get(u);
    if (c && Date.now() - c.at < 5000) return c.data;
    if (c?.pending) return c.pending;
    const p = (async () => {
      try {
        const r = await this.fetcher(u, { signal: AbortSignal.timeout(4000), headers: { accept: 'application/json' } });
        const data = r.ok ? await r.json() : c?.data ?? null;
        this.urls.set(u, { at: Date.now(), data });
        return data;
      } catch { this.urls.set(u, { at: Date.now(), data: c?.data ?? null }); return c?.data ?? null; }
    })();
    this.urls.set(u, { at: c?.at ?? 0, data: c?.data ?? null, pending: p });
    return p;
  }

  /** The values typed in, and each source's row (or rows) found with them. */
  async resolve(sources: Source[] | undefined, values: Record<string, string>): Promise<Record<string, unknown>> {
    const out: Record<string, unknown> = { ...values };
    const race = (sources ?? []).some((s) => s.kind === 'sheet' && isTrackingSheet(s.sheet)) ? new Map(this.live().map((s) => [s.name, s.rows])) : null;
    for (const s of sources ?? []) {
      if (s.kind === 'url') {
        const u = fillValues(s.url, values).trim();
        if (!/^https?:\/\//i.test(u)) { out[s.key] = s.many ? [] : {}; continue; }
        let d = await this.url(u);
        for (const k of (s.path ?? '').split('.').filter(Boolean)) d = d && typeof d === 'object' ? (d as Record<string, unknown>)[k] : undefined;
        out[s.key] = s.many ? (Array.isArray(d) ? d.slice(0, s.limit || 1000) : []) : (Array.isArray(d) ? d[0] ?? {} : d ?? {});
        continue;
      }
      if (s.kind === 'title') { out[s.key] = this.title(s.sheet ?? ''); continue; }
      let rows = race?.get(s.sheet ?? '') ?? this.sheets().get(s.sheet ?? '') ?? [];
      const want = fillValues(s.value, values).trim().toLowerCase();
      if (s.column) rows = rows.filter((r) => String(r[s.column!] ?? '').trim().toLowerCase() === want);
      if (s.sortBy) {
        const desc = s.sortBy.startsWith('-'), col = desc ? s.sortBy.slice(1) : s.sortBy;
        rows = [...rows].sort((a, b) => {
          const x = a[col] ?? '', y = b[col] ?? '', nx = Number(x), ny = Number(y);
          if ((x === '') !== (y === '')) return x === '' ? 1 : -1; // empty ones last either way
          const c = Number.isFinite(nx) && Number.isFinite(ny) ? nx - ny : x.localeCompare(y);
          return desc ? -c : c;
        });
      }
      if (s.limit) rows = rows.slice(0, s.limit);
      out[s.key] = s.many ? rows : rows[(s.row ?? 1) - 1] ?? {};
    }
    return out;
  }
}
