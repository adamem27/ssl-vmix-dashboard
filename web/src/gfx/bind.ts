// What a text or a picture shows: something fixed, a value the operator changes, or a cell of the dashboard's data.
// The placeholders ({{team.Name}}) are written and tidied here, so nobody has to type them.
import { walkElements } from './model';
import type { FieldType, GfxElement, GfxField, GfxSource, GfxTemplate } from './types';

export type Prop = 'text' | 'src';
export type Bound =
  | { kind: 'fixed'; text: string }
  | { kind: 'value'; field: GfxField }
  | { kind: 'data'; source: GfxSource; column: string }
  | { kind: 'row'; column: string }
  | { kind: 'mixed'; text: string };
const ONE = /^\s*\{\{\s*([^{}|]+?)\s*(\|[^{}]*)?\}\}\s*$/;

export function readBound(t: GfxTemplate, e: GfxElement, prop: Prop, list: GfxElement | null): Bound {
  const s = e[prop] ?? '';
  if (!s.includes('{{')) return { kind: 'fixed', text: s };
  const m = ONE.exec(s);
  if (!m || m[2]) return { kind: 'mixed', text: s };
  const f = t.fields.find((x) => x.key === m[1]);
  if (f) return { kind: 'value', field: f };
  if (list && (m[1] === 'i' || m[1].startsWith('row.'))) return { kind: 'row', column: m[1] === 'i' ? '#' : m[1].slice(4) };
  const dot = m[1].indexOf('.'), src = dot > 0 ? t.sources.find((x) => x.key === m[1].slice(0, dot) && !x.many) : undefined;
  return src ? { kind: 'data', source: src, column: m[1].slice(dot + 1) } : { kind: 'mixed', text: s };
}

const patch = (els: GfxElement[], id: string, p: Partial<GfxElement>): GfxElement[] => els.map((e) => e.id === id ? { ...e, ...p } : e.children ? { ...e, children: patch(e.children, id, p) } : e);
const setProp = (t: GfxTemplate, id: string, p: Partial<GfxElement>): GfxTemplate => ({ ...t, elements: patch(t.elements, id, p) });

