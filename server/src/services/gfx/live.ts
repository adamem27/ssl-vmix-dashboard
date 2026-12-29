// What is on air on the HTML graphics output, and the operator's actions on it. The server is the one truth: every
// output page and every live page shows this state. It is kept in a file, so a restart changes nothing on air.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { badRequest, notFound } from '../errors.js';
import { isTrackingSheet } from '../tracking/sheets.js';
import type { GfxDataSource } from './data.js';
import type { ChannelDef, GfxStore, LayerDef } from './store.js';

type Values = Record<string, string>;
type Lang = Record<string, Values>;

export interface OnAir {
  token: string; rev: number; layer: number;
  itemId: string | null; playlistId: string | null; name: string;
  template: any; values: Values; data: Record<string, unknown>;
  /** what a language says instead of the main values: { esp: { name: '…' } } */
  lang: Lang;
  /** the data of each language (kept on the server: an output gets only its own) */
  langData?: Record<string, Record<string, unknown>>;
  /** the outputs it is on; null = every output */
  outputs: string[] | null;
  /** the languages picked for its take (null = all): an automatic playlist goes on there */
  to?: string[] | null;
  /** a language without a text of its own does not show it */
  ownOnly?: boolean;
  state: 'in' | 'out'; at: number; outAt?: number; autoOutAt?: number;
}
export interface Cue { playlistId: string; itemId: string }
interface State { program: OnAir[]; cue: Cue | null; log: { at: number; text: string }[];
  /** the outputs the next key goes to (null = all); once, unless held */
  to: string[] | null; hold: boolean;
  /** outputs that show nothing now, whatever is on air */
  muted: string[];
}
export type TakeRef = { playlistId: string; itemId: string } | { templateId: string; values?: Values; lang?: Lang; ownOnly?: boolean; outputs?: string[] | null; layer?: number | null; name?: string; duration?: number | null };

/**
 * The values of one language: its own ones, then the graphic's translated default (only while the main value is the
 * default too), then the main ones.
 */
export function langValues(tpl: any, values: Values, own: Values | undefined, lang: string): Values {
  const out = { ...values };
  for (const f of tpl.fields ?? []) { const d = f.i18n?.[lang]; if (d && (values[f.key] ?? f.default ?? '') === (f.default ?? '')) out[f.key] = d; }
  return { ...out, ...own };
}
const outMs = (a: OnAir) => Math.min(20000, Math.max(0, Number(a.template?.timing?.out) || 0));

export class GfxLive {
  private s: State = { program: [], cue: null, log: [], to: null, hold: false, muted: [] };
  /** the cued graphic, with the ones that go on air together with it */
  private cueAirs: OnAir[] = [];
  private listeners = new Set<() => void>();
  private timer: NodeJS.Timeout | null = null;
  private saveTimer: NodeJS.Timeout | null = null;
  private refreshing = false;
  private lastRefresh = 0;
  private busy: Promise<unknown> = Promise.resolve();

  constructor(private store: GfxStore, private data: GfxDataSource, private opts: { file: string; now?: () => number; enabled?: () => boolean }) {
    try {
      const kept = JSON.parse(fs.readFileSync(opts.file, 'utf8')) as State;
      if (Array.isArray(kept.program)) this.s = { program: kept.program.map((l) => ({ ...l, lang: l.lang ?? {}, outputs: l.outputs ?? null })), cue: kept.cue ?? null, log: kept.log ?? [], to: kept.to ?? null, hold: !!kept.hold, muted: kept.muted ?? [] };
    } catch { /* nothing kept yet */ }
  }
  now() { return this.opts.now ? this.opts.now() : Date.now(); }
  /** What is on air by name, for the strip on top of every page. */
  names() { return this.enabled() ? this.s.program.filter((o) => o.state === 'in').map((o) => ({ token: o.token, name: o.name, layer: o.layer })) : []; }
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

