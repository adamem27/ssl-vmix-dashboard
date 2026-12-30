// Small parts shared by the Prepare and Live pages of the HTML graphics.
import { ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api';
import { cx } from '../../components/ui';
import { Graphic } from '../../gfx/render';
import type { GfxData, GfxField, GfxTemplate } from '../../gfx/types';
import { useGfx, useGfxData } from './data';

/** The fonts uploaded in Files, for the editor and the previews (the output page loads them itself). */
const loaded = new Set<string>();
export function useGfxFonts() {
  const g = useGfx();
  useEffect(() => {
    for (const f of g.data?.fonts ?? []) {
      if (loaded.has(f.url)) continue;
      loaded.add(f.url);
      try { const ff = new FontFace(f.family, `url(${f.url})`, f.weight ? { weight: f.weight } : {}); document.fonts.add(ff); void ff.load(); } catch { /* skipped */ }
    }
  }, [g.data?.fonts]);
  return g.data?.fonts ?? [];
}

/** The data a graphic is drawn with: its values, and the rows its sources find. */
export function useResolved(tpl: Pick<GfxTemplate, 'sources'> | null | undefined, values: Record<string, string>) {
  const key = JSON.stringify([tpl?.sources ?? [], values]);
  const [k, setK] = useState(key);
  useEffect(() => { const t = setTimeout(() => setK(key), 250); return () => clearTimeout(t); }, [key]);
  const q = useQuery({ queryKey: ['gfx-resolve', k], queryFn: () => { const [sources, vals] = JSON.parse(k); return api.post<GfxData>('/api/gfx/resolve', { sources, values: vals }); }, staleTime: 3000, refetchInterval: tpl?.sources.some((s) => s.sheet?.startsWith('Tracking ')) ? 2000 : false, placeholderData: (p) => p, enabled: !!tpl });
  return q.data ?? values;
}

/** A graphic drawn small: its last frame, or stopped somewhere in its In or Out. */
export function GraphicView({ tpl, data, className, seek, checker = true, bg, onGraphic }: {
  tpl: GfxTemplate; data: GfxData; className?: string; seek?: { phase: 'in' | 'out'; ms: number } | null; checker?: boolean; bg?: string;
  onGraphic?: (g: Graphic | null) => void;
}) {
  const box = useRef<HTMLDivElement>(null), host = useRef<HTMLDivElement>(null);
  const [k, setK] = useState(0);
  const W = tpl.width || 1920, H = tpl.height || 1080;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setK(el.clientWidth / W));
    ro.observe(el);
    setK(el.clientWidth / W);
    return () => ro.disconnect();
  }, [W]);
  const tplKey = useMemo(() => JSON.stringify(tpl), [tpl]);
  const dataKey = useMemo(() => JSON.stringify(data), [data]);
  const gRef = useRef<Graphic | null>(null);
  useEffect(() => {
    if (!host.current) return;
    const g = new Graphic(tpl, data, { editor: false });
    host.current.replaceChildren(g.root);
    gRef.current = g;
    if (seek) g.seek(seek.phase, seek.ms); else g.showEnd();
    onGraphic?.(g);
    return () => { g.destroy(); if (gRef.current === g) gRef.current = null; onGraphic?.(null); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tplKey]);
  useEffect(() => { gRef.current?.update(data); }, [dataKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (seek && gRef.current) gRef.current.seek(seek.phase, seek.ms); }, [seek?.phase, seek?.ms]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={box} className={cx('relative w-full overflow-hidden', checker && 'checker', className)} style={{ aspectRatio: `${W} / ${H}`, background: bg }}>
      <div ref={host} style={{ position: 'absolute', left: 0, top: 0, width: W, height: H, transform: `scale(${k})`, transformOrigin: '0 0' }} />
    </div>
  );
}

