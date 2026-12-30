// Defaults, data placeholders ({{team.Name}}) and timings of a graphic. Shared by the editor, the live page and the output.
import type { Anim, ElementType, GfxData, GfxElement, GfxField, GfxTemplate } from './types';

export const uid = (p = 'e') => `${p}${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-3)}`;

export const NO_ANIM: Anim = { preset: 'none', delay: 0, dur: 400, ease: 'out' };

export function newElement(type: ElementType, over: Partial<GfxElement> = {}): GfxElement {
  const base: GfxElement = {
    id: uid(), name: type[0].toUpperCase() + type.slice(1), type,
    x: 160, y: 760, w: 600, h: 120, rotation: 0, opacity: 1,
    fill: { kind: 'none', color: '#1A2160', color2: '#2B3590', angle: 90 },
    radius: 0, border: { width: 0, color: '#ffffff' }, shadow: { on: false, x: 0, y: 8, blur: 24, color: 'rgba(0,0,0,.35)' },
    in: { preset: 'fade', delay: 0, dur: 400, ease: 'out' },
    out: { preset: 'fade', delay: 0, dur: 300, ease: 'in' },
    loop: { preset: 'none', dur: 2000, delay: 0 },
    change: { preset: 'crossfade', dur: 350 },
  };
  if (type === 'rect') Object.assign(base, { name: 'Box', fill: { ...base.fill, kind: 'solid' }, in: { preset: 'wipe', dir: 'right', delay: 0, dur: 500, ease: 'expo' }, out: { preset: 'wipe', dir: 'left', delay: 0, dur: 350, ease: 'in' } });
  if (type === 'text') Object.assign(base, { name: 'Text', h: 70, text: 'Text', font: 'Inter Variable', size: 48, weight: 700, color: '#ffffff', align: 'left', valign: 'middle', spacing: 0, lineHeight: 1.1, upper: false, fit: 'shrink', padX: 0, in: { preset: 'slideFade', dir: 'up', dist: 30, delay: 150, dur: 450, ease: 'out' } });
  if (type === 'image') Object.assign(base, { name: 'Picture', w: 200, h: 200, src: '', objectFit: 'contain' });
  if (type === 'video') Object.assign(base, { name: 'Video', w: 640, h: 360, src: '', objectFit: 'contain', loopVideo: true, in: { ...NO_ANIM }, out: { preset: 'fade', delay: 0, dur: 300, ease: 'in' } });
  if (type === 'group') Object.assign(base, { name: 'Group', children: [], in: { ...NO_ANIM }, out: { ...NO_ANIM } });
  if (type === 'list') Object.assign(base, { name: 'List', h: 480, source: 'rows', max: 8, gap: 6, vertical: true, rowSize: 54, children: [], in: { preset: 'slideFade', dir: 'right', dist: 40, delay: 200, dur: 400, ease: 'out', stagger: 70 }, out: { preset: 'fade', delay: 0, dur: 250, ease: 'in', stagger: 30 } });
  if (type === 'ticker') Object.assign(base, { name: 'Ticker', w: 1600, h: 60, text: 'First news\nSecond news', font: 'Inter Variable', size: 32, weight: 600, color: '#ffffff', speed: 120, separator: '   •   ', tickerMode: 'crawl', flipSeconds: 5, valign: 'middle', align: 'left', clip: true });
  if (type === 'clock') Object.assign(base, { name: 'Clock', w: 200, h: 60, font: 'Inter Variable', size: 40, weight: 700, color: '#ffffff', align: 'center', valign: 'middle', clock: 'time', clockFormat: 'HH:mm', timezone: '', target: '' });
  return { ...base, ...over };
}

export function newTemplate(name = 'New graphic'): GfxTemplate {
  return { id: uid('t'), name, category: 'Lower thirds', width: 1920, height: 1080, layer: 6, duration: 0, replace: 'sequential', fields: [], sources: [], elements: [] };
}

export const fieldDefault = (f: GfxField) => f.default ?? '';
export function defaultValues(t: GfxTemplate): Record<string, string> {
  return Object.fromEntries((t.fields ?? []).map((f) => [f.key, fieldDefault(f)]));
}

/** The values of one language: its own, then the graphic's translated default, then the main ones (as the server does). */
export function langValues(t: GfxTemplate, values: Record<string, string>, own: Record<string, string> | undefined, lang: string): Record<string, string> {
  const out = { ...values };
  if (lang) for (const f of t.fields ?? []) { const d = f.i18n?.[lang]; if (d && (values[f.key] ?? fieldDefault(f)) === fieldDefault(f)) out[f.key] = d; }
  return { ...out, ...(lang ? own : undefined), lang };
}

// ---------- placeholders ----------
const PH = /\{\{\s*([^{}|]+?)\s*(?:\|\s*([^{}]*?)\s*)?\}\}/g;

/** The value at "team.Flag big" or "rows.0.Team" in the data. */
export function lookup(data: GfxData, path: string): unknown {
  if (path in data) return data[path];
  const parts = path.split('.');
  let cur: unknown = data;
  for (let i = 0; i < parts.length; i++) {
    if (cur == null || typeof cur !== 'object') return undefined;
    const o = cur as Record<string, unknown>;
    // a key may hold a dot itself: try the longest key first
    let hit = false;
    for (let j = parts.length; j > i; j--) {
      const k = parts.slice(i, j).join('.');
      if (k in o) { cur = o[k]; i = j - 1; hit = true; break; }
    }
    if (!hit) return undefined;
  }
  return cur;
}