  // ---------- outputs and layers ----------
  private channels(): ChannelDef[] { return this.store.config().channels.filter((c) => !c.off); }
  private layerDef(id: number): LayerDef | undefined { return this.store.config().layers.find((l) => l.id === id); }
  /** On this output? Its own outputs and those of its layer both have to say so. */
  private on(a: OnAir, ch: string) {
    if (a.ownOnly) { const l = this.channels().find((c) => c.id === ch)?.lang; if (l && !Object.keys(a.lang[l] ?? {}).length) return false; }
    const lo = this.layerDef(a.layer)?.outputs; return (!a.outputs || a.outputs.includes(ch)) && (!lo?.length || lo.includes(ch));
  }
  /** Outputs of a graphic that are also picked; null = every one, [] = none. */
  private meet(a: string[] | null, to: string[] | null) { return !to ? a : !a ? [...to] : a.filter((x) => to.includes(x)); }
  /** The outputs picked for this key. Used once, then all of them again, unless held. */
  private useTo(): string[] | null { const t = this.s.to; if (t && !this.s.hold) this.s.to = null; return t; }
  /** The next key (take, out, all out) only to these outputs. */
  sendTo(to: string[] | null, hold?: boolean) {
    const ids = this.channels().map((c) => c.id), t = to?.filter((x) => ids.includes(x)) ?? null;
    this.s.to = !t?.length || ids.every((x) => t.includes(x)) ? null : t;
    if (hold !== undefined) this.s.hold = hold;
    this.changed();
  }
  /** These outputs show nothing; what is on air goes on underneath and comes back when they are shown again. */
  mute(muted: string[]) {
    const now = this.channels().map((c) => c.id).filter((x) => muted.includes(x));
    for (const x of now) if (!this.s.muted.includes(x)) this.note(`HIDDEN ${x}`);
    for (const x of this.s.muted) if (!now.includes(x)) this.note(`SHOWN ${x}`);
    this.s.muted = now;
    this.changed();
  }
  /** Taken off these outputs (null: all of them). True when it is left on none. */
  private leave(a: OnAir, from: string[] | null): boolean {
    if (!from) return true;
    const rest = (a.outputs ?? this.channels().map((c) => c.id)).filter((c) => !from.includes(c));
    if (rest.length) a.outputs = rest;
    return !rest.length;
  }
  /** `air` on top of `program`: what it takes out goes, only on the outputs it is on itself. */
  private place(program: OnAir[], air: OnAir, note?: (t: string) => void): OnAir[] {
    const takes = this.layerDef(air.layer)?.takesOut ?? [];
    const out: OnAir[] = [];
    for (const l of program) {
      if (l.layer === air.layer) {
        if (l.state !== 'in') continue;
        if (this.leave(l, air.outputs)) { note?.(`OUT ${l.name} (replaced)`); continue; }
      } else if (l.state === 'in' && takes.includes(l.layer) && this.leave(l, air.outputs)) { this.fadeOut(l); note?.(`OUT ${l.name} (layer ${air.layer} came in)`); }
      out.push(l);
    }
    return [...out, air].sort((a, b) => a.layer - b.layer);
  }
  private fadeOut(l: OnAir) { l.state = 'out'; l.outAt = this.now(); l.autoOutAt = undefined; }

  // ---------- views ----------
  /** What an output shows, in its language. preview (or preview-<output>): the same with the cued graphics on their layers. */
  view(channel: string) {
    const pv = /^preview(?:-(.+))?$/.exec(channel), id = pv ? pv[1] ?? 'program' : channel;
    const cfg = this.store.config();
    const ch: ChannelDef = cfg.channels.find((c) => c.id === id) ?? { id, name: id, width: 1920, height: 1080 };
    const off = !this.enabled(), muted = this.s.muted.includes(ch.id) || !!ch.off;
    let all = this.s.program;
    if (pv && this.cueAirs.length) { all = all.map((l) => ({ ...l })); for (const c of this.cueAirs) { const outputs = this.meet(c.outputs, this.s.to); if (!outputs || outputs.length) all = this.place(all, { ...c, outputs }); } }
    // one graphic a layer: the one on air wins over one still going out
    const by = new Map<number, OnAir>();
    for (const l of all) if (this.on(l, ch.id) && (l.state === 'in' || !by.has(l.layer))) by.set(l.layer, l);
    const lang = ch.lang ?? '';
    const layers = [...by.values()].map(({ lang: own, langData, outputs: _o, to: _t, ownOnly: _w, ...l }) => ({
      ...l, values: lang ? langValues(l.template, l.values, own[lang], lang) : l.values, data: { ...(langData?.[lang] ?? l.data), lang, output: ch.id },
    }));
    const look = Object.fromEntries(cfg.layers.filter((l) => l.x || l.y || (l.scale ?? 100) !== 100 || (l.opacity ?? 100) !== 100 || l.replace).map((l) => [l.id, { x: l.x ?? 0, y: l.y ?? 0, scale: l.scale ?? 100, opacity: l.opacity ?? 100, replace: l.replace }]));
    return { channel, now: this.now(), layers: off || muted ? [] : layers, look, width: ch.width, height: ch.height, off };
  }
  status() {
    const slim = ({ langData: _d, ...l }: OnAir) => l;
    return { program: this.s.program.map(slim), cue: this.s.cue, cueAirs: this.cueAirs.map(slim), log: this.s.log.slice(0, 20), now: this.now(), enabled: this.enabled(), to: this.s.to, hold: this.s.hold, muted: this.s.muted };
  }
  /** The layers or the outputs were changed in the settings. */
  configChanged() {
    const ids = this.channels().map((c) => c.id), t = this.s.to?.filter((x) => ids.includes(x));
    this.s.to = t?.length ? t : null;
    this.s.muted = this.s.muted.filter((x) => ids.includes(x));
    return this.recue();
  }