/** The real output page drawn small, so what is seen here is what vMix gets. */
function OutputFrame({ channel, name }: { channel: string; name?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [k, setK] = useState(0.2);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setK(el.clientWidth / 1920));
    ro.observe(el); setK(el.clientWidth / 1920);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={box} className="checker relative w-full overflow-hidden" style={{ aspectRatio: '16 / 9' }}>
      <iframe title={`${name ?? channel} output`} src={`/gfx/output?ch=${channel}&monitor=1`} style={{ position: 'absolute', left: 0, top: 0, width: 1920, height: 1080, border: 0, transform: `scale(${k})`, transformOrigin: '0 0', background: 'transparent' }} allowTransparency />
      {name && <span className="absolute left-1 top-1 rounded bg-ink-950/80 px-1.5 text-[10px] font-bold text-ink-100">{name}</span>}
    </div>
  );
}
/** One output, or with `channels` all of them side by side in the same space. */
export function Monitor({ channel, channels, label, tally, className, right }: { channel: string; channels?: { id: string; name: string }[]; label: ReactNode; tally?: boolean; className?: string; right?: ReactNode }) {
  const cols = Math.ceil(Math.sqrt(channels?.length ?? 1));
  return (
    <div className={cx('overflow-hidden rounded-lg border-2 bg-ink-950', tally ? 'border-red-500' : 'border-ink-800', className)}>
      <div className={cx('flex h-8 items-center gap-2 px-2.5 text-xs font-semibold uppercase tracking-wide', tally ? 'tally' : 'bg-ink-900 text-ink-400')}>
        <span className="min-w-0 flex-1 truncate">{label}</span>{right}
      </div>
      {channels
        ? <div className="grid content-center gap-0.5" style={{ aspectRatio: '16 / 9', gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>{channels.map((c) => <OutputFrame key={c.id} channel={c.id} name={c.name} />)}</div>
        : <OutputFrame key={channel} channel={channel} />}
    </div>
  );
}

export function NumberField({ value, onChange, step = 1, min, max, className, suffix, title }: { value: number | undefined; onChange: (v: number) => void; step?: number; min?: number; max?: number; className?: string; suffix?: string; title?: string }) {
  const [text, setText] = useState(String(value ?? ''));
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setText(value == null || Number.isNaN(value) ? '' : String(Math.round(value * 1000) / 1000)); }, [value]);
  const commit = (s: string) => { const v = Number(s.replace(',', '.')); if (s.trim() !== '' && Number.isFinite(v)) onChange(Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v))); };
  return (
    <label className={cx('relative flex items-center', className)} title={title}>
      <input className={cx('input !h-7 !py-0 !pl-2 text-right tabular-nums', suffix ? (suffix.length > 2 ? '!pr-9' : '!pr-6') : '!pr-2')} inputMode="decimal" value={text}
        onFocus={() => { focused.current = true; }}
        onBlur={() => { focused.current = false; commit(text); setText(String(value ?? '')); }}
        onChange={(e) => { setText(e.target.value); commit(e.target.value); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const d = (e.shiftKey ? 10 : 1) * step * (e.key === 'ArrowUp' ? 1 : -1); const v = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, (value ?? 0) + d)); onChange(v); setText(String(Math.round(v * 1000) / 1000)); }
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }} />
      {suffix && <span className="pointer-events-none absolute right-1.5 text-[10px] text-ink-500">{suffix}</span>}
    </label>
  );
}

