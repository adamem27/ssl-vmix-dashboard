// The renderer of the HTML graphics: plain DOM and the Web Animations API (transform, opacity, clip-path and filter
// only, so the graphics card does the work). The output page, the editor's canvas and the live page all use it.
import { fill, fillRaw, shows, timing } from './model';
import type { Anim, Dir, Ease, GfxData, GfxElement, GfxTemplate } from './types';

export interface RenderOpts {
  /** server-corrected clock, ms */
  now?: () => number;
  /** server time of the take: countdowns and stopwatches start from it */
  takenAt?: number;
  /** the editor draws hidden things faintly instead of leaving them out */
  editor?: boolean;
}

const EASE: Record<Ease, string> = {
  linear: 'linear', in: 'cubic-bezier(.55,0,1,.45)', out: 'cubic-bezier(0,.55,.45,1)', inOut: 'cubic-bezier(.65,0,.35,1)',
  back: 'cubic-bezier(.34,1.56,.64,1)', expo: 'cubic-bezier(.16,1,.3,1)', spring: 'cubic-bezier(.5,1.6,.4,.9)',
};
const VEC: Record<Dir, [number, number]> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
const SIDE: Record<Dir, number> = { up: 0, right: 1, down: 2, left: 3 }; // inset(top right bottom left)
const OPP: Record<Dir, Dir> = { left: 'right', right: 'left', up: 'down', down: 'up' };
const inset = (side: number | null) => `inset(${[0, 1, 2, 3].map((i) => (i === side ? '100%' : '0%')).join(' ')})`;

/** The hidden end of an animation: where the In starts from, where the Out goes to. */
function hiddenFrame(a: Anim, phase: 'in' | 'out'): Keyframe {
  const dir = a.dir ?? (a.preset === 'wipe' || a.preset === 'grow' ? 'right' : 'up');
  const d = a.dist ?? 40;
  const [vx, vy] = VEC[dir];
  const s = phase === 'in' ? -1 : 1;
  switch (a.preset) {
    case 'fade': return { opacity: 0 };
    case 'slide': return { transform: `translate(${s * vx * d}px, ${s * vy * d}px)` };
    case 'slideFade': return { transform: `translate(${s * vx * d}px, ${s * vy * d}px)`, opacity: 0 };
    case 'wipe': return { clipPath: inset(SIDE[phase === 'in' ? dir : OPP[dir]]) };
    case 'scale': return { transform: `scale(${(a.dist ?? 60) / 100})`, opacity: 0 };
    case 'pop': return { transform: 'scale(.3)', opacity: 0 };
    case 'blur': return { filter: `blur(${a.dist ?? 24}px)`, opacity: 0 };
    case 'flip': return { transform: `perspective(900px) rotateX(${phase === 'in' ? 90 : -90}deg)`, opacity: 0 };
    case 'grow': return dir === 'left' || dir === 'right' ? { transform: 'scaleX(0)' } : { transform: 'scaleY(0)' };
    case 'letters': return { transform: `translate(0, ${d * 0.6}px)`, opacity: 0 };
    default: return {};
  }
}
function shownFrame(h: Keyframe): Keyframe {
  const k: Keyframe = {};
  if ('opacity' in h) k.opacity = 1;
  if ('transform' in h) k.transform = String(h.transform).startsWith('perspective') ? 'perspective(900px) rotateX(0deg)' : String(h.transform).startsWith('scale') ? 'scale(1)' : 'translate(0px, 0px)';
  if ('clipPath' in h) k.clipPath = inset(null);
  if ('filter' in h) k.filter = 'blur(0px)';
  return k;
}
function growOrigin(a: Anim, phase: 'in' | 'out') {
  if (a.preset !== 'grow') return '';
  const dir = a.dir ?? 'right';
  const from = phase === 'in' ? OPP[dir] : dir; // grows away from where it is anchored
  return { left: 'left center', right: 'right center', up: 'center top', down: 'center bottom' }[from === 'left' ? 'left' : from === 'right' ? 'right' : from === 'up' ? 'up' : 'down'];
}

