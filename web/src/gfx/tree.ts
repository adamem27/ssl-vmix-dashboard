// Changes to the element tree of a graphic, for the editor. Every function returns a new tree.
import { uid } from './model';
import type { GfxElement } from './types';

export interface Loc { list: GfxElement[]; index: number; parent: GfxElement | null }
export function locate(els: GfxElement[], id: string, parent: GfxElement | null = null): Loc | null {
  for (let i = 0; i < els.length; i++) {
    if (els[i].id === id) return { list: els, index: i, parent };
    const k = els[i].children;
    if (k) { const r = locate(k, id, els[i]); if (r) return r; }
  }
  return null;
}
const clone = <T,>(x: T): T => structuredClone(x);

export function mapEl(els: GfxElement[], id: string, f: (e: GfxElement) => GfxElement): GfxElement[] {
  return els.map((e) => e.id === id ? f(e) : e.children ? { ...e, children: mapEl(e.children, id, f) } : e);
}
export function removeEls(els: GfxElement[], ids: Set<string>): GfxElement[] {
  return els.filter((e) => !ids.has(e.id)).map((e) => e.children ? { ...e, children: removeEls(e.children, ids) } : e);
}
/** A copy with new ids (so two copies never share one). */
export function freshIds(e: GfxElement): GfxElement {
  return { ...clone(e), id: uid(), children: e.children?.map(freshIds) };
}
/** Puts el after the element `after` (same parent), or into the container `into` (on top), or on top of the graphic. */
export function insertEl(els: GfxElement[], el: GfxElement, where: { after?: string; into?: string }): GfxElement[] {
  if (where.into) return mapEl(els, where.into, (p) => ({ ...p, children: [...(p.children ?? []), el] }));
  if (where.after) {
    const ins = (list: GfxElement[]): GfxElement[] | null => {
      const i = list.findIndex((e) => e.id === where.after);
      if (i >= 0) return [...list.slice(0, i + 1), el, ...list.slice(i + 1)];
      for (let j = 0; j < list.length; j++) { const k = list[j].children; if (k) { const r = ins(k); if (r) { const c = [...list]; c[j] = { ...c[j], children: r }; return c; } } }
      return null;
    };
    const r = ins(els);
    if (r) return r;
  }
  return [...els, el];
}
/** One step up (drawn later, on top) or down within its parent. */
export function moveEl(els: GfxElement[], id: string, step: 1 | -1 | 'top' | 'bottom'): GfxElement[] {
  const go = (list: GfxElement[]): GfxElement[] => {
    const i = list.findIndex((e) => e.id === id);
    if (i >= 0) {
      const c = [...list];
      const [e] = c.splice(i, 1);
      const to = step === 'top' ? c.length : step === 'bottom' ? 0 : Math.max(0, Math.min(c.length, i + step));
      c.splice(to, 0, e);
      return c;
    }
    return list.map((e) => e.children ? { ...e, children: go(e.children) } : e);
  };
  return go(els);
}
/** Out of its group, to the level above, keeping its place on screen. */
export function outdent(els: GfxElement[], id: string): GfxElement[] {
  const loc = locate(els, id);
  if (!loc?.parent || loc.parent.type === 'list') return els;
  const p = loc.parent, e = loc.list[loc.index];
  const moved = { ...e, x: e.x + p.x, y: e.y + p.y };
  return insertEl(removeEls(els, new Set([id])), moved, { after: p.id });
}
/** Into the group or list right below it in the list (the one drawn before it). */
export function indent(els: GfxElement[], id: string): GfxElement[] {
  const loc = locate(els, id);
  if (!loc || loc.index === 0) return els;
  const target = loc.list[loc.index - 1];
  if (target.type !== 'group' && target.type !== 'list') return els;
  const e = loc.list[loc.index];
  const moved = target.type === 'group' ? { ...e, x: e.x - target.x, y: e.y - target.y } : { ...e, x: Math.max(0, e.x - target.x), y: 0 };
  return insertEl(removeEls(els, new Set([id])), moved, { into: target.id });
}
/** The box of an element on the whole graphic (inside groups and lists: the first row). */
export function absBox(els: GfxElement[], id: string): { x: number; y: number; w: number; h: number } | null {
  const walk = (list: GfxElement[], ox: number, oy: number): { x: number; y: number; w: number; h: number } | null => {
    for (const e of list) {
      if (e.id === id) return { x: ox + e.x, y: oy + e.y, w: e.w, h: e.h };
      if (e.children) { const r = walk(e.children, ox + e.x, oy + e.y); if (r) return r; }
    }
    return null;
  };
  return walk(els, 0, 0);
}
/** Where its parent starts on the whole graphic. */
export function parentOrigin(els: GfxElement[], id: string): { x: number; y: number } {
  const loc = locate(els, id);
  if (!loc?.parent) return { x: 0, y: 0 };
  const b = absBox(els, loc.parent.id)!;
  return { x: b.x, y: b.y };
}
export function flat(els: GfxElement[], depth = 0, out: { e: GfxElement; depth: number; parent: GfxElement | null }[] = [], parent: GfxElement | null = null) {
  for (const e of els) { out.push({ e, depth, parent }); if (e.children) flat(e.children, depth + 1, out, e); }
  return out;
}

/** Dragged in the layer list: into a group or list (on top of it), or above / below another element. Keeps the place on screen. */
export function dropEls(els: GfxElement[], ids: string[], target: string, where: 'above' | 'below' | 'into'): GfxElement[] {
  // what is dragged with its own parent goes with it; nothing goes into itself
  const top = ids.filter((id) => !ids.some((p) => p !== id && locate(locate(els, p)?.list.find((e) => e.id === p)?.children ?? [], id)));
  if (top.some((id) => id === target || locate(locate(els, id)?.list.find((e) => e.id === id)?.children ?? [], target))) return els;
  const moved = flat(els).filter((x) => top.includes(x.e.id)).map((x) => ({ e: x.e, b: absBox(els, x.e.id)! }));
  const loc = locate(els, target);
  if (!loc || !moved.length) return els;
  const into = where === 'into' ? loc.list[loc.index] : loc.parent;
  const o = into ? absBox(els, into.id)! : { x: 0, y: 0 };
  const put = moved.map(({ e, b }) => ({ ...e, x: b.x - o.x, y: b.y - o.y }));
  const rest = removeEls(els, new Set(top));
  if (where === 'into') return mapEl(rest, target, (p) => ({ ...p, children: [...(p.children ?? []), ...put] }));
  const ins = (list: GfxElement[]): GfxElement[] => {
    const i = list.findIndex((e) => e.id === target);
    if (i >= 0) { const at = where === 'above' ? i + 1 : i; return [...list.slice(0, at), ...put, ...list.slice(at)]; } // the list shows the front one first
    return list.map((e) => e.children ? { ...e, children: ins(e.children) } : e);
  };
  return ins(rest);
}