const asText = (v: unknown): string => v == null ? '' : typeof v === 'object' ? (Array.isArray(v) ? v.map(asText).join(', ') : '') : String(v);

function applyFilter(s: string, f: string): string {
  const [name, ...rest] = f.split(':');
  const arg = rest.join(':').replace(/^\s*"(.*)"\s*$/, '$1');
  switch (name.trim()) {
    case 'upper': return s.toLocaleUpperCase();
    case 'lower': return s.toLocaleLowerCase();
    case 'title': return s.toLocaleLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_m, a, b) => a + b.toLocaleUpperCase());
    case 'first': return s.trim().split(/\s+/)[0] ?? '';
    case 'last': { const p = s.trim().split(/\s+/); return p[p.length - 1] ?? ''; }
    case 'initial': return s.trim() ? s.trim()[0].toLocaleUpperCase() + '.' : '';
    case 'trim': return s.trim();
    case 'default': return s.trim() ? s : arg;
    case 'pad': return s.padStart(Number(arg) || 2, '0');
    case 'prefix': return s.trim() ? arg + s : s;
    case 'suffix': return s.trim() ? s + arg : s;
    case 'max': return s.length > (Number(arg) || 0) ? s.slice(0, Number(arg)).trimEnd() + '…' : s;
    default: return s;
  }
}

/** "{{name|upper}} – {{team.Name}}" with the data. */
export function fill(text: string | undefined, data: GfxData): string {
  if (!text) return '';
  if (!text.includes('{{')) return text;
  return text.replace(PH, (_m, path: string, filters?: string) => {
    let s = asText(lookup(data, path.trim()));
    if (filters) for (const f of filters.split('|')) s = applyFilter(s, f);
    return s;
  });
}

/** The value of one placeholder as it is (a list stays a list): for list sources. */
export function fillRaw(text: string | undefined, data: GfxData): unknown {
  const m = /^\s*\{\{\s*([^{}|]+?)\s*\}\}\s*$/.exec(text ?? '');
  if (m) return lookup(data, m[1].trim());
  if (text && !text.includes('{{')) return lookup(data, text.trim());
  return undefined;
}

const truthy = (s: string) => { const t = s.trim().toLowerCase(); return !!t && t !== '0' && t !== 'false' && t !== 'no' && t !== 'off'; };
/** showIf: "{{photo}}", "!{{photo}}", "{{mode}} == big", "{{mode}} != big" */
export function shows(cond: string | undefined, data: GfxData): boolean {
  if (!cond || !cond.trim()) return true;
  const c = cond.trim();
  const eq = /^(.*?)\s*(==|!=)\s*(.*)$/.exec(c);
  if (eq) { const a = fill(eq[1], data).trim().toLowerCase(), b = fill(eq[3], data).trim().toLowerCase(); return eq[2] === '==' ? a === b : a !== b; }
  if (c.startsWith('!')) return !truthy(fill(c.slice(1), data));
  return truthy(fill(c, data));
}

/** Every {{key}} the template uses, for the fields panel ("used but not defined"). */
export function placeholdersIn(t: GfxTemplate): string[] {
  const out = new Set<string>();
  const add = (s?: string) => { if (!s) return; for (const m of s.matchAll(PH)) out.add(m[1].trim().split('.')[0]); };
  const walk = (els: GfxElement[]) => { for (const e of els) { add(e.text); add(e.src); add(e.showIf); add(e.target); if (e.children) walk(e.children); } };
  walk(t.elements ?? []);
  for (const s of t.sources ?? []) add(s.value);
  return [...out];
}

// ---------- timings ----------
const stepEnd = (a: Anim | undefined, rows = 1, letters = 1) => !a || a.preset === 'none' ? 0 : (a.delay || 0) + (a.dur || 0) + Math.max(rows - 1, letters - 1, 0) * (a.stagger || 0);
/** ms of the In and of the Out of the whole graphic. */
export function timing(t: GfxTemplate): { in: number; out: number } {
  let i = 0, o = 0;
  const walk = (els: GfxElement[], base = { i: 0, o: 0 }) => {
    for (const e of els) {
      const rows = e.type === 'list' ? (e.max ?? 8) : 1;
      const letters = e.in?.preset === 'letters' ? Math.min(40, (e.text ?? '').length) : 1;
      const ei = base.i + stepEnd(e.in, rows, letters), eo = base.o + stepEnd(e.out, rows);
      i = Math.max(i, ei); o = Math.max(o, eo);
      if (e.children) walk(e.children, { i: base.i + (e.type === 'group' && e.in?.preset !== 'none' ? e.in.delay : 0), o: base.o + (e.type === 'group' && e.out?.preset !== 'none' ? e.out.delay : 0) });
      if (e.type === 'list' && e.children) for (const c of e.children) { i = Math.max(i, ei + stepEnd(c.in)); o = Math.max(o, eo + stepEnd(c.out)); }
    }
  };
  walk(t.elements ?? []);
  return { in: Math.min(i, 20000), out: Math.min(o, 20000) };
}

/** Every element, depth first, with its parent. */
export function walkElements(els: GfxElement[], fn: (e: GfxElement, parent: GfxElement | null) => void, parent: GfxElement | null = null) {
  for (const e of els) { fn(e, parent); if (e.children) walkElements(e.children, fn, e); }
}
export function findElement(els: GfxElement[], id: string): GfxElement | null {
  let hit: GfxElement | null = null;
  walkElements(els, (e) => { if (e.id === id) hit = e; });
  return hit;
}