const ASSET = (src: string) => !src ? '' : /^(https?:|data:|blob:|\/)/.test(src) ? src : `/gfx/files/${encodeURIComponent(src)}`;
const css = (n: number | undefined, d = 0) => `${n ?? d}px`;
function fillCss(f: GfxElement['fill'] | undefined, data: GfxData): string {
  if (!f || f.kind === 'none') return 'transparent';
  const c1 = fill(f.color, data) || 'transparent', c2 = fill(f.color2, data) || c1;
  if (f.kind === 'solid') return c1;
  if (f.kind === 'linear') return `linear-gradient(${f.angle ?? 90}deg, ${c1}, ${c2})`;
  return `radial-gradient(circle at center, ${c1}, ${c2})`;
}

// ---------- clocks ----------
function parts(ms: number, tz: string) {
  try {
    const p = new Intl.DateTimeFormat('en-GB', { timeZone: tz || undefined, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms));
    const g = (t: string) => Number(p.find((x) => x.type === t)?.value ?? 0);
    return { h: g('hour'), m: g('minute'), s: g('second') };
  } catch { const d = new Date(ms); return { h: d.getHours(), m: d.getMinutes(), s: d.getSeconds() }; }
}
const p2 = (n: number) => String(Math.floor(n)).padStart(2, '0');
function fmtTime(h: number, m: number, s: number, f: string) {
  return f.replace(/HH|H|hh|h|mm|ss|A/g, (t) => t === 'HH' ? p2(h) : t === 'H' ? String(h) : t === 'hh' ? p2(h % 12 || 12) : t === 'h' ? String(h % 12 || 12) : t === 'mm' ? p2(m) : t === 'ss' ? p2(s) : h < 12 ? 'AM' : 'PM');
}
function fmtSpan(sec: number, f: string) {
  const neg = sec < 0, a = Math.abs(Math.round(sec));
  const h = Math.floor(a / 3600), m = Math.floor((a % 3600) / 60), s = a % 60;
  const ff = f && /m/.test(f) ? f : h > 0 ? 'H:mm:ss' : 'mm:ss';
  const total = ff.includes('H') ? m : Math.floor(a / 60);
  return (neg ? '-' : '') + ff.replace(/HH|H|mm|ss/g, (t) => t === 'HH' ? p2(h) : t === 'H' ? String(h) : t === 'mm' ? p2(total) : p2(s));
}
/** What a clock shows now. Exported for tests. */
export function clockText(e: Pick<GfxElement, 'clock' | 'clockFormat' | 'timezone' | 'target'>, now: number, takenAt: number, data: GfxData = {}): string {
  const mode = e.clock ?? 'time', f = e.clockFormat ?? '';
  if (mode === 'time') { const t = parts(now, e.timezone ?? ''); return fmtTime(t.h, t.m, t.s, f || 'HH:mm'); }
  if (mode === 'stopwatch') return fmtSpan((now - takenAt) / 1000, f);
  const target = fill(e.target ?? '', data).trim();
  let end = NaN;
  if (/^\+\d+$/.test(target)) end = takenAt + Number(target.slice(1)) * 1000;
  else if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(target)) {
    const [h, m, s = '0'] = target.split(':');
    const t = parts(now, e.timezone ?? '');
    const nowSec = t.h * 3600 + t.m * 60 + t.s, tSec = Number(h) * 3600 + Number(m) * 60 + Number(s);
    end = now + (tSec - nowSec) * 1000 - (now % 1000);
  } else if (target) end = Date.parse(target);
  if (!Number.isFinite(end)) return fmtSpan(0, f);
  // race: -04:59 before the start, then the time since it
  if (mode === 'race') return end > now ? fmtSpan(-Math.ceil((end - now) / 1000), f) : fmtSpan(Math.floor((now - end) / 1000), f);
  return fmtSpan(Math.max(0, Math.ceil((end - now) / 1000)), f);
}

// ---------- one element on the stage ----------
interface Node {
  e: GfxElement;
  wrap: HTMLDivElement; io: HTMLDivElement; lp: HTMLDivElement; body: HTMLDivElement;
  content?: HTMLElement;
  /** in a list: the row and its delay */
  rowDelay: number;
  row?: number;
  kids: Node[];
  rows?: { data: GfxData; nodes: Node[]; holder: HTMLDivElement; key: string }[];
  data: GfxData;
  lastText?: string; lastSrc?: string; lastShown?: boolean; lastFill?: string;
  timer?: number;
  tickerAnim?: Animation;
}

/** A graphic drawn into a box of the template's size. */
export class Graphic {
  readonly root: HTMLDivElement;
  private nodes: Node[] = [];
  private anims: Animation[] = [];
  private phase: 'idle' | 'in' | 'shown' | 'out' | 'gone' = 'idle';
  private data: GfxData;
  private disposed = false;
  readonly inMs: number;
  readonly outMs: number;