  // ---------- building what goes on air ----------
  private item(playlistId: string, itemId: string) {
    const pl = this.store.need('playlist', playlistId).json;
    const i = (pl.items as any[]).findIndex((x) => x.id === itemId);
    if (i < 0) throw notFound('Playlist item');
    return { pl, item: pl.items[i], index: i };
  }
  /** The items that go on air together with this one: those right after it marked so. */
  private together(playlistId: string, itemId: string): TakeRef[] {
    const { pl, index } = this.item(playlistId, itemId), out: TakeRef[] = [];
    for (let i = index + 1; i < pl.items.length && pl.items[i].together; i++) out.push({ playlistId, itemId: pl.items[i].id });
    return out;
  }
  /** The data for the main values and for each language of the outputs. */
  private async resolveAll(tpl: any, values: Values, lang: Lang) {
    const data = await this.data.resolve(tpl.sources, { ...values, lang: '' });
    const langData: Record<string, Record<string, unknown>> = {};
    for (const l of new Set(this.channels().map((c) => c.lang).filter((x): x is string => !!x))) langData[l] = await this.data.resolve(tpl.sources, { ...langValues(tpl, values, lang[l], l), lang: l });
    return { data, langData };
  }
  private async build(ref: TakeRef): Promise<OnAir> {
    let ownOnly: boolean | undefined, lang: Lang | undefined, outputs: string[] | null | undefined;
    let templateId: string, values: Values, layer: number | null | undefined, name: string, duration: number | null | undefined, itemId: string | null = null, playlistId: string | null = null;
    if ('itemId' in ref) {
      const { item } = this.item(ref.playlistId, ref.itemId);
      ({ templateId, values, lang, ownOnly, outputs, layer, name, duration } = item); itemId = item.id; playlistId = ref.playlistId;
    } else ({ templateId, values = {}, lang, ownOnly, outputs, layer, name = '', duration } = ref);
    const tpl = this.store.need('template', templateId).json;
    const vals = { ...Object.fromEntries((tpl.fields ?? []).map((f: any) => [f.key, f.default ?? ''])), ...values };
    const { data, langData } = await this.resolveAll(tpl, vals, lang ?? {});
    const n = Math.round(layer ?? tpl.layer ?? 6);
    const at = this.now(), secs = duration ?? (tpl.duration || this.layerDef(n)?.duration || 0);
    return {
      lang: lang ?? {}, langData, ownOnly: ownOnly || undefined, outputs: outputs?.length ? [...outputs] : null,
      token: randomUUID(), rev: 1, layer: n, itemId, playlistId, name: name || tpl.name,
      template: tpl, values: vals, data, state: 'in', at, autoOutAt: secs > 0 ? at + secs * 1000 + (Number(tpl.timing?.in) || 0) : undefined,
    };
  }

