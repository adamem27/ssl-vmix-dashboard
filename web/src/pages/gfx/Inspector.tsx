// The right side of the editor: what the picked element looks like and how it moves; with nothing picked, the graphic
// itself, its values and where its data comes from.
import { ReactNode, useState } from 'react';
import { Popover } from '../../components/kit';
import { cx } from '../../components/ui';
import { NO_ANIM, placeholdersIn } from '../../gfx/model';
import type { Anim, AnimPreset, ChangePreset, Dir, Ease, FieldType, GfxElement, GfxField, GfxSource, GfxTemplate, LoopPreset } from '../../gfx/types';
import { ContentBox, ListRows } from './Content';
import { useGfx, useGfxData } from './data';
import { ColorField, NumberField, ValuesForm } from './parts';

/** A label and its control. In a two-column grid the label is short (narrow). */
export const Row = ({ label, children, narrow }: { label: string; children: ReactNode; narrow?: boolean }) => (
  <div className={cx('grid items-center gap-2', narrow ? 'grid-cols-[40px_minmax(0,1fr)]' : 'grid-cols-[64px_minmax(0,1fr)]')}><span className="truncate text-xs text-ink-400" title={label}>{label}</span><div className="min-w-0">{children}</div></div>
);
const Pair = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">{children}</div>;
export function Section({ title, children, open: o = true, right }: { title: string; children: ReactNode; open?: boolean; right?: ReactNode }) {
  const [open, setOpen] = useState(o);
  return (
    <section className="border-b border-ink-800">
      <div className="flex h-9 items-center gap-2 px-3">
        <button className="flex flex-1 items-center gap-1.5 text-left text-xs font-semibold uppercase tracking-wide text-ink-400 hover:text-ink-100" onClick={() => setOpen(!open)}>
          <span className={cx('inline-block transition-transform', open && 'rotate-90')}>›</span>{title}
        </button>
        {right}
      </div>
      {open && <div className="space-y-2 px-3 pb-3">{children}</div>}
    </section>
  );
}
const Sel = <T extends string>({ value, onChange, options }: { value: T | undefined; onChange: (v: T) => void; options: readonly (readonly [T, string])[] }) => (
  <select className="input !h-7 !py-0 !pl-2 text-xs" value={value ?? options[0][0]} onChange={(e) => onChange(e.target.value as T)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
);

const PRESETS: [AnimPreset, string][] = [['none', 'None'], ['fade', 'Fade'], ['slide', 'Slide'], ['slideFade', 'Slide + fade'], ['wipe', 'Wipe (reveal)'], ['grow', 'Grow'], ['scale', 'Scale'], ['pop', 'Pop'], ['blur', 'Blur'], ['flip', 'Flip'], ['letters', 'Letter by letter']];
const EASES: [Ease, string][] = [['out', 'Ease out'], ['in', 'Ease in'], ['inOut', 'Ease in-out'], ['expo', 'Expo (snappy)'], ['back', 'Back (overshoot)'], ['spring', 'Spring'], ['linear', 'Linear']];
const DIRS: [Dir, string][] = [['up', '↑ Up'], ['down', '↓ Down'], ['left', '← Left'], ['right', '→ Right']];
const LOOPS: [LoopPreset, string][] = [['none', 'None'], ['pulse', 'Pulse'], ['shine', 'Shine'], ['float', 'Float'], ['blink', 'Blink'], ['spin', 'Spin']];
const CHANGES: [ChangePreset, string][] = [['crossfade', 'Cross-fade'], ['slideUp', 'Roll up'], ['slideDown', 'Roll down'], ['flip', 'Flip'], ['blur', 'Blur'], ['count', 'Count (numbers)'], ['none', 'Cut']];

function AnimEditor({ a, onChange, list }: { a: Anim; onChange: (p: Partial<Anim>) => void; list?: boolean }) {
  const p = a?.preset ?? 'none';
  const [more, setMore] = useState(false);
  return (
    <div className="space-y-1.5">
      <Row label="Effect"><Sel value={p} onChange={(v) => onChange({ preset: v, dur: a.dur || 400 })} options={PRESETS} /></Row>
      {p !== 'none' && <>
        {['slide', 'slideFade', 'wipe', 'grow'].includes(p) && <Row label="Direction"><Sel value={a.dir ?? (p === 'wipe' || p === 'grow' ? 'right' : 'up')} onChange={(v) => onChange({ dir: v })} options={DIRS} /></Row>}
        <Pair>
          <Row narrow label="Delay"><NumberField value={a.delay} onChange={(v) => onChange({ delay: v })} step={50} min={0} suffix="ms" /></Row>
          <Row narrow label="Length"><NumberField value={a.dur} onChange={(v) => onChange({ dur: v })} step={50} min={0} suffix="ms" /></Row>
        </Pair>
        {more ? <>
        <Row label="Easing"><Sel value={a.ease} onChange={(v) => onChange({ ease: v })} options={EASES} /></Row>
        {['slide', 'slideFade', 'letters'].includes(p) && <Row label="Distance"><NumberField value={a.dist ?? 40} onChange={(v) => onChange({ dist: v })} step={5} suffix="px" /></Row>}
        {p === 'scale' && <Row label="From"><NumberField value={a.dist ?? 60} onChange={(v) => onChange({ dist: v })} step={5} min={0} max={300} suffix="%" /></Row>}
        {p === 'blur' && <Row label="Blur"><NumberField value={a.dist ?? 24} onChange={(v) => onChange({ dist: v })} step={2} min={0} suffix="px" /></Row>}
        {(list || p === 'letters') && <Row label={list ? 'Row after' : 'Letter after'}><NumberField value={a.stagger ?? (p === 'letters' ? 25 : 0)} onChange={(v) => onChange({ stagger: v })} step={10} min={0} suffix="ms" /></Row>}
        </> : <button className="text-[11px] text-ink-500 hover:text-ink-200" onClick={() => setMore(true)}>More…</button>}
      </>}
    </div>
  );
}

/** {{…}} to put in a text: the values of the graphic and the columns its sources find. */
export function DataPicker({ tpl, onPick, inList }: { tpl: GfxTemplate; onPick: (token: string) => void; inList?: GfxElement | null }) {
  const cat = useGfxData();
  const sheets = cat.data?.sheets ?? [];
  const groups: { title: string; items: [string, string][] }[] = [
    { title: 'Values', items: tpl.fields.map((f) => [`{{${f.key}}}`, f.label || f.key]) },
    ...tpl.sources.filter((s) => !s.many).map((s) => ({ title: `${s.key} (${s.kind === 'url' ? 'web' : s.sheet})`, items: (sheets.find((x) => x.name === s.sheet)?.columns ?? []).map((c) => [`{{${s.key}.${c}}}`, c] as [string, string]) })),
  ];
  const listSrc = inList ? tpl.sources.find((s) => s.key === (inList.source ?? '').replace(/[{}]/g, '').trim()) : null;
  if (inList) groups.unshift({ title: `Row of ${inList.name}`, items: [['{{i}}', 'Row number'], ...((sheets.find((x) => x.name === listSrc?.sheet)?.columns ?? ['text']).map((c) => [`{{row.${c}}}`, c] as [string, string]))] });
  return (
    <Popover width={280} button={({ toggle }) => <button type="button" onClick={toggle} className="rounded border border-ink-700 bg-ink-850 px-1.5 py-0.5 text-[11px] font-semibold text-accent-300 hover:bg-ink-800" title="Put data from the dashboard into the text">{'{ } Data'}</button>}>
      {(close) => (
        <div className="max-h-80 overflow-y-auto p-1 text-xs">
          {groups.filter((g) => g.items.length).map((g) => (
            <div key={g.title} className="mb-1">
              <div className="px-2 py-1 font-semibold uppercase tracking-wide text-ink-500">{g.title}</div>
              {g.items.map(([tok, label]) => <button key={tok} className="flex w-full items-center gap-2 rounded px-2 py-1 text-left hover:bg-ink-800" onClick={() => { onPick(tok); close(); }}><span className="min-w-0 flex-1 truncate text-ink-100">{label}</span><code className="truncate text-[10px] text-ink-500">{tok}</code></button>)}
            </div>
          ))}
          {!groups.some((g) => g.items.length) && <p className="p-2 text-ink-500">Add values or a data source to the graphic first (nothing picked → Data).</p>}
          <p className="border-t border-ink-800 px-2 pt-1.5 text-[11px] text-ink-500">Add <code>|upper</code>, <code>|lower</code>, <code>|first</code>, <code>|last</code>, <code>|default:…</code> inside the braces to change it.</p>
        </div>
      )}
    </Popover>
  );
}

export function ElementInspector({ tpl, e, parent, onChange, textRef, values, change, onRename }: { values: Record<string, string>; change: (f: (t: GfxTemplate) => GfxTemplate, key?: string) => void; onRename: (n: string) => void; tpl: GfxTemplate; e: GfxElement; parent: GfxElement | null; onChange: (p: Partial<GfxElement>, key?: string) => void; textRef?: React.Ref<HTMLTextAreaElement> }) {
  const gfx = useGfx();
  const fonts = ['Inter Variable', 'Archivo Variable', 'Arial', 'Georgia', 'Impact', ...(gfx.data?.fonts.map((f) => f.family) ?? [])];
  const media = e.type === 'image' || e.type === 'video';
  const isText = e.type === 'text' || e.type === 'ticker' || e.type === 'clock';
  const listParent = parent?.type === 'list' ? parent : null;
  const listSheet = tpl.sources.some((s) => s.kind === 'sheet' && s.key === (e.source ?? '').replace(/[{}\s]/g, ''));
  const set = (k: keyof GfxElement) => (v: unknown) => onChange({ [k]: v } as Partial<GfxElement>, `${e.id}.${String(k)}`);
  return (
    <div className="text-sm">
      <div className="flex items-center gap-2 border-b border-ink-800 p-3">
        <input className="input !h-8 !py-0 font-semibold" value={e.name} onChange={(ev) => onRename(ev.target.value)} aria-label="Name" />
        <span className="rounded bg-ink-800 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-ink-400">{e.type}</span>
      </div>
      {listParent && <p className="border-b border-ink-800 bg-accent-500/10 px-3 py-2 text-xs text-accent-200">Part of each row of <b>{listParent.name}</b>: drawn once per row, here in the first one. Its place counts from the row.</p>}

      {e.type !== 'clock' && (isText || media) && <Section title={e.type === 'ticker' ? 'News' : 'Shows'}>
        <ContentBox tpl={tpl} e={e} list={listParent} values={values} onChange={change} textRef={textRef} raw={isText ? <>
          <div className="flex items-center justify-between"><span className="text-xs text-ink-400">Text with data in it</span><DataPicker tpl={tpl} inList={listParent} onPick={(t) => set('text')((e.text ?? '') + t)} /></div>
          <textarea ref={textRef} className="input min-h-[64px] font-mono text-xs" value={e.text ?? ''} onChange={(ev) => set('text')(ev.target.value)} spellCheck={false} />
        </> : <>
          <div className="flex items-center justify-between"><span className="text-xs text-ink-400">Web address or data</span><DataPicker tpl={tpl} inList={listParent} onPick={(t) => set('src')(t)} /></div>
          <input className="input !h-8 !py-0 font-mono text-xs" value={e.src ?? ''} onChange={(ev) => set('src')(ev.target.value)} placeholder="https://…" spellCheck={false} />
        </>} />
        {media && <Row label="Fit"><Sel value={e.objectFit ?? 'contain'} onChange={set('objectFit')} options={[['contain', 'Whole picture'], ['cover', 'Fill the box (crop)'], ['fill', 'Stretch']] as const} /></Row>}
        {e.type === 'video' && <label className="flex items-center gap-1.5 text-xs text-ink-300"><input type="checkbox" checked={e.loopVideo !== false} onChange={(ev) => set('loopVideo')(ev.target.checked)} /> Loop</label>}
      </Section>}

      {isText && (
        <Section title={e.type === 'clock' ? 'Clock' : 'Text style'}>
          {e.type === 'clock' && <>
            <Row label="Shows"><Sel value={e.clock ?? 'time'} onChange={set('clock')} options={[['time', 'Time of day'], ['countdown', 'Countdown'], ['race', 'Race clock: to the start, then since it'], ['stopwatch', 'Time since the take']] as const} /></Row>
            <Row label="Format"><input className="input !h-7 !py-0 font-mono text-xs" value={e.clockFormat ?? ''} placeholder={e.clock === 'time' ? 'HH:mm' : 'mm:ss'} onChange={(ev) => set('clockFormat')(ev.target.value)} /></Row>
            {e.clock !== 'stopwatch' && <Row label="Time zone"><input className="input !h-7 !py-0 text-xs" value={e.timezone ?? ''} placeholder="this computer's (e.g. Europe/Zurich)" onChange={(ev) => set('timezone')(ev.target.value)} /></Row>}
            {(e.clock === 'countdown' || e.clock === 'race') && <Row label={e.clock === 'race' ? 'Start' : 'Until'}><div className="flex gap-1"><input className="input !h-7 !py-0 font-mono text-xs" value={e.target ?? ''} placeholder="14:30, +300 or {{start}}" onChange={(ev) => set('target')(ev.target.value)} /><DataPicker tpl={tpl} onPick={(t) => set('target')(t)} /></div></Row>}
          </>}
          <Row label="Font"><select className="input !h-7 !py-0 !pl-2 text-xs" value={e.font ?? 'Inter Variable'} onChange={(ev) => set('font')(ev.target.value)}>{[...new Set([e.font ?? 'Inter Variable', ...fonts])].map((f) => <option key={f} value={f}>{f}</option>)}</select></Row>
          <Pair>
            <Row narrow label="Size"><NumberField value={e.size} onChange={set('size')} min={4} suffix="px" /></Row>
            <Row narrow label="Weight"><Sel value={String(e.weight ?? 700) as '700'} onChange={(v) => set('weight')(Number(v))} options={[['300', 'Light'], ['400', 'Regular'], ['500', 'Medium'], ['600', 'Semibold'], ['700', 'Bold'], ['800', 'Extra bold'], ['900', 'Black']] as const} /></Row>
          </Pair>
          <Row label="Colour"><ColorField value={e.color} onChange={set('color')} /></Row>
          <Row label="Align">
            <div className="flex gap-1">
              {(['left', 'center', 'right'] as const).map((a) => <button key={a} onClick={() => set('align')(a)} className={cx('h-7 flex-1 rounded border text-xs', (e.align ?? 'left') === a ? 'border-accent-500 bg-accent-500/20 text-accent-200' : 'border-ink-700 text-ink-400')}>{a === 'left' ? '⇤' : a === 'center' ? '↔' : '⇥'}</button>)}
              {(['top', 'middle', 'bottom'] as const).map((a) => <button key={a} onClick={() => set('valign')(a)} className={cx('h-7 flex-1 rounded border text-xs', (e.valign ?? 'middle') === a ? 'border-accent-500 bg-accent-500/20 text-accent-200' : 'border-ink-700 text-ink-400')}>{a === 'top' ? '⤒' : a === 'middle' ? '↕' : '⤓'}</button>)}
            </div>
          </Row>
          <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-xs text-ink-300">
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!e.upper} onChange={(ev) => set('upper')(ev.target.checked)} /> CAPITALS</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!e.italic} onChange={(ev) => set('italic')(ev.target.checked)} /> Italic</label>
            {e.type === 'text' && <label className="flex items-center gap-1.5" title="A long name gets a smaller font instead of going out of the box"><input type="checkbox" checked={e.fit === 'shrink'} onChange={(ev) => set('fit')(ev.target.checked ? 'shrink' : 'none')} /> Shrink to fit</label>}
          </div>
          {e.type === 'ticker' && <>
            <Row label="Moves"><Sel value={e.tickerMode ?? 'crawl'} onChange={set('tickerMode')} options={[['crawl', 'Crawl (right to left)'], ['flip', 'One at a time']] as const} /></Row>
            {e.tickerMode === 'flip' ? <Row label="Each"><NumberField value={e.flipSeconds ?? 5} onChange={set('flipSeconds')} min={1.5} step={0.5} suffix="s" /></Row>
              : <>
                <Row label="Speed"><NumberField value={e.speed ?? 120} onChange={set('speed')} min={10} step={10} suffix="px/s" /></Row>
                <Row label="Between"><input className="input !h-7 !py-0 text-xs" value={e.separator ?? ''} onChange={(ev) => set('separator')(ev.target.value)} /></Row>
              </>}
          </>}
        </Section>
      )}

      {e.type === 'list' && (
        <Section title="Table">
          <ListRows tpl={tpl} e={e} onChange={change} />
          {!listSheet && <Row label="Rows from"><Sel value={(e.source ?? 'rows') as string} onChange={set('source')} options={[...new Set([e.source ?? 'rows', ...tpl.sources.filter((s) => s.many).map((s) => s.key), ...tpl.fields.filter((f) => f.type === 'list' || f.type === 'longtext').map((f) => f.key)])].map((k) => [k, k] as const)} /></Row>}
          <Pair>
            <Row narrow label="Rows"><NumberField value={e.max ?? 8} onChange={set('max')} min={1} max={100} /></Row>
            <Row narrow label="Height"><NumberField value={e.rowSize ?? 50} onChange={set('rowSize')} min={1} suffix="px" /></Row>
            <Row narrow label="Gap"><NumberField value={e.gap ?? 0} onChange={set('gap')} min={0} suffix="px" /></Row>
            <Row narrow label="Go"><Sel value={e.vertical === false ? 'h' : 'v'} onChange={(v) => set('vertical')(v === 'v')} options={[['v', 'Down'], ['h', 'Across']] as const} /></Row>
          </Pair>
          <p className="text-xs text-ink-500">What is inside the table is drawn once for each row. Pick it in the layers to change it.</p>
        </Section>
      )}

      <Section title="Position & size">
        <Pair>
          <Row narrow label="X"><NumberField value={e.x} onChange={set('x')} /></Row>
          <Row narrow label="Y"><NumberField value={e.y} onChange={set('y')} /></Row>
          <Row narrow label="Width"><NumberField value={e.w} onChange={set('w')} min={1} /></Row>
          <Row narrow label="Height"><NumberField value={e.h} onChange={set('h')} min={1} /></Row>
        </Pair>
      </Section>

      <Section title="Look" open={e.type === 'rect' || e.type === 'group'}>
        <Row label="Fill"><Sel value={e.fill?.kind ?? 'none'} onChange={(v) => onChange({ fill: { ...e.fill, kind: v } }, `${e.id}.fill`)} options={[['none', 'None'], ['solid', 'Colour'], ['linear', 'Gradient'], ['radial', 'Round gradient']] as const} /></Row>
        {e.fill?.kind !== 'none' && <Row label="Colour"><ColorField value={e.fill?.color} onChange={(v) => onChange({ fill: { ...e.fill, color: v } }, `${e.id}.fill`)} /></Row>}
        {(e.fill?.kind === 'linear' || e.fill?.kind === 'radial') && <>
          <Row label="To"><ColorField value={e.fill?.color2} onChange={(v) => onChange({ fill: { ...e.fill, color2: v } }, `${e.id}.fill`)} /></Row>
          {e.fill.kind === 'linear' && <Row label="Angle"><NumberField value={e.fill.angle} onChange={(v) => onChange({ fill: { ...e.fill, angle: v } }, `${e.id}.fill`)} suffix="°" /></Row>}
        </>}
        <Pair>
          <Row narrow label="Round"><NumberField value={e.radius ?? 0} onChange={set('radius')} min={0} suffix="px" /></Row>
          <Row narrow label="Border"><NumberField value={e.border?.width ?? 0} onChange={(v) => onChange({ border: { ...e.border, width: v } }, `${e.id}.border`)} min={0} suffix="px" /></Row>
        </Pair>
        {(e.border?.width ?? 0) > 0 && <Row label="Border col."><ColorField value={e.border.color} onChange={(v) => onChange({ border: { ...e.border, color: v } }, `${e.id}.border`)} /></Row>}
        <label className="flex items-center gap-1.5 text-xs text-ink-300"><input type="checkbox" checked={!!e.shadow?.on} onChange={(ev) => onChange({ shadow: { ...e.shadow, on: ev.target.checked } })} /> Shadow</label>
        {e.shadow?.on && <div className="grid grid-cols-3 gap-1.5">
          <NumberField value={e.shadow.x} onChange={(v) => onChange({ shadow: { ...e.shadow, x: v } }, `${e.id}.sh`)} title="Across" suffix="x" />
          <NumberField value={e.shadow.y} onChange={(v) => onChange({ shadow: { ...e.shadow, y: v } }, `${e.id}.sh`)} title="Down" suffix="y" />
          <NumberField value={e.shadow.blur} onChange={(v) => onChange({ shadow: { ...e.shadow, blur: v } }, `${e.id}.sh`)} title="Blur" min={0} suffix="blur" />
          <div className="col-span-3"><ColorField value={e.shadow.color} onChange={(v) => onChange({ shadow: { ...e.shadow, color: v } }, `${e.id}.sh`)} /></div>
        </div>}
      </Section>

      <Section title="Animation">
        <p className="text-xs font-semibold text-ink-300">In</p>
        <AnimEditor a={e.in ?? NO_ANIM} list={e.type === 'list'} onChange={(p) => onChange({ in: { ...(e.in ?? NO_ANIM), ...p } }, `${e.id}.in`)} />
        <p className="pt-1 text-xs font-semibold text-ink-300">Out</p>
        <AnimEditor a={e.out ?? NO_ANIM} list={e.type === 'list'} onChange={(p) => onChange({ out: { ...(e.out ?? NO_ANIM), ...p } }, `${e.id}.out`)} />
      </Section>
      <Section title="Advanced" open={false}>
        <Pair>
          <Row narrow label="Rotate"><NumberField value={e.rotation} onChange={set('rotation')} suffix="°" /></Row>
          <Row narrow label="Slant"><NumberField value={e.skew ?? 0} onChange={set('skew')} suffix="°" min={-45} max={45} /></Row>
          {isText && <>
            <Row narrow label="Spacing"><NumberField value={e.spacing ?? 0} onChange={set('spacing')} step={0.5} suffix="px" /></Row>
            <Row narrow label="Line"><NumberField value={e.lineHeight ?? 1.1} onChange={set('lineHeight')} step={0.05} min={0.5} max={3} /></Row>
          </>}
        </Pair>
        {isText && <Row label="Inner gap"><NumberField value={e.padX ?? 0} onChange={set('padX')} min={0} suffix="px" /></Row>}
        <Row label="Opacity"><input type="range" min={0} max={1} step={0.01} value={e.opacity ?? 1} onChange={(ev) => set('opacity')(Number(ev.target.value))} className="w-full accent-accent-500" /></Row>
        <Row label="Blend"><Sel value={(e.blend ?? 'normal') as string} onChange={(v) => set('blend')(v === 'normal' ? undefined : v)} options={[['normal', 'Normal'], ['multiply', 'Multiply'], ['screen', 'Screen'], ['overlay', 'Overlay'], ['soft-light', 'Soft light']] as const} /></Row>
        <label className="flex items-center gap-1.5 text-xs text-ink-300" title="What moves out of the box is not seen: text sliding in from under a bar"><input type="checkbox" checked={!!e.clip} onChange={(ev) => set('clip')(ev.target.checked)} /> Hide what goes out of the box</label>
        <Row label="Loop"><Sel value={e.loop?.preset ?? 'none'} onChange={(v) => onChange({ loop: { ...e.loop, dur: e.loop?.dur || 2000, delay: e.loop?.delay ?? 0, preset: v } })} options={LOOPS} /></Row>
        {e.loop?.preset && e.loop.preset !== 'none' && <Pair>
          <Row narrow label="Every"><NumberField value={e.loop.dur} onChange={(v) => onChange({ loop: { ...e.loop, dur: v } }, `${e.id}.loop`)} min={100} step={100} suffix="ms" /></Row>
          <Row narrow label="After"><NumberField value={e.loop.delay} onChange={(v) => onChange({ loop: { ...e.loop, delay: v } }, `${e.id}.loop`)} min={0} step={100} suffix="ms" /></Row>
        </Pair>}
        {(isText || e.type === 'image' || e.type === 'video') && <Row label="On change"><Sel value={e.change?.preset ?? 'crossfade'} onChange={(v) => onChange({ change: { ...e.change, dur: e.change?.dur ?? 350, preset: v } })} options={CHANGES} /></Row>}
        {(isText || e.type === 'image') && e.change?.preset !== 'none' && <Row label="Change"><NumberField value={e.change?.dur ?? 350} onChange={(v) => onChange({ change: { ...e.change, dur: v } }, `${e.id}.ch`)} min={0} step={50} suffix="ms" /></Row>}
        <div className="flex items-center justify-between pt-1"><span className="text-xs text-ink-400">Shown only when</span><DataPicker tpl={tpl} inList={listParent} onPick={(t) => set('showIf')(t)} /></div>
        <input className="input !h-7 !py-0 font-mono text-xs" value={e.showIf ?? ''} placeholder="{{photo}}  ·  !{{photo}}  ·  {{mode}} == big" onChange={(ev) => set('showIf')(ev.target.value)} spellCheck={false} />
      </Section>
    </div>
  );
}