  constructor(readonly tpl: GfxTemplate, data: GfxData, private opts: RenderOpts = {}) {
    this.data = data;
    const t = tpl.timing ?? timing(tpl);
    this.inMs = t.in; this.outMs = t.out;
    this.root = document.createElement('div');
    this.root.className = 'gfx-graphic';
    Object.assign(this.root.style, { position: 'absolute', left: '0', top: '0', width: css(tpl.width, 1920), height: css(tpl.height, 1080), pointerEvents: 'none' });
    for (const e of tpl.elements ?? []) { const n = this.build(e, data, 0); if (n) { this.nodes.push(n); this.root.appendChild(n.wrap); } }
  }
  private now() { return this.opts.now ? this.opts.now() : Date.now(); }

  // ---------- building ----------
  private build(e: GfxElement, data: GfxData, rowDelay: number, row?: number): Node | null {
    if (e.hidden && !this.opts.editor) return null;
    const wrap = document.createElement('div'), io = document.createElement('div'), lp = document.createElement('div'), body = document.createElement('div');
    wrap.dataset.id = e.id;
    Object.assign(wrap.style, { position: 'absolute', left: css(e.x), top: css(e.y), width: css(e.w), height: css(e.h), transform: `rotate(${e.rotation || 0}deg)${e.skew ? ` skewX(${e.skew}deg)` : ''}`, opacity: String(e.hidden ? 0.25 : e.opacity ?? 1) });
    if (e.blend) wrap.style.mixBlendMode = e.blend;
    for (const d of [io, lp, body]) Object.assign(d.style, { position: 'absolute', inset: '0' });
    io.appendChild(lp); lp.appendChild(body); wrap.appendChild(io);
    const n: Node = { e, wrap, io, lp, body, kids: [], rowDelay, row, data };
    this.style(n, data);
    this.fillContent(n, data, true);
    return n;
  }

  private style(n: Node, data: GfxData) {
    const { e, body } = n;
    const bg = fillCss(e.fill, data);
    n.lastFill = bg;
    Object.assign(body.style, {
      background: bg, borderRadius: css(e.radius), overflow: e.clip || e.type === 'ticker' || e.type === 'list' ? 'hidden' : 'visible',
      border: e.border?.width ? `${e.border.width}px solid ${fill(e.border.color, data) || '#fff'}` : 'none', boxSizing: 'border-box',
      boxShadow: e.shadow?.on ? `${e.shadow.x}px ${e.shadow.y}px ${e.shadow.blur}px ${e.shadow.color}` : 'none',
      transition: 'background .4s, border-color .4s',
    });
    if (e.type === 'text' || e.type === 'clock' || e.type === 'ticker') {
      Object.assign(body.style, {
        display: 'flex', flexDirection: 'column', justifyContent: e.valign === 'top' ? 'flex-start' : e.valign === 'bottom' ? 'flex-end' : 'center',
        alignItems: e.align === 'center' ? 'center' : e.align === 'right' ? 'flex-end' : 'flex-start',
        color: fill(e.color, data) || '#fff', fontFamily: `"${e.font || 'Inter Variable'}", "Inter Variable", Inter, system-ui, sans-serif`,
        fontSize: css(e.size, 40), fontWeight: String(e.weight ?? 600), fontStyle: e.italic ? 'italic' : 'normal', letterSpacing: `${e.spacing ?? 0}px`,
        lineHeight: String(e.lineHeight ?? 1.1), textTransform: e.upper ? 'uppercase' : 'none', textAlign: e.align ?? 'left',
        paddingLeft: css(e.padX), paddingRight: css(e.padX), whiteSpace: 'pre-wrap',
      });
    }
  }

  private textOf(n: Node, data: GfxData) { return fill(n.e.text, data); }