  // ---------- actions ----------
  /** The cued graphic (or the one named) on air. Something on its layer goes out. */
  take(ref?: TakeRef, auto?: { to: string[] | null }) {
    return this.serial(async () => {
      this.need();
      const r = ref ?? this.s.cue;
      if (!r) throw badRequest('Nothing is cued: pick a graphic in the playlist first.');
      const refs = [r, ...('itemId' in r ? this.together(r.playlistId, r.itemId) : [])];
      const airs: OnAir[] = [];
      for (const x of refs) airs.push(await this.build(x)); // all of them ready first, then on air in one step
      const to = auto ? auto.to : this.s.to;
      const going = airs.map((a) => ({ ...a, to, outputs: this.meet(a.outputs, to) })).filter((a) => !a.outputs || a.outputs.length);
      if (!going.length) throw badRequest(`"${airs[0].name}" does not go to ${to!.join(', ')}. Pick another language, or change its outputs.`);
      if (!auto) this.useTo();
      for (const a of going) {
        a.autoOutAt = a.autoOutAt && this.now() + (a.autoOutAt - a.at); a.at = this.now();
        this.s.program = this.place(this.s.program, a, (t) => this.note(t));
        this.note(`IN  ${a.name} (layer ${a.layer}${a.outputs ? `, ${a.outputs.join(' ')}` : ''})`);
      }
      const air = going[0];
      // the next one of the playlist is ready for the next take
      if ('itemId' in r && this.store.config().autoNext && (!ref || (this.s.cue && this.s.cue.itemId === r.itemId))) this.cueSibling(r.playlistId, r.itemId, 1);
      await this.recue(false);
      this.changed();
      return air;
    });
  }
  /** One layer out (with its Out animation): on one output, or on the ones picked, or on all. */
  out(layer: number, output?: string) { return this.outWhere((l) => l.layer === layer, output); }
  outItem(itemId: string) { return this.outWhere((l) => l.itemId === itemId); }
  private outWhere(which: (l: OnAir) => boolean, output?: string) {
    this.need();
    const from = output ? [output] : this.useTo();
    let n = 0;
    for (const l of this.s.program) if (which(l)) n += this.outOne(l, from);
    this.changed();
    return n > 0;
  }
  private outOne(l: OnAir, from: string[] | null): number {
    if (l.state !== 'in' || (from && !from.some((o) => this.on(l, o)))) return 0;
    if (this.leave(l, from)) this.fadeOut(l);
    this.note(`OUT ${l.name} (layer ${l.layer}${from ? `, ${from.join(' ')}` : ''})`);
    return 1;
  }
  /** Everything out, but for the layers set to stay (a clock, a logo); `all` takes those too. With an output, or some picked: only there. */
  clear(opts: { all?: boolean; output?: string } = {}) {
    this.need();
    const from = opts.output ? [opts.output] : this.useTo();
    let n = 0;
    for (const l of this.s.program) {
      if (l.state !== 'in' || (from && !from.some((o) => this.on(l, o))) || (!opts.all && this.layerDef(l.layer)?.keep)) continue;
      if (this.leave(l, from)) this.fadeOut(l);
      n++;
    }
    if (n) this.note(`ALL OUT${from ? ` (${from.join(' ')})` : ''}`);
    this.changed();
    return n;
  }
  /** On air on other outputs than before: it comes in on the new ones and goes out of the others. */
  route(token: string, outputs: string[] | null) {
    this.need();
    const a = this.s.program.find((x) => x.token === token && x.state === 'in');
    if (!a) throw badRequest('This graphic is not on air any more.');
    if (outputs && !outputs.length) { this.outOne(a, null); return this.changed(); }
    const others = this.s.program.filter((x) => x !== a);
    a.outputs = outputs;
    this.s.program = this.place(others, a, (t) => this.note(t));
    this.note(`${a.name}: on ${outputs ? outputs.join(' ') : 'every output'}`);
    this.changed();
  }
  /** On-air graphic gets new values: only what changed moves. */
  update(at: { layer?: number; token?: string }, values: Values, lang?: Lang) {
    return this.serial(async () => {
      this.need();
      const l = this.s.program.find((x) => x.state === 'in' && (at.token ? x.token === at.token : x.layer === at.layer));
      if (!l) throw badRequest(at.token ? 'This graphic is not on air any more.' : `Nothing is on air on layer ${at.layer}.`);
      l.values = { ...l.values, ...values };
      if (lang) l.lang = lang;
      Object.assign(l, await this.resolveAll(l.template, l.values, l.lang));
      l.rev++;
      this.note(`UPDATE ${l.name}`);
      this.changed();
      return l;
    });
  }
  /** On air or not, by its playlist item: a key that brings it in and takes it out. */
  async toggle(playlistId: string, itemId: string) {
    const to = this.s.to, mine = this.s.program.filter((x) => x.itemId === itemId && x.state === 'in');
    // with languages picked: out when it is on air on all of them, else in on them
    if (to ? to.every((o) => mine.some((x) => this.on(x, o))) : mine.length) {
      const ids = [itemId, ...this.together(playlistId, itemId).map((x) => ('itemId' in x ? x.itemId : ''))];
      this.outWhere((l) => !!l.itemId && ids.includes(l.itemId));
      return 'out';
    }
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
    // the ones that go together with the item before them are not a step of their own
    let i = index;
    for (let guard = 0; guard < n; guard++) {
      i += step;
      if (i >= n) i = pl.loop || pl.mode === 'auto' ? 0 : -1;
      if (i <= 0 || !pl.items[i].together) break;
    }
    if (i < 0) i = step > 0 ? index : 0;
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
    let airs: OnAir[] = [];
    if (c) {
      try { for (const x of [c, ...this.together(c.playlistId, c.itemId)]) airs.push({ ...(await this.build(x)), autoOutAt: undefined }); } catch { this.s.cue = null; airs = []; }
    }
    // the same cue with the same look keeps its token: the preview does not play its In again
    const look = (a: OnAir) => JSON.stringify([a.template, a.values, a.lang, a.data, a.langData, a.layer, a.outputs]);
    this.cueAirs = airs.map((a) => {
      const had = this.cueAirs.find((x) => x.itemId === a.itemId && x.playlistId === a.playlistId);
      return !had ? a : look(had) === look(a) ? had : { ...a, token: had.token, rev: had.rev + 1, at: had.at };
    });
    if (notify) this.changed();
    return this.cueAirs[0] ?? null;
  }
  /** A playlist was saved or deleted: on air stays as it is, the cue follows. */
  playlistChanged() { return this.recue(); }