const toHex = (c: string) => {
  if (/^#[0-9a-f]{6}$/i.test(c)) return c;
  if (/^#[0-9a-f]{3}$/i.test(c)) return '#' + c.slice(1).split('').map((x) => x + x).join('');
  const m = /rgba?\((\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(c);
  return m ? '#' + [m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('') : '#000000';
};
const alphaOf = (c: string) => { const m = /rgba\([^)]*,\s*([\d.]+)\s*\)/.exec(c); return m ? Number(m[1]) : 1; };
const withAlpha = (hex: string, a: number) => { if (a >= 1) return hex; const n = parseInt(hex.slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.round(a * 100) / 100})`; };
/** A colour: the picker, its opacity and the text (which also takes {{team.Colour}}). */
export function ColorField({ value, onChange }: { value: string | undefined; onChange: (v: string) => void }) {
  const v = value ?? '';
  const data = v.includes('{{');
  return (
    <div className="flex items-center gap-1.5">
      <input type="color" disabled={data} className="h-7 w-8 shrink-0 cursor-pointer rounded border border-ink-700 bg-transparent p-0.5" value={toHex(v)} onChange={(e) => onChange(withAlpha(e.target.value, alphaOf(v)))} />
      <input className="input !h-7 !px-2 !py-0 font-mono text-xs" value={v} onChange={(e) => onChange(e.target.value)} spellCheck={false} />
      {!data && <input type="range" min={0} max={1} step={0.05} value={alphaOf(v)} onChange={(e) => onChange(withAlpha(toHex(v), Number(e.target.value)))} className="w-14 shrink-0 accent-accent-500" title="Opacity" />}
    </div>
  );
}

/** A value of a graphic as the operator types it: a team from the list, a group, a picture from the files… */
export function FieldInput({ field, value, onChange, compact }: { field: GfxField; value: string; onChange: (v: string) => void; compact?: boolean }) {
  const data = useGfxData(), gfx = useGfx();
  const cls = cx('input', compact && '!h-8 !py-1');
  switch (field.type) {
    case 'longtext': case 'list': return <textarea className={cx('input font-[inherit]', compact ? 'min-h-[64px]' : 'min-h-[88px]')} value={value} onChange={(e) => onChange(e.target.value)} placeholder={field.type === 'list' ? 'One per line' : ''} />;
    case 'number': return <input className={cls} inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} />;
    case 'color': return <ColorField value={value} onChange={onChange} />;
    case 'toggle': return (
      <button type="button" role="switch" aria-checked={value === '1'} onClick={() => onChange(value === '1' ? '' : '1')} className={cx('relative h-6 w-11 rounded-full transition-colors', value === '1' ? 'bg-accent-500' : 'bg-ink-700')}>
        <span className={cx('absolute top-1 h-4 w-4 rounded-full bg-white shadow transition-all', value === '1' ? 'left-6' : 'left-1')} />
      </button>
    );
    case 'select': return <select className={cls} value={value} onChange={(e) => onChange(e.target.value)}>{!field.options?.includes(value) && <option value={value}>{value || '—'}</option>}{(field.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}</select>;
    case 'team': {
      const teams = data.data?.teams ?? [];
      return <select className={cls} value={value} onChange={(e) => onChange(e.target.value)}><option value="">— no team —</option>{value && !teams.some((t) => t.code === value) && <option value={value}>{value}</option>}{teams.map((t) => <option key={t.code} value={t.code}>{t.code} · {t.name}</option>)}</select>;
    }
    case 'group': {
      const gs = data.data?.groups ?? [];
      return <select className={cls} value={value} onChange={(e) => onChange(e.target.value)}>{!gs.includes(value) && <option value={value}>{value || '—'}</option>}{gs.map((g) => <option key={g} value={g}>{g}</option>)}</select>;
    }
    case 'image': {
      const imgs = (gfx.data?.files ?? []).filter((f) => f.kind === 'image' || f.kind === 'video');
      return (
        <div className="flex gap-1.5">
          <select className={cx(cls, 'min-w-0 flex-1')} value={imgs.some((f) => f.name === value) ? value : ''} onChange={(e) => onChange(e.target.value)}>
            <option value="">{value && !imgs.some((f) => f.name === value) ? 'Web address below' : '— no picture —'}</option>
            {imgs.map((f) => <option key={f.name} value={f.name}>{f.name}</option>)}
          </select>
          <input className={cx(cls, 'min-w-0 flex-1')} placeholder="or https://…" value={imgs.some((f) => f.name === value) ? '' : value} onChange={(e) => onChange(e.target.value)} />
        </div>
      );
    }
    default: return <input className={cls} value={value} onChange={(e) => onChange(e.target.value)} />;
  }
}

/** Every value of a graphic, one under another. */
export function ValuesForm({ fields, values, onChange, compact }: { fields: GfxField[]; values: Record<string, string>; onChange: (v: Record<string, string>) => void; compact?: boolean }) {
  if (!fields.length) return <p className="text-xs text-ink-500">This graphic has no values to fill in.</p>;
  return (
    <div className="space-y-2.5">
      {fields.map((f) => (
        <label key={f.key} className="block">
          <span className="label">{f.label || f.key}{f.hint && <span className="ml-1 font-normal text-ink-500">· {f.hint}</span>}</span>
          <FieldInput field={f} compact={compact} value={values[f.key] ?? f.default ?? ''} onChange={(v) => onChange({ ...values, [f.key]: v })} />
        </label>
      ))}
    </div>
  );
}

export const fmtMs = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