  /** Draws (or redraws) what is inside the box. first = no change animation. */
  private fillContent(n: Node, data: GfxData, first: boolean) {
    const { e, body } = n;
    n.data = data;
    const show = shows(e.showIf, data);
    if (this.opts.editor) n.wrap.style.opacity = String(show && !e.hidden ? e.opacity ?? 1 : 0.18); // the editor shows what is hidden, faintly
    else if (n.lastShown !== undefined && show !== n.lastShown && !first) {
      // shown or hidden by the data: a soft fade instead of a jump
      n.wrap.animate([{ opacity: show ? 0 : (e.opacity ?? 1) }, { opacity: show ? (e.opacity ?? 1) : 0 }], { duration: 300, fill: 'forwards' });
    } else if (!show) n.wrap.style.opacity = '0';
    n.lastShown = show;

    if (e.type === 'text') {
      const t = this.textOf(n, data);
      if (first || n.lastText === undefined) {
        const span = document.createElement('span');
        span.style.display = 'block'; span.style.maxWidth = '100%';
        if (e.in?.preset === 'letters') for (const ch of t) { const s = document.createElement('span'); s.textContent = ch; s.style.display = 'inline-block'; s.style.whiteSpace = 'pre'; s.className = 'gfx-ch'; span.appendChild(s); }
        else span.textContent = t;
        body.replaceChildren(span); n.content = span; n.lastText = t;
        this.fit(n);
      } else if (t !== n.lastText) {
        this.changeText(n, n.lastText, t); n.lastText = t;
      }
    } else if (e.type === 'image' || e.type === 'video') {
      const src = ASSET(fill(e.src, data).trim());
      if (first || n.lastSrc === undefined) { const m = this.media(e, src); body.replaceChildren(m); n.content = m; n.lastSrc = src; }
      else if (src !== n.lastSrc) { this.changeMedia(n, src); n.lastSrc = src; }
    } else if (e.type === 'group') {
      if (first) { for (const c of e.children ?? []) { const k = this.build(c, data, n.rowDelay, n.row); if (k) { n.kids.push(k); body.appendChild(k.wrap); } } }
      else for (const k of n.kids) this.refresh(k, data);
    } else if (e.type === 'list') {
      this.fillList(n, data, first);
    } else if (e.type === 'ticker') {
      const t = this.textOf(n, data);
      if (first || t !== n.lastText) { n.lastText = t; this.ticker(n, t, first); }
    } else if (e.type === 'clock') {
      if (first) {
        const span = document.createElement('span'); span.style.fontVariantNumeric = 'tabular-nums'; body.replaceChildren(span); n.content = span;
        const tick = () => { span.textContent = clockText(e, this.now(), this.opts.takenAt ?? this.now(), n.data); };
        tick(); n.timer = window.setInterval(tick, 200);
      }
    }
    if (!first) {
      const bg = fillCss(e.fill, data);
      if (bg !== n.lastFill) { n.body.style.background = bg; n.lastFill = bg; }
      if (e.type === 'text' || e.type === 'clock' || e.type === 'ticker') n.body.style.color = fill(e.color, data) || '#fff';
    }
  }

  private media(e: GfxElement, src: string): HTMLElement {
    if (e.type === 'video') {
      const v = document.createElement('video');
      Object.assign(v, { muted: true, autoplay: true, loop: e.loopVideo !== false, playsInline: true });
      v.setAttribute('muted', ''); v.setAttribute('playsinline', '');
      if (src) v.src = src;
      Object.assign(v.style, { width: '100%', height: '100%', objectFit: e.objectFit ?? 'contain', display: 'block' });
      return v;
    }
    const img = document.createElement('img');
    img.decoding = 'async'; img.draggable = false;
    if (src) img.src = src; else img.style.visibility = 'hidden';
    img.onerror = () => { img.style.visibility = 'hidden'; };
    img.onload = () => { img.style.visibility = 'visible'; };
    Object.assign(img.style, { width: '100%', height: '100%', objectFit: e.objectFit ?? 'contain', display: 'block' });
    return img;
  }

  /** shrink: the largest size up to the set one at which the text fits its box. */
  private fit(n: Node) {
    const { e, content } = n;
    if (e.fit !== 'shrink' || !content) return;
    const max = e.size ?? 40;
    const box = n.body, padX = (e.padX ?? 0) * 2;
    const run = () => {
      if (this.disposed) return;
      const w = box.clientWidth - padX, h = box.clientHeight;
      if (!w || !h) return; // not on the page (yet)
      content.style.fontSize = `${max}px`;
      if (content.scrollWidth <= w + 0.5 && content.scrollHeight <= h + 0.5) return;
      let lo = 6, hi = max;
      while (hi - lo > 0.5) { const mid = (lo + hi) / 2; content.style.fontSize = `${mid}px`; if (content.scrollWidth <= w + 0.5 && content.scrollHeight <= h + 0.5) lo = mid; else hi = mid; }
      content.style.fontSize = `${Math.floor(lo * 2) / 2}px`;
      content.style.whiteSpace = 'pre';
    };
    content.style.whiteSpace = (e.text ?? '').includes('\n') ? 'pre' : 'nowrap';
    requestAnimationFrame(run);
    if (document.fonts?.status !== 'loaded') void document.fonts?.ready.then(run);
  }

