// The GTZIP editor on made-up titles: whatever is copied, grouped, moved or removed, nothing on the screen jumps, no
// two names are the same and no animation points at something that is gone.
import { describe, expect, it } from 'vitest';
import { allNames, animationsOf, clone, duplicate, elements, fitLayer, GtNode, groupElements, insertElements, isElement, makeElement, moveElements, nodeAt, parseXml, pasteElements, pathKey, remove, renameElement, reorder, serializeXml, storyboards, ungroup, vec } from '../../src/services/gtzip/model.js';
import { animAt, ease, previewStoryboards, timelineLength } from '../../src/services/gtzip/anim.js';
import { addField } from '../../src/services/gtzip/fields.js';
import { repeatGroups, setCount } from '../../src/services/gtzip/params.js';

const rnd = (seed: number) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
/** A title with rows, nested layers, animations and awkward names. */
function title(seed: number): GtNode {
  const r = rnd(seed), int = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));
  let root: GtNode = { tag: 'Composition', attrs: { Width: '1920', Height: '1080' }, children: [] };
  const rows = int(2, 6);
  const names: string[] = [];
  const add = (n: GtNode, layer: number[] | null = null) => { const x = insertElements(root, [n], layer); root = x.root; names.push(n.attrs.Name); return x.added[0]; };
  add(makeElement('Rectangle', 'PANEL', [200, 100, 900, 80 + rows * 60]));
  add(makeElement('TextBlock', 'Title & "sub" <x>', [220, 110, 600, 50], { text: 'LINE\r\nTWO & <3>' }));
  for (let i = 1; i <= rows; i++) { add(makeElement('Rectangle', `BAR ${i}`, [220, 120 + i * 60, 860, 50])); add(makeElement('TextBlock', `NAME ${i}`, [300, 125 + i * 60, 300, 40], { text: `Team ${i}` })); add(makeElement('Image', `FLAG ${i}`, [230, 125 + i * 60, 60, 40])); }
  for (let k = 0; k < int(1, 3); k++) {
    const l = add(makeElement('Layer', `Group${k}`, [int(0, 300), int(0, 300), 0, 0]));
    for (let j = 0; j < int(1, 4); j++) add(makeElement(r() < 0.5 ? 'TextBlock' : 'Ellipse', `In${k}_${j}`, [int(-50, 700), int(-20, 700), int(10, 400), int(10, 200)]), l);
    if (r() < 0.6) { const inner = add(makeElement('Layer', `Deep${k}`, [int(1, 90), int(1, 90), 0, 0]), l); add(makeElement('Image', `Pic${k}`, [int(0, 90), int(0, 90), 100, 50]), inner); }
  }
  for (const type of [undefined, 'TransitionOut', 'DataChangeIn']) {
    root.children.push({ tag: 'Storyboard', attrs: type ? { Type: type, ...(type === 'DataChangeIn' ? { DataName: 'NAME 1.Text' } : {}) } : {}, children: [{ tag: 'Storyboard.Animations', attrs: {}, children: names.filter(() => r() < 0.6).map((o) => ({ tag: ['Fade', 'Fly', 'Reveal', 'Zoom', 'Wipe'][int(0, 4)], attrs: { Object: o, Delay: String(int(0, 9) / 10), Duration: String(int(1, 9) / 10) }, children: [] })) }] });
  }
  return root;
}
const boxes = (root: GtNode) => new Map(elements(root).filter((e) => e.node.tag !== 'Layer').map((e) => { const [x, y] = vec(e.node.attrs.Location); return [e.node.attrs.Name, `${Math.round((e.origin[0] + x) * 100) / 100},${Math.round((e.origin[1] + y) * 100) / 100}`] as const; }));
const named = (root: GtNode) => elements(root).map((e) => e.node.attrs.Name).filter(Boolean);
function whole(root: GtNode, what: string) {
  const n = named(root);
  expect(new Set(n).size, `${what}: a name twice`).toBe(n.length);
  const have = allNames(root);
  for (const sb of storyboards(root)) for (const a of animationsOf(sb.node)) expect(have.has(a.attrs.Object), `${what}: an animation of ${a.attrs.Object}, which is gone`).toBe(true);
  expect(serializeXml(root, true), `${what}: broken numbers`).not.toMatch(/NaN|undefined|Infinity/);
  const back = parseXml(serializeXml(root, true)).root;
  expect(serializeXml(back, false), `${what}: not the same after saving`).toBe(serializeXml(root, false));
}

