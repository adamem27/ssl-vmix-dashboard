/**
 * A GT title (.gtzip, as the GTZIP editor has it) as an HTML graphic: the same layers, names, colours and animations.
 * A field the dashboard fills in vMix is bound to the same data (source kind "title"); any other text or picture
 * becomes a value the operator types, named after its layer, as a title's fields are in vMix.
 */
import { animationsOf, argbToCss as cssOf, bitmap, brush, child, innerComposition, isElement, isVisible, size, storyboards, vec } from '../gtzip/model.js';
import { DEFAULT_GRAPHICS } from '../show.js';
/** A field's name as titles are matched: "POS 1.Text", "Pos1" → pos1. */
export const titleKey = (n) => n.replace(/\.(Text|Source|Colour|Color|Visible)$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
/** The dashboard's graphic a title belongs to, by its name (ssl_welcome 2 → welcome). */
export function graphicOfTitle(name) {
    const n = name.trim().toLowerCase().replace(/\.gtzip$/, '').replace(/[\s_-]*(copy|v?\d+)$/, '').replace(/[\s-]+/g, '_');
    const hits = DEFAULT_GRAPHICS.filter((g) => g.inputs.some((i) => n === i.toLowerCase()));
    return hits[0]?.id ?? null;
}
/** #rrggbb when it is opaque, as the editor writes it. */
const argbToCss = (c) => { const v = cssOf(c), m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*1(?:\.0+)?)?\)$/.exec(v ?? ''); return m ? `#${m.slice(1, 4).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}` : v; };
const WEIGHT = { Thin: 100, ExtraLight: 200, Light: 300, Normal: 400, Regular: 400, Medium: 500, SemiBold: 600, DemiBold: 600, Bold: 700, ExtraBold: 800, Black: 900 };
const NONE = { preset: 'none', delay: 0, dur: 0, ease: 'out' };
const IN_DIR = { Left: 'right', Right: 'left', Top: 'down', Bottom: 'up' };
const OUT_DIR = { Left: 'left', Right: 'right', Top: 'up', Bottom: 'down' };
const easeOf = (i = 'CubicEasingInOut') => i === 'Linear' ? 'linear' : /^Back/.test(i) ? 'back' : /^(Bounce|Elastic)/.test(i) ? 'spring' : /InOut$/.test(i) ? 'inOut' : /In$/.test(i) ? 'in' : 'out';
function fillOf(b) {
    const none = { kind: 'none', color: '#1A2160', color2: '#2B3590', angle: 90 };
    if (!b)
        return none;
    if (b.attrs.Type === 'LinearGradient') {
        const stops = [...(child(b, 'Brush.Stops')?.children ?? [])].sort((x, y) => Number(x.attrs.Position ?? 0) - Number(y.attrs.Position ?? 0));
        const c1 = argbToCss(stops[0]?.attrs.Color), c2 = argbToCss(stops.at(-1)?.attrs.Color);
        if (!c1 || !c2)
            return none;
        const [sx, sy] = (b.attrs.StartPoint ?? '0,0').split(',').map(Number), [ex, ey] = (b.attrs.EndPoint ?? '1,1').split(',').map(Number);
        return { kind: 'linear', color: c1, color2: c2, angle: Math.round((Math.atan2(ey - sy, ex - sx) * 180) / Math.PI + 90 + 360) % 360 };
    }
    const c = argbToCss(b.attrs.Color);
    return c ? { ...none, kind: 'solid', color: c, color2: c } : none;
}
export function fromTitle(root, o) {
    const W = Number(root.attrs.Width ?? 1920), H = Number(root.attrs.Height ?? 1080);
    const notes = [], fields = [], keys = new Set();
    let n = 0, used = false, race = false;
    const sbs = storyboards(root), of = (t) => sbs.find((s) => s.type === t);
    const inSb = of('TransitionIn'), outSb = of('TransitionOut');
    /** `box`: where the element is on the whole picture, for a flight from the edge of it. */
    const animOf = (sb, phase, name, box, top) => {
        if (!sb)
            return top ? { preset: 'fade', delay: 0, dur: 300, ease: phase === 'in' ? 'out' : 'in' } : NONE; // no animation of its own: the fade of a vMix overlay
        const list = name ? sb.animations.filter((a) => a.attrs.Object === name && a.tag !== 'Pulse') : [];
        if (!list.length)
            return NONE;
        const start = Math.min(...list.map((a) => Number(a.attrs.Delay ?? 0))), end = Math.max(...list.map((a) => Number(a.attrs.Delay ?? 0) + Number(a.attrs.Duration ?? 1)));
        const main = list.find((a) => a.tag !== 'Fade') ?? list[0], fade = list.some((a) => a.tag === 'Fade');
        const gt = main.attrs.Direction ?? 'Left', dir = (phase === 'in' ? IN_DIR : OUT_DIR)[gt] ?? 'up';
        const base = { delay: Math.round(start * 1000), dur: Math.round((end - start) * 1000), ease: easeOf(main.attrs.Interpolation) };
        const [x, y, w, h] = box;
        switch (main.tag) {
            case 'Fly': return { ...base, preset: fade ? 'slideFade' : 'slide', dir, dist: Math.max(10, Math.round(gt === 'Left' ? x + w : gt === 'Right' ? W - x : gt === 'Top' ? y + h : H - y)) };
            case 'Reveal':
            case 'Wipe':
            case 'Slide': return { ...base, preset: 'wipe', dir };
            case 'Expand': return { ...base, preset: 'grow', dir };
            case 'Zoom':
            case 'Spin': return { ...base, preset: 'scale', dist: 0 };
            default: return { ...base, preset: 'fade' };
        }
    };
    /** What the text or picture of a layer is: the dashboard's data, else a value the operator fills in. */
    const content = (name, type, now) => {
        if (!name)
            return now;
        const k = titleKey(name);
        // GT cuts long names; the dashboard's own are whole
        const hit = o.graphic ? (o.has.has(k) ? k : k.length >= 11 ? [...o.has].find((x) => x.startsWith(k)) : undefined) : undefined;
        if (hit) {
            used = true;
            return `{{title.${hit}}}`;
        }
        let key = name.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 36) || 'value';
        if (key === 'title' || key === 'race')
            key += '_1';
        for (let i = 2, b = key; keys.has(key); i++)
            key = `${b}_${i}`;
        keys.add(key);
        fields.push({ key, label: name, type, default: now });
        return `{{${key}}}`;
    };
    const walk = (comp, ox, oy, pw, ph, depth, wait = { in: 0, out: 0 }) => {
        const byName = new Map(comp.children.filter((c) => c.attrs.Name).map((c) => [c.attrs.Name, c]));
        const maskOf = (e) => byName.get(e.children.find((c) => c.tag === `${e.tag}.Mask`)?.children[0]?.attrs.Object ?? '') ?? null;
        const masks = new Set(comp.children.map(maskOf).filter(Boolean));
        const out = [];
        for (const e of comp.children) {
            if (!isElement(e) || masks.has(e))
                continue;
            const name = e.attrs.Name, [x, y] = vec(e.attrs.Location), [w, h] = size(e, [pw, ph]), box = [ox + x, oy + y, w, h];
            const el = {
                id: `g${(++n).toString(36)}`, name: name ?? e.tag, type: 'rect', x, y, w: Math.max(1, w), h: Math.max(1, h), rotation: 0, opacity: e.attrs.Opacity != null ? Number(e.attrs.Opacity) : 1,
                fill: fillOf(null), radius: 0, border: { width: 0, color: '#ffffff' }, shadow: { on: false, x: 0, y: 8, blur: 24, color: 'rgba(0,0,0,.35)' },
                in: animOf(inSb, 'in', name, box, depth === 0), out: animOf(outSb, 'out', name, box, depth === 0), loop: { preset: 'none', dur: 2000, delay: 0 }, change: { preset: 'crossfade', dur: 300 },
                ...(isVisible(e) ? {} : { hidden: true }), ...(e.attrs.Locked === 'True' ? { locked: true } : {}),
            };
            // a layer's delay counts for what is in it here; in a title every delay counts from the start
            for (const p of ['in', 'out'])
                if (el[p].preset !== 'none')
                    el[p] = { ...el[p], delay: Math.max(0, el[p].delay - wait[p]) };
            let extra = null;
            if (e.tag === 'Layer') {
                const inner = innerComposition(e);
                Object.assign(el, { type: 'group', clip: true, children: inner ? walk(inner, ox + x, oy + y, w, h, depth + 1, { in: wait.in + (el.in.preset === 'none' ? 0 : el.in.delay), out: wait.out + (el.out.preset === 'none' ? 0 : el.out.delay) }) : [] });
            }
            else if (e.tag === 'Rectangle' || e.tag === 'Ellipse') {
                const sw = Number(e.attrs.StrokeThickness ?? 0), stroke = sw > 0 ? fillOf(brush(e, 'Stroke')) : null;
                Object.assign(el, { fill: fillOf(brush(e, 'Fill')), radius: e.tag === 'Ellipse' ? Math.round(Math.max(w, h)) : vec(e.attrs.Radius)[0], ...(stroke && stroke.kind !== 'none' ? { border: { width: sw, color: stroke.color } } : {}) });
            }
            else if (e.tag === 'Image') {
                const src = bitmap(e)?.attrs.Source ?? '', mode = e.attrs.SizeMode ?? 'Uniform';
                const pic = src ? o.picture(src) : '', isData = !!name && !!o.graphic && o.has.has(titleKey(name));
                // a drawn picture (a panel, a bar) stays part of the graphic; an empty one, or one with data, is a field
                Object.assign(el, { type: 'image', src: isData || !pic ? content(name, 'image', pic) : pic, objectFit: mode === 'Stretch' ? 'fill' : mode === 'UniformToFill' ? 'cover' : 'contain' });
                if (e.children.some((c) => c.tag === 'Image.Effects' && c.children.some((f) => f.tag === 'FlipX')))
                    notes.push(`"${el.name}" is mirrored in the title: turn the picture itself.`);
            }
            else if (e.tag === 'TextBlock' || e.tag === 'Text3D' || e.tag === 'Ticker') {
                const f = fillOf(brush(e, 'Fill')), now = (e.attrs.Text ?? '').replace(/\r\n/g, '\n');
                Object.assign(el, {
                    type: e.tag === 'Ticker' ? 'ticker' : 'text', font: e.attrs.FontFamily ?? 'Arial', size: Number(e.attrs.FontSize ?? 24), weight: WEIGHT[e.attrs.FontWeight ?? 'Normal'] ?? 400, italic: e.attrs.FontStyle === 'Italic',
                    color: f.kind === 'none' ? '#ffffff' : f.color, align: { Center: 'center', Right: 'right' }[e.attrs.TextAlign ?? ''] ?? 'left', valign: { Center: 'middle', Bottom: 'bottom' }[e.attrs.VerticalAlign ?? ''] ?? 'top',
                    spacing: 0, lineHeight: 1.2, fit: 'shrink', padX: 0,
                    ...(e.tag === 'Ticker' ? { speed: 120, separator: '   •   ', tickerMode: 'crawl', clip: true } : {}),
                });
                if ((o.graphic === 'trk_clock' && titleKey(name ?? '') === 'clock') || (o.graphic === 'trk_countdown' && titleKey(name ?? '') === 'countdown')) {
                    // counted by the page itself, to the second; the time of a finished race stands
                    race = true;
                    extra = { ...structuredClone(el), id: `g${(++n).toString(36)}`, name: `${el.name} (end)`, text: '{{race.Final time}}', showIf: '{{race.Final time}}' };
                    Object.assign(el, { type: 'clock', clock: 'race', clockFormat: '', timezone: '', target: '{{race.Start}}', showIf: '!{{race.Final time}}' });
                }
                else
                    el.text = content(name, now.includes('\n') || e.tag === 'Ticker' ? 'longtext' : 'text', now);
            }
            else {
                notes.push(`"${name ?? e.tag}" (${e.tag}) cannot be drawn here and was left out.`);
                continue;
            }
            const mask = maskOf(e);
            if (mask) {
                // the mask stands still while the picture flies in it, as in vMix
                const [mx, my] = vec(mask.attrs.Location), [mw, mh] = size(mask, [pw, ph]);
                out.push({ ...structuredClone(el), id: `g${(++n).toString(36)}`, name: `${el.name} (mask)`, type: 'group', x: mx, y: my, w: mw, h: mh, opacity: 1, text: undefined, src: undefined, fill: fillOf(null), border: { width: 0, color: '#ffffff' }, radius: vec(mask.attrs.Radius)[0], clip: true, in: NONE, out: NONE, children: [{ ...el, x: x - mx, y: y - my }] });
            }
            else
                out.push(el);
            if (extra)
                out.push(extra);
        }
        return out;
    };
    const elements = walk(root, 0, 0, W, H, 0);
    const len = (sb) => sb ? Math.round(1000 * Math.max(0, ...animationsOf(sb.node).map((a) => Number(a.attrs.Delay ?? 0) + Number(a.attrs.Duration ?? 1)))) : 300;
    return {
        id: o.id, name: o.name, category: 'From GT titles', width: W, height: H, layer: o.graphic?.startsWith('trk_') ? 4 : DEFAULT_GRAPHICS.find((g) => g.id === o.graphic)?.kind === 'board' ? 2 : 6, duration: 0, replace: 'sequential',
        notes: [...new Set(notes)].join('\n').slice(0, 1900), fields: fields.slice(0, 300),
        sources: [...(used ? [{ key: 'title', kind: 'title', sheet: o.graphic }] : []), ...(race ? [{ key: 'race', kind: 'sheet', sheet: 'Tracking race' }] : [])],
        elements, timing: { in: len(inSb), out: len(outSb) },
    };
}