  private changeText(n: Node, before: string, after: string) {
    const { e, body } = n;
    const old = n.content!;
    const preset = e.change?.preset ?? 'crossfade', dur = e.change?.dur ?? 350;
    const span = document.createElement('span');
    span.style.display = 'block'; span.style.maxWidth = '100%';
    span.textContent = after;
    if (preset === 'count' && /^-?\d+([.,]\d+)?$/.test(before.trim()) && /^-?\d+([.,]\d+)?$/.test(after.trim())) {
      const a = Number(before.replace(',', '.')), b = Number(after.replace(',', '.')), dec = (after.split(/[.,]/)[1] ?? '').length, t0 = performance.now();
      const step = (t: number) => { if (this.disposed) return; const k = Math.min(1, (t - t0) / dur), v = a + (b - a) * (1 - Math.pow(1 - k, 3)); old.textContent = v.toFixed(dec); if (k < 1) requestAnimationFrame(step); else old.textContent = after; };
      requestAnimationFrame(step); return;
    }
    if (preset === 'none' || preset === 'count') { old.textContent = after; n.content = old; this.fit(n); return; }
    // the new text over the old one, in the same place
    const holder = document.createElement('div');
    Object.assign(holder.style, { display: 'grid', width: '100%', maxWidth: '100%' });
    old.style.gridArea = '1 / 1'; span.style.gridArea = '1 / 1';
    if (old.parentElement === body) { body.replaceChild(holder, old); } else { body.replaceChildren(holder); }
    holder.append(old, span);
    const k: Record<string, [Keyframe[], Keyframe[]]> = {
      crossfade: [[{ opacity: 1 }, { opacity: 0 }], [{ opacity: 0 }, { opacity: 1 }]],
      slideUp: [[{ transform: 'translateY(0)', opacity: 1 }, { transform: 'translateY(-60%)', opacity: 0 }], [{ transform: 'translateY(60%)', opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }]],
      slideDown: [[{ transform: 'translateY(0)', opacity: 1 }, { transform: 'translateY(60%)', opacity: 0 }], [{ transform: 'translateY(-60%)', opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }]],
      flip: [[{ transform: 'perspective(600px) rotateX(0)', opacity: 1 }, { transform: 'perspective(600px) rotateX(90deg)', opacity: 0 }], [{ transform: 'perspective(600px) rotateX(-90deg)', opacity: 0 }, { transform: 'perspective(600px) rotateX(0)', opacity: 1 }]],
      blur: [[{ filter: 'blur(0)', opacity: 1 }, { filter: 'blur(12px)', opacity: 0 }], [{ filter: 'blur(12px)', opacity: 0 }, { filter: 'blur(0)', opacity: 1 }]],
    };
    const [outK, inK] = k[preset] ?? k.crossfade;
    const seq = preset === 'flip';
    const a1 = old.animate(outK, { duration: seq ? dur / 2 : dur, easing: EASE.inOut, fill: 'forwards' });
    span.animate(inK, { duration: seq ? dur / 2 : dur, delay: seq ? dur / 2 : 0, easing: EASE.out, fill: 'backwards' });
    n.content = span;
    a1.onfinish = () => { if (this.disposed) return; body.replaceChildren(span); span.style.gridArea = ''; this.fit(n); };
    this.fit(n);
  }

  private changeMedia(n: Node, src: string) {
    const { e, body } = n;
    const old = n.content!, m = this.media(e, src), dur = e.change?.preset === 'none' ? 0 : e.change?.dur ?? 350;
    Object.assign(m.style, { position: 'absolute', inset: '0' });
    body.appendChild(m);
    if (!dur) { old.remove(); n.content = m; return; }
    m.animate([{ opacity: 0 }, { opacity: 1 }], { duration: dur, easing: EASE.inOut });
    old.animate([{ opacity: 1 }, { opacity: 0 }], { duration: dur, easing: EASE.inOut, fill: 'forwards' }).onfinish = () => old.remove();
    n.content = m;
  }

