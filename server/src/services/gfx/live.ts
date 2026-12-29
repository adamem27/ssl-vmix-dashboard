// What is on air on the HTML graphics output, and the operator's actions on it. The server is the one truth: every
// output page and every live page shows this state. It is kept in a file, so a restart changes nothing on air.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { badRequest, notFound } from '../errors.js';
import type { GfxDataSource } from './data.js';
import type { GfxStore } from './store.js';

export interface OnAir {
  token: string; rev: number; layer: number;
  itemId: string | null; playlistId: string | null; name: string;
  template: any; values: Record<string, string>; data: Record<string, unknown>;
  state: 'in' | 'out'; at: number; outAt?: number; autoOutAt?: number;
}
export interface Cue { playlistId: string; itemId: string }
interface State { program: OnAir[]; cue: Cue | null; log: { at: number; text: string }[] }
export type TakeRef = { playlistId: string; itemId: string } | { templateId: string; values?: Record<string, string>; layer?: number | null; name?: string; duration?: number | null };

const outMs = (a: OnAir) => Math.min(20000, Math.max(0, Number(a.template?.timing?.out) || 0));

export class GfxLive {
  private s: State = { program: [], cue: null, log: [] };
  private cueAir: OnAir | null = null;
  private listeners = new Set<() => void>();
  private timer: NodeJS.Timeout | null = null;
  private saveTimer: NodeJS.Timeout | null = null;
  private refreshing = false;
  private lastRefresh = 0;
  private busy: Promise<unknown> = Promise.resolve();

  constructor(private store: GfxStore, private data: GfxDataSource, private opts: { file: string; now?: () => number; enabled?: () => boolean }) {
    try {
      const kept = JSON.parse(fs.readFileSync(opts.file, 'utf8')) as State;
      if (Array.isArray(kept.program)) this.s = { program: kept.program, cue: kept.cue ?? null, log: kept.log ?? [] };
    } catch { /* nothing kept yet */ }
  }
  now() { return this.opts.now ? this.opts.now() : Date.now(); }
  enabled() { return this.opts.enabled ? this.opts.enabled() : true; }