describe.each(Array.from({ length: 12 }, (_, i) => i + 1))('title %i', (seed) => {
  const root = title(seed), before = serializeXml(root, false), r = rnd(seed * 77);
  const all = elements(root), pick = () => all[Math.floor(r() * all.length)].path;
  it('copies: names stay unique, the originals stay where they were', () => { for (let i = 0; i < 6; i++) { const x = duplicate(root, [pick(), pick()], { count: 1 + i, dx: 10 * i, dy: 60, delayStep: 0.05, ...(i % 2 ? { find: 'name', replace: 'Crew{n}' } : {}) }); whole(x.root, 'copy'); for (const [k, v] of boxes(root)) expect(boxes(x.root).get(k)).toBe(v); expect(x.added.length).toBeGreaterThan(0); } });
  it('removes with everything that points at it', () => { for (let i = 0; i < 6; i++) { const p = pick(), gone = nodeAt(root, p)!.attrs.Name; const x = remove(root, [p]); whole(x, 'remove'); expect(named(x)).not.toContain(gone); } expect(named(remove(root, all.map((e) => e.path)))).toEqual([]); });
  it('groups, cuts and takes apart in place', () => {
    const top = all.filter((e) => !e.parentPath).map((e) => e.path), sel = top.filter(() => r() < 0.5); if (!sel.length) sel.push(top[0]);
    const g = groupElements(root, sel, 'Group'); whole(g.root, 'group'); expect(boxes(g.root)).toEqual(expect.objectContaining({})); for (const [k, v] of boxes(root)) expect(boxes(g.root).get(k), `group ${k}`).toBe(v);
    const f = fitLayer(g.root, g.layer); whole(f, 'fit'); for (const [k, v] of boxes(root)) expect(boxes(f).get(k), `fit ${k}`).toBe(v);
    const u = ungroup(f, g.layer); whole(u.root, 'ungroup'); for (const [k, v] of boxes(root)) expect(boxes(u.root).get(k), `ungroup ${k}`).toBe(v);
    expect(named(u.root).sort()).toEqual(named(root).sort()); expect(u.added.length).toBe(sel.length);
  });
  it('moves between layers in place, never into itself', () => {
    const layers = all.filter((e) => e.node.tag === 'Layer');
    for (const l of layers) for (let i = 0; i < 4; i++) { const p = pick(); if (pathKey(l.path) === pathKey(p) || pathKey(l.path).startsWith(`${pathKey(p)}/`)) { expect(() => moveElements(root, [p], l.path)).toThrow(/inside itself/); continue; } const x = moveElements(root, [p], l.path); whole(x.root, 'move'); for (const [k, v] of boxes(root)) expect(boxes(x.root).get(k), k).toBe(v); }
  });
  it('pastes twice without a name repeated', () => { const n = clone(nodeAt(root, pick())!); const a = pasteElements(root, [n], null, 20, 20), b = pasteElements(a.root, [n], null, 40, 40); whole(b.root, 'paste'); expect(b.added.length).toBeGreaterThan(0); });
  it('up and down in the drawing order ends where it began', () => { const p = pick(); const up = reorder(root, p, 1); whole(up.root, 'reorder'); const back = reorder(up.root, up.path, -1); if (pathKey(up.path) !== pathKey(p)) expect(serializeXml(back.root, false)).toBe(before); });
  it('renames everywhere', () => { const x = clone(root); renameElement(x, 'NAME 1', 'CREW & "1"'); whole(x, 'rename'); expect(named(x)).toContain('CREW & "1"'); expect(storyboards(x).some((s) => s.node.attrs.DataName === 'CREW & "1".Text')).toBe(true); });
  it('more and fewer rows, and back', () => {
    for (const g of repeatGroups(root)) for (const n of [1, 2, 3, 8]) for (const o of [{}, { shiftAfter: true, stretch: true, center: true }]) { const x = setCount(root, g.id, n, o); whole(x.root, `count ${g.label} → ${n}`); const again = repeatGroups(x.root).find((y) => y.id === g.id || y.label.startsWith(g.label.split(' ')[0])); if (again && n > 1) expect(again.count, `${g.label} → ${n}`).toBe(n); }
  });
  it('a new field on every row or once', () => { for (const g of [null, ...repeatGroups(root).map((x) => x.id)]) { const x = addField(root, { name: 'STATUS', sample: 'OCS', group: g }); whole(x.root, 'add field'); expect(x.added.length).toBeGreaterThan(0); } });
  it('plays in and out: as designed once it is in, and no broken numbers on the way', () => {
    const p = previewStoryboards(root), segs = [{ sb: p.in!, phase: 'in' as const, start: 0 }, { sb: p.out!, phase: 'out' as const, start: 3 }];
    for (let t = 0; t <= timelineLength(segs) + 0.5; t += 0.1) { const look = animAt(segs, t, [1920, 1080]); for (const e of all) { const s = look(e.node, 10, 20, 300, 50); if (s) for (const v of [s.alpha, s.dx, s.dy, s.sx, s.sy, s.rot, ...(s.clip ?? [])]) expect(Number.isFinite(v)).toBe(true); } }
    const still = animAt(segs, 2.9, [1920, 1080]);
    for (const e of all) { const s = still(e.node, 10, 20, 300, 50); if (s) expect([s.alpha, s.dx, s.dy, s.sx, s.sy].map((v) => Math.round(v * 1000) / 1000 + 0)).toEqual([1, 0, 0, 1, 1]); }
  });
  it('the title given in is never changed', () => { expect(serializeXml(root, false)).toBe(before); });
});