  // ---------- lists ----------
  private listRows(n: Node, data: GfxData): GfxData[] {
    const raw = fillRaw(n.e.source?.includes('{{') ? n.e.source : `{{${n.e.source ?? 'rows'}}}`, data);
    let rows: unknown[] = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split('\n').filter((s) => s.trim()).map((s) => ({ text: s.trim(), value: s.trim() })) : [];
    rows = rows.slice(0, Math.max(0, n.e.max ?? 50));
    return rows.map((r, i) => ({ ...data, row: (r && typeof r === 'object' ? r : { value: r, text: r }) as Record<string, unknown>, i: i + 1, n: rows.length }));
  }
  private rowKey(r: GfxData) { const o = r.row as Record<string, unknown>; return String(o?.Code ?? o?.code ?? o?.id ?? o?.Team ?? r.i); }
  private placeRow(n: Node, holder: HTMLDivElement, i: number) {
    const e = n.e, size = e.rowSize ?? 50, gap = e.gap ?? 0;
    Object.assign(holder.style, e.vertical === false
      ? { position: 'absolute', top: '0', left: css(i * (size + gap)), width: css(size), height: '100%', transition: 'left .5s cubic-bezier(.65,0,.35,1)' }
      : { position: 'absolute', left: '0', top: css(i * (size + gap)), height: css(size), width: '100%', transition: 'top .5s cubic-bezier(.65,0,.35,1)' });
  }
  private makeRow(n: Node, d: GfxData, i: number) {
    const holder = document.createElement('div');
    this.placeRow(n, holder, i);
    const delay = n.rowDelay + (n.e.in?.preset !== 'none' ? (n.e.in.delay || 0) + i * (n.e.in.stagger || 0) : 0);
    const nodes: Node[] = [];
    for (const c of n.e.children ?? []) { const k = this.build(c, d, delay, i); if (k) { nodes.push(k); holder.appendChild(k.wrap); } }
    return { data: d, nodes, holder, key: this.rowKey(d) };
  }
  private fillList(n: Node, data: GfxData, first: boolean) {
    const rows = this.listRows(n, data);
    if (first || !n.rows) {
      n.rows = rows.map((d, i) => this.makeRow(n, d, i));
      n.body.replaceChildren(...n.rows.map((r) => r.holder));
      return;
    }
    // the same rows by their key (a team moves up or down the table), new ones come in, gone ones go out
    const before = new Map(n.rows.map((r) => [r.key, r]));
    const next: NonNullable<Node['rows']> = [];
    rows.forEach((d, i) => {
      const key = this.rowKey(d), had = before.get(key);
      if (had) { before.delete(key); had.data = d; this.placeRow(n, had.holder, i); for (const k of had.nodes) this.refresh(k, d); next.push(had); }
      else {
        const r = this.makeRow(n, d, i); r.nodes.forEach((k) => (k.rowDelay = 0));
        n.body.appendChild(r.holder);
        r.holder.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 400, easing: EASE.out });
        next.push(r);
      }
    });
    for (const r of before.values()) r.holder.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, fill: 'forwards' }).onfinish = () => { r.holder.remove(); r.nodes.forEach((k) => this.stopNode(k)); };
    n.rows = next;
  }

  // ---------- ticker ----------
  private ticker(n: Node, text: string, first: boolean) {
    const { e, body } = n;
    const items = text.split('\n').map((s) => s.trim()).filter(Boolean);
    n.tickerAnim?.cancel();
    if (n.timer) { clearInterval(n.timer); n.timer = undefined; }
    if (e.tickerMode === 'flip') {
      const grid = document.createElement('div');
      Object.assign(grid.style, { display: 'grid', width: '100%' });
      const item = (t: string) => { const s = document.createElement('span'); s.style.gridArea = '1 / 1'; s.style.display = 'block'; s.textContent = t; return s; };
      const firstItem = item(items[0] ?? '');
      grid.appendChild(firstItem); body.replaceChildren(grid); n.content = firstItem; n.lastText = text;
      let i = 0;
      if (items.length > 1) n.timer = window.setInterval(() => {
        if (this.disposed) return;
        i = (i + 1) % items.length;
        const cur = n.content as HTMLElement, nx = item(items[i]);
        grid.appendChild(nx);
        cur.animate([{ transform: 'translateY(0)', opacity: 1 }, { transform: 'translateY(-100%)', opacity: 0 }], { duration: 450, easing: EASE.inOut, fill: 'forwards' }).onfinish = () => cur.remove();
        nx.animate([{ transform: 'translateY(100%)', opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }], { duration: 450, easing: EASE.inOut });
        n.content = nx;
      }, Math.max(1500, (e.flipSeconds ?? 5) * 1000));
      return;
    }
    const strip = document.createElement('div');
    Object.assign(strip.style, { display: 'flex', whiteSpace: 'pre', width: 'max-content', willChange: 'transform' });
    const copy = () => { const s = document.createElement('span'); s.textContent = items.join(e.separator ?? '   •   ') + (e.separator ?? '   •   '); return s; };
    strip.append(copy(), copy());
    Object.assign(body.style, { alignItems: 'flex-start' });
    body.replaceChildren(strip); n.content = strip; n.lastText = text;
    const start = () => {
      if (this.disposed) return;
      const w = (strip.firstChild as HTMLElement).getBoundingClientRect().width / (this.scaleOf(body) || 1);
      if (!w) return;
      // a second copy behind the first one: the text never ends
      while (strip.getBoundingClientRect().width / (this.scaleOf(body) || 1) < w + body.clientWidth) strip.append(copy());
      n.tickerAnim = strip.animate([{ transform: 'translateX(0)' }, { transform: `translateX(${-w}px)` }], { duration: (w / Math.max(10, e.speed ?? 120)) * 1000, iterations: Infinity, easing: 'linear' });
      if (!first) n.tickerAnim.currentTime = 0;
    };
    requestAnimationFrame(start);
  }
  /** the page may draw the stage smaller (the editor, the live page): measured sizes come back in stage pixels */
  private scaleOf(el: HTMLElement) { const r = el.getBoundingClientRect(); return el.clientWidth ? r.width / el.clientWidth : 1; }

  // ---------- animations ----------
  private addAnim(el: HTMLElement, a: Anim, phase: 'in' | 'out', extraDelay: number) {
    if (!a || a.preset === 'none' || !a.dur) return;
    const h = hiddenFrame(a, phase), s = shownFrame(h);
    const origin = growOrigin(a, phase);
    if (origin) el.style.transformOrigin = origin;
    const frames = phase === 'in' ? [h, s] : [s, h];
    const anim = el.animate(frames, { duration: a.dur, delay: Math.max(0, (a.delay || 0) + extraDelay), easing: EASE[a.ease] ?? EASE.out, fill: 'both' });
    anim.pause();
    this.anims.push(anim);
  }
  private schedule(n: Node, phase: 'in' | 'out', base: number) {
    const a = phase === 'in' ? n.e.in : n.e.out;
    if (n.e.type === 'list') {
      const st = a?.stagger || 0;
      (n.rows ?? []).forEach((r, i) => {
        const rowBase = base + (a && a.preset !== 'none' ? (a.delay || 0) + (phase === 'in' ? i : ((n.rows!.length - 1 - i))) * st : 0);
        if (a && a.preset !== 'none') this.addAnim(r.holder, { ...a, delay: 0 }, phase, rowBase);
        for (const k of r.nodes) this.schedule(k, phase, rowBase);
      });
      return;
    }
    if (a && a.preset === 'letters' && n.e.type === 'text' && n.content) {
      const chars = [...n.content.querySelectorAll<HTMLElement>('.gfx-ch')];
      chars.forEach((c, i) => this.addAnim(c, { ...a, preset: 'letters', delay: 0 }, phase, base + (a.delay || 0) + (phase === 'in' ? i : chars.length - 1 - i) * (a.stagger || 25)));
    } else if (a && a.preset === 'letters') this.addAnim(n.io, { ...a, preset: 'slideFade' }, phase, base);
    else if (a) this.addAnim(n.io, a, phase, base);
    const childBase = base + (n.e.type === 'group' && a && a.preset !== 'none' ? (a.delay || 0) : 0);
    for (const k of n.kids) this.schedule(k, phase, childBase);
  }
  private startLoops(n: Node, inEnd: number) {
    const l = n.e.loop;
    if (l && l.preset !== 'none') {
      const k: Record<string, Keyframe[]> = {
        pulse: [{ transform: 'scale(1)' }, { transform: 'scale(1.045)' }, { transform: 'scale(1)' }],
        float: [{ transform: 'translateY(0)' }, { transform: 'translateY(-8px)' }, { transform: 'translateY(0)' }],
        spin: [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }],
        blink: [{ opacity: 1 }, { opacity: 0.25 }, { opacity: 1 }],
      };
      if (l.preset === 'shine') {
        const sh = document.createElement('div');
        Object.assign(sh.style, { position: 'absolute', inset: '0', overflow: 'hidden', borderRadius: css(n.e.radius), pointerEvents: 'none' });
        const bar = document.createElement('div');
        Object.assign(bar.style, { position: 'absolute', top: '0', bottom: '0', width: '40%', background: 'linear-gradient(100deg, transparent, rgba(255,255,255,.35), transparent)' });
        sh.appendChild(bar); n.lp.appendChild(sh);
        bar.animate([{ transform: 'translateX(-120%)' }, { transform: 'translateX(320%)' }], { duration: l.dur || 2500, delay: inEnd + (l.delay || 0), iterations: Infinity, easing: EASE.inOut, endDelay: 1200 });
      } else if (k[l.preset]) {
        n.lp.animate(k[l.preset], { duration: l.dur || 2000, delay: inEnd + (l.delay || 0), iterations: Infinity, easing: l.preset === 'spin' ? 'linear' : EASE.inOut });
      }
    }
    for (const c of n.kids) this.startLoops(c, inEnd);
    for (const r of n.rows ?? []) for (const c of r.nodes) this.startLoops(c, inEnd);
  }

  private clear() { for (const a of this.anims) a.cancel(); this.anims = []; }

  /** Builds the In, paused at ms. */
  private prepIn() { this.clear(); for (const n of this.nodes) this.schedule(n, 'in', 0); }
  private prepOut() { this.clear(); for (const n of this.nodes) this.schedule(n, 'out', 0); }
  private run(from = 0): Promise<void> {
    const anims = this.anims;
    for (const a of anims) { a.currentTime = from; a.play(); }
    return Promise.all(anims.map((a) => a.finished.catch(() => undefined))).then(() => undefined);
  }

  /** Plays the In (from ms into it: a page opened while the graphic is already coming in). */
  playIn(from = 0): Promise<void> {
    if (this.disposed) return Promise.resolve();
    this.phase = 'in';
    this.prepIn();
    const p = this.run(Math.max(0, from));
    for (const n of this.nodes) this.startLoops(n, Math.max(0, this.inMs - from));
    return p.then(() => { if (this.phase === 'in') this.phase = 'shown'; });
  }
  /** The end of the In at once: a graphic that was on air before the page opened. */
  showEnd() {
    this.phase = 'shown';
    this.clear();
    for (const n of this.nodes) this.startLoops(n, 0);
  }
  /** Plays the Out. Taken out while still coming in: it goes back the way it came. */
  playOut(): Promise<void> {
    if (this.disposed || this.phase === 'out' || this.phase === 'gone') return Promise.resolve();
    if (this.phase === 'in' && this.anims.some((a) => a.playState === 'running')) {
      this.phase = 'out';
      for (const a of this.anims) a.playbackRate = -1.6;
      return Promise.all(this.anims.map((a) => a.finished.catch(() => undefined))).then(() => { this.phase = 'gone'; this.root.style.visibility = 'hidden'; });
    }
    this.phase = 'out';
    this.prepOut();
    return this.run(0).then(() => { this.phase = 'gone'; });
  }
  /** Editor: the In or the Out stopped at ms. */
  seek(phase: 'in' | 'out', ms: number) {
    if (phase === 'in') this.prepIn(); else this.prepOut();
    for (const a of this.anims) a.currentTime = Math.max(0, ms);
  }

  /** New data while on air: only what changed moves (the change animations). */
  update(data: GfxData) {
    if (this.disposed) return;
    this.data = data;
    for (const n of this.nodes) this.refresh(n, data);
  }
  private refresh(n: Node, data: GfxData) { this.fillContent(n, data, false); }

  get current() { return this.data; }

  private stopNode(n: Node) {
    if (n.timer) clearInterval(n.timer);
    n.tickerAnim?.cancel();
    for (const k of n.kids) this.stopNode(k);
    for (const r of n.rows ?? []) for (const k of r.nodes) this.stopNode(k);
  }
  destroy() {
    this.disposed = true;
    this.clear();
    for (const n of this.nodes) this.stopNode(n);
    for (const v of this.root.querySelectorAll('video')) { v.pause(); v.removeAttribute('src'); v.load(); }
    this.root.remove();
  }
}