/** The values and sources used by the graphic. */
function used(t: GfxTemplate) {
  const out = new Set<string>();
  const add = (s?: string) => { for (const m of (s ?? '').matchAll(/\{\{\s*([\w-]+)/g)) out.add(m[1]); };
  walkElements(t.elements, (e) => { for (const s of [e.text, e.src, e.showIf, e.target, e.color, e.fill?.color, e.fill?.color2, e.border?.color]) add(s); if (e.type === 'list' && e.source) out.add(e.source.replace(/[{}\s]/g, '')); });
  for (const s of t.sources) if (out.has(s.key)) { add(s.value); add(s.url); }
  return out;
}
/** After a change: the values and sources that only the old version used are gone with it. */
export function tidy(before: GfxTemplate, after: GfxTemplate): GfxTemplate {
  const was = used(before), is = used(after);
  const keep = <T extends { key: string }>(l: T[]) => l.filter((x) => is.has(x.key) || !was.has(x.key));
  const fields = keep(after.fields), sources = keep(after.sources);
  return fields.length === after.fields.length && sources.length === after.sources.length ? after : { ...after, fields, sources };
}

const slug = (s: string) => s.normalize('NFD').replace(/[^\w]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32).toLowerCase() || 'value';
const RESERVED = ['row', 'i', 'n', 'lang', 'output'];
function freeKey(t: GfxTemplate, base: string) {
  const taken = new Set([...t.fields.map((f) => f.key), ...t.sources.map((s) => s.key), ...RESERVED]);
  let k = base;
  for (let i = 2; taken.has(k); i++) k = `${base}_${i}`;
  return k;
}
/** A name no other element has, as a layer in vMix: Text, Text 2, … */
export function freeName(t: GfxTemplate, base: string) {
  const names = new Set<string>(); walkElements(t.elements, (e) => { names.add(e.name); });
  let k = base;
  for (let i = 2; names.has(k); i++) k = `${base} ${i}`;
  return k;
}

/** The operator changes it on Live: a value named after the layer. */
export function bindValue(t: GfxTemplate, e: GfxElement, prop: Prop, now: string): GfxTemplate {
  const key = freeKey(t, slug(e.name));
  const type: FieldType = prop === 'src' ? 'image' : e.type === 'ticker' || now.includes('\n') ? 'longtext' : 'text';
  return tidy(t, setProp({ ...t, fields: [...t.fields, { key, label: e.name, type, default: now }] }, e.id, { [prop]: `{{${key}}}` }));
}
export const bindFixed = (t: GfxTemplate, e: GfxElement, prop: Prop, text: string) => tidy(t, setProp(t, e.id, { [prop]: text }));
export const bindRow = (t: GfxTemplate, e: GfxElement, prop: Prop, column: string) => tidy(t, setProp(t, e.id, { [prop]: column === '#' ? '{{i}}' : `{{row.${column}}}` }));

export interface Cell { sheet: string; column: string; row?: number; where?: string; is?: string }
const same = (s: GfxSource, c: Cell) => s.kind === 'sheet' && !s.many && s.sheet === c.sheet && (s.column ?? '') === (c.where ?? '') && (s.value ?? '') === (c.is ?? '') && (s.row ?? 1) === (c.row ?? 1);
/** A cell of a sheet, like vMix's data source: the sheet, the row and the column. Elements of one row share it. */
export function bindCell(t: GfxTemplate, e: GfxElement, prop: Prop, c: Cell): GfxTemplate {
  let src = t.sources.find((s) => same(s, c)), next = t;
  if (!src) {
    src = { key: freeKey(t, slug(c.sheet)), kind: 'sheet', sheet: c.sheet, column: c.where ?? '', value: c.is ?? '', ...(c.row && c.row > 1 ? { row: c.row } : {}) };
    next = { ...t, sources: [...t.sources, src] };
  }
  return tidy(t, setProp(next, e.id, { [prop]: `{{${src.key}.${c.column}}}` }));
}
/** A choice the operator makes on Live (a team, a group…): the one there is for this column, or a new one. */
export function pickField(t: GfxTemplate, sheet: string, column: string, sample: string): { t: GfxTemplate; is: string } {
  const type: FieldType = sheet === 'Teams' && column === 'Code' ? 'team' : /^group$/i.test(column) ? 'group' : 'text';
  const have = t.fields.find((f) => f.type === type && f.label === column) ?? (type !== 'text' ? t.fields.find((f) => f.type === type) : undefined);
  if (have) return { t, is: `{{${have.key}}}` };
  const key = freeKey(t, slug(type === 'team' ? 'team' : column));
  return { t: { ...t, fields: [...t.fields, { key, label: type === 'team' ? 'Team' : column, type, default: sample }] }, is: `{{${key}}}` };
}

/** Copies of texts the operator changes get values of their own, as copied layers do in vMix. */
export function ownValues(t: GfxTemplate, copies: string[]): GfxTemplate {
  let out = t;
  const visit = (e: GfxElement, list: GfxElement | null) => {
    if (!list) for (const prop of ['text', 'src'] as const) {
      const b = readBound(out, e, prop, null);
      if (b.kind !== 'value') continue;
      const name = freeName(out, e.name.replace(/ copy( \d+)?$/, ''));
      const key = freeKey(out, slug(name));
      out = setProp({ ...out, fields: [...out.fields, { ...b.field, key, label: name }] }, e.id, { name, [prop]: `{{${key}}}` });
    }
    for (const c of e.children ?? []) visit(c, e.type === 'list' ? e : list);
  };
  walkElements(t.elements, (e, p) => { if (copies.includes(e.id)) visit(e, p?.type === 'list' ? p : null); });
  return out;
}

/** The house animation: boxes open first, pictures and texts follow from left to right and top to bottom, the Out is quick. */
export function standardAnimation(t: GfxTemplate): GfxTemplate {
  const top = [...t.elements].sort((a, b) => a.y - b.y || a.x - b.x);
  const boxes = top.filter((e) => e.type === 'rect'), rest = top.filter((e) => e.type !== 'rect');
  const at = new Map(rest.map((e, i) => [e.id, 220 + Math.min(i, 10) * 60]));
  return { ...t, elements: t.elements.map((e) => {
    const i = boxes.indexOf(e);
    if (i >= 0) return { ...e, in: { preset: 'wipe', dir: 'right', delay: Math.min(i, 6) * 60, dur: 550, ease: 'expo' }, out: { preset: 'wipe', dir: 'left', delay: 120, dur: 350, ease: 'in' } };
    const delay = at.get(e.id) ?? 200;
    if (e.type === 'list') return { ...e, in: { preset: 'slideFade', dir: 'right', dist: 40, delay, dur: 400, ease: 'out', stagger: 60 }, out: { preset: 'fade', delay: 0, dur: 220, ease: 'in', stagger: 25 } };
    if (e.type === 'text' || e.type === 'clock') return { ...e, in: { preset: 'slideFade', dir: 'up', dist: 24, delay, dur: 420, ease: 'out' }, out: { preset: 'fade', delay: 0, dur: 200, ease: 'in' } };
    return { ...e, in: { preset: 'fade', delay, dur: 400, ease: 'out' }, out: { preset: 'fade', delay: 0, dur: 220, ease: 'in' } };
  }) };
}