  // ---------- time ----------
  /** something on air or cued shows the race: read every second, as the tracking is */
  private racing() { return [...this.s.program, ...this.cueAirs].some((l) => l.state === 'in' && (l.template.sources ?? []).some((x: any) => isTrackingSheet(x.sheet) || (x.kind === 'title' && /^trk_/.test(x.sheet ?? '')))); }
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
      if (pl && pl.mode === 'auto' && idx >= 0 && !(idx > 0 && pl.items[idx].together) && this.enabled()) {
        let nextIdx = idx + 1;
        while (pl.items[nextIdx]?.together) nextIdx++;
        if (nextIdx >= pl.items.length) nextIdx = pl.loop ? 0 : -1;
        if (nextIdx >= 0 && pl.items[nextIdx].id !== l.itemId) { void this.take({ playlistId: l.playlistId!, itemId: pl.items[nextIdx].id }, { to: l.to ?? null }).catch(() => undefined); continue; }
      }
      l.state = 'out'; l.outAt = t; dirty = true;
      this.note(`OUT ${l.name} (time)`);
    }
    if (dirty) this.changed();
    if (t - this.lastRefresh > (this.racing() ? 900 : 2000)) { this.lastRefresh = t; await this.refresh(); }
  }
  /** The data of what is on air, read again: a new result or a new name moves on air by itself. */
  async refresh() {
    if (this.refreshing || !this.enabled()) return;
    this.refreshing = true;
    try {
      let dirty = false;
      const fresh = async (l: OnAir) => {
        const d = await this.resolveAll(l.template, l.values, l.lang);
        if (JSON.stringify([d.data, d.langData]) === JSON.stringify([l.data, l.langData])) return;
        Object.assign(l, d); l.rev++; dirty = true;
      };
      for (const l of this.s.program) if (l.state === 'in') await fresh(l);
      for (const l of this.cueAirs) await fresh(l);
      if (dirty) this.changed();
    } finally { this.refreshing = false; }
  }
}