describe('damaged XML', () => {
  const xml = serializeXml(title(3), true);
  it.each(Array.from({ length: 25 }, (_, i) => Math.floor(((i + 1) * xml.length) / 26)))('cut off at %i: an error at once, never an endless loop', (n) => { expect(() => parseXml(xml.slice(0, n))).toThrow(); });
  it.each([['an open comment', '<a><!-- x'], ['an open CDATA', '<a><![CDATA[ x'], ['an open instruction', '<a><?x'], ['an open end tag', '<a></a'], ['empty', ''], ['no element', 'hello'], ['a bad attribute', '<a b=c />'], ['a bad character number', '<a b="&#x110000;" />'], ['never closed', '<a><b>']])('%s', (_n, x) => { expect(() => parseXml(x)).toThrow(); });
  it.each([['a comment', '<a><!-- <b> --><c /></a>'], ['CDATA', '<a><![CDATA[<b>&amp;]]></a>'], ['a byte order mark', '\ufeff<a />'], ['single quotes', "<a b='1' />"], ['entities', '<a b="&#65;&#x42;&amp;&lt;" />']])('%s is read', (_n, x) => { expect(parseXml(x).root.tag).toBe('a'); });
});
it.each(['Linear', 'CubicEasingIn', 'CubicEasingOut', 'CubicEasingInOut', 'QuadraticEasingInOut', 'QuarticEasingInOut', 'QuinticEasingInOut', 'nonsense', undefined])('easing %s goes from 0 to 1', (n) => { expect([ease(n, 0), ease(n, 1)].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0, 1]); expect(ease(n, 9)).toBeCloseTo(1); expect(isElement({ tag: 'Fly', attrs: {}, children: [] })).toBe(false); });

describe('one animation', () => {
  const node = (tag: string, dir: string) => ({ tag: 'Storyboard', attrs: {}, children: [{ tag: 'Storyboard.Animations', attrs: {}, children: [{ tag, attrs: { Object: 'X', Direction: dir, Duration: '1' }, children: [] }] }] }) as GtNode;
  const cases = ['Fade', 'Fly', 'Slide', 'Reveal', 'Wipe', 'Expand', 'Zoom', 'Spin'].flatMap((t) => ['Left', 'Right', 'Top', 'Bottom'].map((d) => [t, d]));
  it.each(cases)('%s %s: nothing to see at the start of In and at the end of Out, all of it at the end of In', (tag, dir) => {
    const at = (phase: 'in' | 'out', t: number) => animAt([{ sb: node(tag, dir), phase, start: 0 }], t, [1920, 1080])({ tag: 'Image', attrs: { Name: 'X' }, children: [] }, 100, 200, 300, 50)!;
    /** the part of the element on the screen, roughly */
    const seen = (s: ReturnType<typeof at>) => { let x = 100 + s.dx, y = 200 + s.dy, w = 300 * s.sx, h = 50 * s.sy; const c = s.clip ?? [0, 0, 1920, 1080]; const x1 = Math.min(x + w, c[0] + c[2]), y1 = Math.min(y + h, c[1] + c[3]); x = Math.max(x, c[0]); y = Math.max(y, c[1]); w = Math.max(0, x1 - x); h = Math.max(0, y1 - y); return Math.round(w * h * s.alpha); };
    expect([seen(at('in', 0)), seen(at('in', 1)), seen(at('out', 0)), seen(at('out', 1))]).toEqual([0, 15000, 15000, 0]);
  });
});