  start() {
    if (this.timer) return;
    void this.recue();
    this.timer = setInterval(() => void this.tick(), 250);
    this.timer.unref?.();
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; if (this.saveTimer) { clearTimeout(this.saveTimer); this.flush(); } }
  subscribe(fn: () => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  private changed() {
    for (const f of this.listeners) { try { f(); } catch { /* a closed page */ } }
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => { this.saveTimer = null; this.flush(); }, 200);
  }
  private flush() {
    try {
      fs.mkdirSync(path.dirname(this.opts.file), { recursive: true });
      const tmp = `${this.opts.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.s));
      fs.renameSync(tmp, this.opts.file);
    } catch { /* read-only disk: it still runs, only a restart forgets */ }
  }
  private note(text: string) { this.s.log.unshift({ at: this.now(), text }); this.s.log.length = Math.min(this.s.log.length, 50); }
  /** one action at a time: two keys pressed together never mix their steps */
  private serial<T>(f: () => Promise<T>): Promise<T> { const p = this.busy.then(f, f); this.busy = p.catch(() => undefined); return p; }
  private need() { if (!this.enabled()) throw badRequest('The HTML graphics module is off. Switch it on in Settings → Modules.'); }

  // ---------- views ----------
  /** What an output shows. preview: the program with the cued graphic on its layer. */
  view(channel: string) {
    const ch = this.store.config().channels.find((c) => c.id === channel) ?? { id: channel, width: 1920, height: 1080 };
    const off = !this.enabled();
    let layers = this.s.program;
    if (channel === 'preview' && this.cueAir) layers = [...layers.filter((l) => l.layer !== this.cueAir!.layer), this.cueAir];
    return { channel, now: this.now(), layers: off ? [] : layers, width: ch.width, height: ch.height, off };
  }
  status() {
    return { program: this.s.program, cue: this.s.cue, cueAir: this.cueAir, log: this.s.log.slice(0, 20), now: this.now(), enabled: this.enabled() };
  }

  // ---------- building what goes on air ----------
  private item(playlistId: string, itemId: string) {
    const pl = this.store.need('playlist', playlistId).json;
    const i = (pl.items as any[]).findIndex((x) => x.id === itemId);
    if (i < 0) throw notFound('Playlist item');
    return { pl, item: pl.items[i], index: i };
  }
  private async build(ref: TakeRef): Promise<OnAir> {
    let templateId: string, values: Record<string, string>, layer: number | null | undefined, name: string, duration: number | null | undefined, itemId: string | null = null, playlistId: string | null = null;
    if ('itemId' in ref) {
      const { item } = this.item(ref.playlistId, ref.itemId);
      ({ templateId, values, layer, name, duration } = item); itemId = item.id; playlistId = ref.playlistId;
    } else ({ templateId, values = {}, layer, name = '', duration } = ref);
    const tpl = this.store.need('template', templateId).json;
    const vals = { ...Object.fromEntries((tpl.fields ?? []).map((f: any) => [f.key, f.default ?? ''])), ...values };
    const data = await this.data.resolve(tpl.sources, vals);
    const at = this.now(), secs = duration ?? tpl.duration ?? 0;
    return {
      token: randomUUID(), rev: 1, layer: Math.round(layer ?? tpl.layer ?? 20), itemId, playlistId, name: name || tpl.name,
      template: tpl, values: vals, data, state: 'in', at, autoOutAt: secs > 0 ? at + secs * 1000 + (Number(tpl.timing?.in) || 0) : undefined,
    };
  }

  // ---------- actions ----------
  /** The cued graphic (or the one named) on air. Something on its layer goes out. */
  take(ref?: TakeRef) {
    return this.serial(async () => {
      this.need();
      const r = ref ?? this.s.cue;
      if (!r) throw badRequest('Nothing is cued: pick a graphic in the playlist first.');
      const air = await this.build(r);
      this.put(air);
      this.note(`IN  ${air.name} (layer ${air.layer})`);
      // the next one of the playlist is ready for the next take
      if ('itemId' in r && this.store.config().autoNext && (!ref || (this.s.cue && this.s.cue.itemId === r.itemId))) this.cueSibling(r.playlistId, r.itemId, 1);
      await this.recue(false);
      this.changed();
      return air;
    });
  }
  private put(air: OnAir) {
    const old = this.s.program.find((l) => l.layer === air.layer && l.state === 'in');
    this.s.program = this.s.program.filter((l) => l.layer !== air.layer);
    if (old) this.note(`OUT ${old.name} (replaced)`);
    this.s.program.push(air);
    this.s.program.sort((a, b) => a.layer - b.layer);
  }
  /** One layer out (with its Out animation). */
  out(layer: number) {
    this.need();
    const l = this.s.program.find((x) => x.layer === layer && x.state === 'in');
    if (!l) return false;
    l.state = 'out'; l.outAt = this.now(); l.autoOutAt = undefined;
    this.note(`OUT ${l.name} (layer ${layer})`);
    this.changed();
    return true;
  }
  outItem(itemId: string) { const l = this.s.program.find((x) => x.itemId === itemId && x.state === 'in'); return l ? this.out(l.layer) : false; }
  /** Everything out. */
  clear() {
    this.need();
    let n = 0;
    for (const l of this.s.program) if (l.state === 'in') { l.state = 'out'; l.outAt = this.now(); l.autoOutAt = undefined; n++; }
    if (n) { this.note('ALL OUT'); this.changed(); }
    return n;
  }
  /** On-air graphic gets new values: only what changed moves. */
  update(layer: number, values: Record<string, string>) {
    return this.serial(async () => {
      this.need();
      const l = this.s.program.find((x) => x.layer === layer && x.state === 'in');
      if (!l) throw badRequest(`Nothing is on air on layer ${layer}.`);
      l.values = { ...l.values, ...values };
      l.data = await this.data.resolve(l.template.sources, l.values);
      l.rev++;
      this.note(`UPDATE ${l.name}`);
      this.changed();
      return l;
    });
  }
  /** On air or not, by its playlist item: a key that brings it in and takes it out. */
  async toggle(playlistId: string, itemId: string) {
    if (this.s.program.some((x) => x.itemId === itemId && x.state === 'in')) { this.outItem(itemId); return 'out'; }
    await this.take({ playlistId, itemId });
    return 'in';
  }
  async cue(c: Cue | null) {
    if (c) this.item(c.playlistId, c.itemId);
    this.s.cue = c;
    const air = await this.recue(false);
    this.changed();
    return air;
  }
  private cueSibling(playlistId: string, itemId: string, step: 1 | -1) {
    const { pl, index } = this.item(playlistId, itemId);
    const n = pl.items.length;
    if (!n) return;
    let i = index + step;
    if (i >= n) i = pl.loop || pl.mode === 'auto' ? 0 : n - 1;
    if (i < 0) i = 0;
    this.s.cue = { playlistId, itemId: pl.items[i].id };
  }
  async next(step: 1 | -1 = 1) {
    const c = this.s.cue;
    if (c) this.cueSibling(c.playlistId, c.itemId, step);
    const air = await this.recue(false);
    this.changed();
    return air;
  }
  /** The cued graphic for the preview output, drawn again (its playlist or its data changed). */
  async recue(notify = true) {
    const c = this.s.cue;
    let air: OnAir | null = null;
    if (c) { try { air = await this.build(c); air.autoOutAt = undefined; } catch { this.s.cue = null; } }
    // the same cue with the same look keeps its token: the preview does not play its In again
    if (air && this.cueAir && this.cueAir.itemId === air.itemId && this.cueAir.playlistId === air.playlistId) {
      if (JSON.stringify([air.template, air.values, air.data, air.layer]) === JSON.stringify([this.cueAir.template, this.cueAir.values, this.cueAir.data, this.cueAir.layer])) return this.cueAir;
      air = { ...air, token: this.cueAir.token, rev: this.cueAir.rev + 1, at: this.cueAir.at };
    }
    this.cueAir = air;
    if (notify) this.changed();
    return air;
  }
  /** A playlist was saved or deleted: on air stays as it is, the cue follows. */
  playlistChanged() { return this.recue(); }

  // ---------- time ----------
  private async tick() {
    const t = this.now();
    let dirty = false;
    // gone out: forgotten once the Out has surely played
    const keep = this.s.program.filter((l) => !(l.state === 'out' && (l.outAt ?? 0) + outMs(l) + 1500 < t));
    if (keep.length !== this.s.program.length) { this.s.program = keep; dirty = true; }
    for (const l of this.s.program) {
      if (l.state !== 'in' || !l.autoOutAt || l.autoOutAt > t) continue;
      l.autoOutAt = undefined;
      const pl = l.playlistId ? this.store.get('playlist', l.playlistId)?.json : null;
      const idx = pl ? (pl.items as any[]).findIndex((x) => x.id === l.itemId) : -1;
      if (pl && pl.mode === 'auto' && idx >= 0 && this.enabled()) {
        const nextIdx = idx + 1 < pl.items.length ? idx + 1 : pl.loop ? 0 : -1;
        if (nextIdx >= 0 && pl.items[nextIdx].id !== l.itemId) { void this.take({ playlistId: l.playlistId!, itemId: pl.items[nextIdx].id }).catch(() => undefined); continue; }
      }
      l.state = 'out'; l.outAt = t; dirty = true;
      this.note(`OUT ${l.name} (time)`);
    }
    if (dirty) this.changed();
    if (t - this.lastRefresh > 2000) { this.lastRefresh = t; await this.refresh(); }
  }
  /** The data of what is on air, read again: a new result or a new name moves on air by itself. */
  async refresh() {
    if (this.refreshing || !this.enabled()) return;
    this.refreshing = true;
    try {
      let dirty = false;
      for (const l of this.s.program) {
        if (l.state !== 'in' || !(l.template.sources?.length)) continue;
        const d = await this.data.resolve(l.template.sources, l.values);
        if (JSON.stringify(d) !== JSON.stringify(l.data)) { l.data = d; l.rev++; dirty = true; }
      }
      if (this.cueAir?.template.sources?.length) {
        const d = await this.data.resolve(this.cueAir.template.sources, this.cueAir.values);
        if (JSON.stringify(d) !== JSON.stringify(this.cueAir.data)) { this.cueAir = { ...this.cueAir, data: d, rev: this.cueAir.rev + 1 }; dirty = true; }
      }
      if (dirty) this.changed();
    } finally { this.refreshing = false; }
  }
}