const FIELD_TYPES: [FieldType, string][] = [['text', 'Text'], ['longtext', 'Long text'], ['number', 'Number'], ['team', 'Team'], ['group', 'Group'], ['select', 'Choice'], ['toggle', 'On / off'], ['image', 'Picture'], ['color', 'Colour'], ['list', 'List (one per line)']];

export function GraphicInspector({ tpl, onChange, values, setValues }: { tpl: GfxTemplate; onChange: (p: Partial<GfxTemplate>, key?: string) => void; values: Record<string, string>; setValues: (v: Record<string, string>) => void }) {
  const gfx = useGfx(), cat = useGfxData();
  const [adv, setAdv] = useState(false);
  const layers = gfx.data?.config.layers ?? [];
  const used = placeholdersIn(tpl).filter((k) => !['row', 'i', 'n', 'lang', 'output'].includes(k) && !tpl.fields.some((f) => f.key === k) && !tpl.sources.some((s) => s.key === k));
  const setField = (i: number, p: Partial<GfxField>) => onChange({ fields: tpl.fields.map((f, j) => (j === i ? { ...f, ...p } : f)) }, `field${i}`);
  const setSource = (i: number, p: Partial<GfxSource>) => onChange({ sources: tpl.sources.map((s, j) => (j === i ? { ...s, ...p } : s)) }, `src${i}`);
  return (
    <div className="text-sm">
      <Section title="Graphic">
        <Row label="Name"><input className="input !h-8 !py-0" value={tpl.name} onChange={(e) => onChange({ name: e.target.value }, 'name')} /></Row>
        <Row label="Layer"><select className="input !h-8 !py-0" value={tpl.layer} onChange={(e) => onChange({ layer: Number(e.target.value) })}>{[...new Set([tpl.layer, ...layers.map((l) => l.id)])].sort((a, b) => a - b).map((l) => <option key={l} value={l}>{l} · {layers.find((x) => x.id === l)?.name ?? 'layer'}</option>)}</select></Row>
        <Row label="On air"><div className="flex items-center gap-2"><NumberField value={tpl.duration} onChange={(v) => onChange({ duration: v })} min={0} step={1} suffix="s" className="w-24" /><span className="text-xs text-ink-500">{tpl.duration ? 'then goes out by itself' : '0 = until taken out'}</span></div></Row>
      </Section>

      <Section title="On Live the operator fills in">
        {tpl.fields.length ? <ValuesForm fields={tpl.fields} values={values} onChange={setValues} compact /> : <p className="text-xs text-ink-500">Nothing yet. A text you add shows up here, as a field of a title does in vMix.</p>}
        {tpl.fields.some((f) => values[f.key] !== f.default) && <button className="text-xs text-accent-300 hover:underline" onClick={() => onChange({ fields: tpl.fields.map((f) => ({ ...f, default: values[f.key] ?? f.default })) })}>Start with these every time</button>}
      </Section>
      {used.length > 0 && !adv && <p className="border-b border-ink-800 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">Used in a text but not there: {used.join(', ')}. See Advanced.</p>}

      <button className="flex h-10 w-full items-center px-3 text-left text-xs font-semibold text-ink-400 hover:text-ink-100" aria-expanded={adv} onClick={() => setAdv(!adv)}>{adv ? '▾' : '▸'}&nbsp; Advanced</button>
      {adv && <>
      <Section title="More about the graphic">
        <Row label="Category"><input className="input !h-8 !py-0" list="gfx-cats" value={tpl.category} onChange={(e) => onChange({ category: e.target.value }, 'cat')} /></Row>
        <datalist id="gfx-cats">{[...new Set((gfx.data?.templates ?? []).map((t) => t.category).filter(Boolean))].map((c) => <option key={c} value={c} />)}</datalist>
        <Row label="Replacing"><Sel value={tpl.replace} onChange={(v) => onChange({ replace: v })} options={[['sequential', 'Old one out, then this in'], ['overlap', 'Both at once']] as const} /></Row>
        <Pair>
          <Row narrow label="Width"><NumberField value={tpl.width} onChange={(v) => onChange({ width: v })} min={16} /></Row>
          <Row narrow label="Height"><NumberField value={tpl.height} onChange={(v) => onChange({ height: v })} min={16} /></Row>
        </Pair>
        <Row label="Notes"><textarea className="input min-h-[48px] text-xs" value={tpl.notes ?? ''} onChange={(e) => onChange({ notes: e.target.value }, 'notes')} placeholder="For the operator: what it is for" /></Row>
      </Section>
      <Section title="Values, one by one" right={<button className="text-xs font-semibold text-accent-300 hover:text-accent-200" onClick={() => onChange({ fields: [...tpl.fields, { key: `value${tpl.fields.length + 1}`, label: 'New value', type: 'text', default: '' }] })}>+ Add</button>}>
        {used.length > 0 && <div className="rounded-md border border-amber-700/50 bg-amber-500/10 p-2 text-xs text-amber-200">Used in the texts but not defined: {used.map((u) => <button key={u} className="ml-1 rounded bg-amber-500/20 px-1 font-mono hover:bg-amber-500/30" onClick={() => onChange({ fields: [...tpl.fields, { key: u, label: u[0].toUpperCase() + u.slice(1), type: 'text', default: '' }] })}>+ {u}</button>)}</div>}
        {tpl.fields.map((f, i) => (
          <div key={i} className="space-y-1.5 rounded-md border border-ink-800 bg-ink-850 p-2">
            <div className="flex gap-1.5">
              <input className="input !h-7 !py-0 text-xs" value={f.label} onChange={(e) => setField(i, { label: e.target.value })} placeholder="Label" />
              <input className="input !h-7 w-28 !py-0 font-mono text-xs" value={f.key} onChange={(e) => setField(i, { key: e.target.value.replace(/[^\w-]/g, '') })} title="Name in {{…}}" />
              <button className="px-1 text-ink-500 hover:text-red-300" title="Remove" onClick={() => onChange({ fields: tpl.fields.filter((_, j) => j !== i) })}>✕</button>
            </div>
            <div className="flex gap-1.5">
              <Sel value={f.type} onChange={(v) => setField(i, { type: v })} options={FIELD_TYPES} />
              <input className="input !h-7 !py-0 text-xs" value={f.default} onChange={(e) => setField(i, { default: e.target.value })} placeholder="Default" />
            </div>
            {f.type === 'select' && <input className="input !h-7 !py-0 text-xs" value={(f.options ?? []).join(', ')} onChange={(e) => setField(i, { options: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })} placeholder="Choices, comma between" />}
          </div>
        ))}
        {!tpl.fields.length && <p className="text-xs text-ink-500">A value is something the operator types or picks for each use: a name, a team, a group. Use it in a text as {'{{key}}'}.</p>}
      </Section>

      <Section title="Data from the dashboard" right={<button className="text-xs font-semibold text-accent-300 hover:text-accent-200" onClick={() => onChange({ sources: [...tpl.sources, { key: `data${tpl.sources.length + 1}`, kind: 'sheet', sheet: 'Teams', column: 'Code', value: '' }] })}>+ Add</button>}>
        {tpl.sources.map((s, i) => {
          const sheet = cat.data?.sheets.find((x) => x.name === s.sheet);
          return (
            <div key={i} className="space-y-1.5 rounded-md border border-ink-800 bg-ink-850 p-2">
              <div className="flex gap-1.5">
                <input className="input !h-7 w-28 !py-0 font-mono text-xs" value={s.key} onChange={(e) => setSource(i, { key: e.target.value.replace(/[^\w-]/g, '') })} title="Name in {{…}}" />
                <Sel value={s.kind} onChange={(v) => setSource(i, { kind: v })} options={[['sheet', 'Dashboard sheet'], ['url', 'JSON from a web address'], ...(s.kind === 'title' ? [['title', 'The data of a vMix title'] as const] : [])]} />
                <button className="px-1 text-ink-500 hover:text-red-300" title="Remove" onClick={() => onChange({ sources: tpl.sources.filter((_, j) => j !== i) })}>✕</button>
              </div>
              {s.kind === 'sheet' ? <>
                <Row label="Sheet"><select className="input !h-7 !py-0 text-xs" value={s.sheet} onChange={(e) => setSource(i, { sheet: e.target.value })}>{[...new Set([s.sheet ?? '', ...(cat.data?.sheets.map((x) => x.name) ?? [])])].map((n) => <option key={n} value={n}>{n || '—'}</option>)}</select></Row>
                <Row label="Where"><div className="flex gap-1">
                  <select className="input !h-7 !py-0 text-xs" value={s.column ?? ''} onChange={(e) => setSource(i, { column: e.target.value })}><option value="">(every row)</option>{(sheet?.columns ?? []).map((c) => <option key={c} value={c}>{c}</option>)}</select>
                  {s.column && <input className="input !h-7 !py-0 font-mono text-xs" value={s.value ?? ''} placeholder="= {{team}}" onChange={(e) => setSource(i, { value: e.target.value })} />}
                </div></Row>
                <label className="flex items-center gap-1.5 text-xs text-ink-300"><input type="checkbox" checked={!!s.many} onChange={(e) => setSource(i, { many: e.target.checked })} /> Every matching row (for a list)</label>
                {s.many && <Pair>
                  <Row narrow label="Sort by"><select className="input !h-7 !py-0 text-xs" value={s.sortBy ?? ''} onChange={(e) => setSource(i, { sortBy: e.target.value })}><option value="">as it is</option>{(sheet?.columns ?? []).flatMap((c) => [<option key={c} value={c}>{c} ↑</option>, <option key={`-${c}`} value={`-${c}`}>{c} ↓</option>])}</select></Row>
                  <Row narrow label="At most"><NumberField value={s.limit ?? 0} onChange={(v) => setSource(i, { limit: v })} min={0} /></Row>
                </Pair>}
              </> : s.kind === 'title' ? <p className="text-xs text-ink-500">What the dashboard sends to this title in vMix.</p> : <>
                <input className="input !h-7 !py-0 font-mono text-xs" value={s.url ?? ''} placeholder="https://…/data.json" onChange={(e) => setSource(i, { url: e.target.value })} />
                <Row label="Path"><input className="input !h-7 !py-0 font-mono text-xs" value={s.path ?? ''} placeholder="results.rows" onChange={(e) => setSource(i, { path: e.target.value })} /></Row>
                <label className="flex items-center gap-1.5 text-xs text-ink-300"><input type="checkbox" checked={!!s.many} onChange={(e) => setSource(i, { many: e.target.checked })} /> A list</label>
              </>}
            </div>
          );
        })}
        {!tpl.sources.length && <p className="text-xs text-ink-500">Take a team's flag and name, or the rows of a group's results, straight from the dashboard. The sheets named Tracking are the race shown in Tracking GFX, live. On air, a change in the data moves the graphic by itself.</p>}
      </Section>

      </>}
    </div>
  );
}
