// HTML graphics → Live: the operator's page. Preview and program as vMix gets them, the playlist with the cued item,
// big keys for TAKE and OUT, the layers on air with their times, and the values of what is on air to change.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../components/kit';
import { Button, cx, ErrorBox, Loading, useToast } from '../../components/ui';
import type { ChannelDef, LangValues, OnAir, Playlist, PlaylistItem } from '../../gfx/types';
import { GfxStatus, outputUrl, useGfx, useGfxActions, useLive } from './data';
import { LangForm, OutputsPick } from './languages';
import { fmtMs, Monitor, useGfxFonts } from './parts';

export function GfxLivePage() {
  useGfxFonts();
  const gfx = useGfx(), live = useLive();
  if (gfx.isLoading || live.isLoading) return <Loading />;
  if (gfx.error || live.error || !gfx.data || !live.data) return <ErrorBox error={gfx.error ?? live.error} onRetry={() => { void gfx.refetch(); void live.refetch(); }} />;
  return <Live st={live.data} />;
}

function useNow(server: number) {
  const offset = useMemo(() => server - Date.now(), [server]);
  const [t, setT] = useState(Date.now() + offset);
  useEffect(() => { const i = setInterval(() => setT(Date.now() + offset), 250); return () => clearInterval(i); }, [offset]);
  return t;
}

function Live({ st }: { st: GfxStatus }) {
  const gfx = useGfx(), acts = useGfxActions(), toast = useToast();
  const { playlists, templates, config } = gfx.data!;
  const [pid, setPid] = useState(() => st.cue?.playlistId ?? localStorage.getItem('gfx-live-pl') ?? playlists[0]?.id ?? '');
  const pl: Playlist | undefined = playlists.find((p) => p.id === pid) ?? playlists[0];
  useEffect(() => { if (st.cue?.playlistId && st.cue.playlistId !== pid) setPid(st.cue.playlistId); }, [st.cue?.playlistId]); // eslint-disable-line react-hooks/exhaustive-deps
  const now = useNow(st.now);
  const onAir = st.program.filter((l) => l.state === 'in');
  const cuedItem = pl?.items.find((i) => i.id === st.cue?.itemId && st.cue?.playlistId === pl.id) ?? null;
  const tplOf = (id: string) => templates.find((t) => t.id === id);
  const layerOf = (it: PlaylistItem) => it.layer ?? tplOf(it.templateId)?.layer ?? 6;
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const chs = config.channels, many = chs.length > 1;
  // which language the two monitors show; every one of them side by side is the start
  const [seen, setSeen] = useState(() => localStorage.getItem('gfx-live-out') ?? '*');
  const show = !many ? 'program' : seen === '*' || chs.some((c) => c.id === seen) ? seen : '*';
  const pick = (id: string) => { setSeen(id); localStorage.setItem('gfx-live-out', id); };
  const label = (c: ChannelDef) => (st.muted.includes(c.id) ? `${c.name} · HIDDEN` : c.name);
  const kept = (l: OnAir) => !!config.layers.find((c) => c.id === l.layer)?.keep;
  const onlyKept = onAir.length > 0 && onAir.every(kept);
  const run = async (f: () => Promise<unknown>) => { if (busy) return; setBusy(true); try { await f(); } catch (e) { toast.error(e); } finally { setBusy(false); } };
  const take = () => run(() => acts.take());
  const cue = (it: PlaylistItem) => run(() => acts.cue({ playlistId: pl!.id, itemId: it.id }));
  const clearAll = () => { if (!armed) { setArmed(true); setTimeout(() => setArmed(false), 2500); return; } setArmed(false); void run(() => acts.clear(onlyKept)); };
  const outCued = () => { const l = cuedItem ? layerOf(cuedItem) : onAir[onAir.length - 1]?.layer; if (l != null) void run(() => acts.out(l)); };

  const names = (ids: string[]) => ids.map((o) => chs.find((c) => c.id === o)?.name ?? o).join(' + ');
  const toText = st.to ? names(st.to) : '';

  // the keys of the operator
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keyRef.current = (e: KeyboardEvent) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName);
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    const digit = e.shiftKey && many ? /^Digit(\d)$/.exec(e.code)?.[1] : undefined;
    if (digit) { e.preventDefault(); const c = chs[Number(digit) - 1]; if (digit === '0') void run(() => acts.send(null)); else if (c) void run(() => acts.send([c.id])); return; }
    const hk = pl?.items.find((i) => i.hotkey && i.hotkey.toLowerCase() === e.key.toLowerCase());
    if (hk && !(e.key.length === 1 && e.shiftKey)) { e.preventDefault(); void run(() => acts.toggle(pl!.id, hk.id)); return; }
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); void take(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); void run(() => acts.next(1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); void run(() => acts.next(-1)); }
    else if (e.key.toLowerCase() === 'o') { e.preventDefault(); outCued(); }
    else if (e.key === 'Escape' && e.shiftKey) { e.preventDefault(); clearAll(); }
  };
  useEffect(() => { const f = (e: KeyboardEvent) => keyRef.current(e); addEventListener('keydown', f); return () => removeEventListener('keydown', f); }, []);

  if (!st.enabled) return (
    <div className="card mx-auto mt-[12vh] max-w-md p-6 text-center">
      <h1 className="text-lg font-semibold text-ink-50">The HTML graphics are off</h1>
      <p className="mt-1.5 text-sm text-ink-400">The outputs show nothing. Switch the module on in <Link className="text-accent-300 underline" to="/vmix/settings#modules">Settings → Modules</Link>.</p>
    </div>
  );

  return (
    <div className="flex h-[calc(100vh-3.5rem)] min-h-[600px] flex-col gap-3 p-3">
      {many && <LanguageBar chs={chs} st={st} run={run} />}
      {/* top: the outputs and the keys */}
      <div className="grid shrink-0 gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_260px]">
        <Monitor channel={show === 'program' ? 'preview' : `preview-${show}`} channels={show === '*' ? chs.map((c) => ({ id: `preview-${c.id}`, name: label(c) })) : undefined} label={<>Preview {cuedItem ? <span className="ml-1 normal-case text-ink-200">· {cuedItem.name}</span> : <span className="ml-1 normal-case">· nothing cued</span>}</>} />
        <Monitor channel={show} channels={show === '*' ? chs.map((c) => ({ id: c.id, name: label(c) })) : undefined} tally={onAir.length > 0} label={<>Program {onAir.length > 0 ? <span className="ml-1 normal-case">· {onAir.length} on air</span> : <span className="ml-1 normal-case">· clear</span>}</>}
          right={<>{many && <select className="h-6 rounded border border-current bg-transparent px-1 text-[11px] normal-case [&>option]:text-black" value={show} onChange={(e) => { e.target.blur(); pick(e.target.value); }} aria-label="Language on the monitors"><option value="*">All languages</option>{chs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}{show !== '*' && <button onClick={() => window.open(outputUrl(show, '&bg=checker'), '_blank')} className="normal-case opacity-80 hover:opacity-100" title="Open this output in a window">open ↗</button>}</>} />
        <div className="flex flex-col gap-2">
          <button disabled={!st.cue || busy} onClick={() => void take()} className="flex flex-1 flex-col items-center justify-center rounded-xl bg-emerald-600 px-2 py-3 text-2xl font-black tracking-wide text-white shadow-lg transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40" title="Take the cued graphic on air (Space)">
            {toText ? `TAKE ${toText}` : 'TAKE'}<span className="text-xs font-semibold opacity-80">Space · {cuedItem ? cuedItem.name : 'nothing cued'}</span>
          </button>
          <div className="grid grid-cols-2 gap-2">
            <Button onClick={() => void run(() => acts.next(-1))} title="Cue the one before (↑)">↑ Back</Button>
            <Button onClick={() => void run(() => acts.next(1))} title="Cue the next one (↓)">↓ Next</Button>
          </div>
          <Button onClick={outCued} disabled={!onAir.length} title="Take out the layer of the cued graphic (O)">OUT {cuedItem ? `layer ${layerOf(cuedItem)}` : ''}{toText && ` ${toText}`} · O</Button>
          <button onClick={clearAll} disabled={!onAir.length} className={cx('h-10 rounded-md border text-sm font-bold transition-colors disabled:opacity-40', armed ? 'tally border-red-500' : 'border-red-900/70 bg-red-950/40 text-red-300 hover:bg-red-900/50')} title="Everything out, with its animations (Shift+Esc). Press twice.">
            {armed ? 'Press again: ' : ''}{onlyKept ? 'ALL OUT (the ones that stay too)' : 'ALL OUT'}{toText && ` ${toText}`}
          </button>
        </div>
      </div>

      {/* bottom: playlist · on air · values */}
      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <div className="card flex min-h-0 flex-col">
          <div className="flex items-center gap-2 border-b border-ink-800 p-2">
            <select className="input !h-8 !w-auto !py-0 font-semibold" value={pl?.id ?? ''} onChange={(e) => { e.target.blur(); setPid(e.target.value); localStorage.setItem('gfx-live-pl', e.target.value); const p = playlists.find((x) => x.id === e.target.value); if (p?.items[0]) void run(() => acts.cue({ playlistId: p.id, itemId: p.items[0].id })); }} aria-label="Playlist">
              {playlists.map((p) => <option key={p.id} value={p.id}>{p.name}{p.mode === 'auto' ? ' (automatic)' : ''}</option>)}
            </select>
            <span className="text-xs text-ink-500">click: cue · double click: take · ↑ ↓ Space</span>
            <Link to="/gfx/prepare#playlists" className="ml-auto text-xs text-ink-400 hover:text-ink-100">Edit ↗</Link>
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto">
            {pl?.items.map((it, i) => {
              const airs = onAir.filter((l) => l.itemId === it.id), air = airs[0];
              const where = chs.filter((c) => airs.some((l) => !l.outputs || l.outputs.includes(c.id)));
              // with languages picked the key works there: OUT only when it is on air on all of them
              const isIn = st.to ? st.to.every((o) => where.some((c) => c.id === o)) : !!air;
              const cued = cuedItem?.id === it.id, withCue = !cued && st.cueAirs.some((a) => a.itemId === it.id);
              const tpl = tplOf(it.templateId);
              return (
                <li key={it.id} onClick={() => void cue(it)} onDoubleClick={() => void run(() => acts.take({ playlistId: pl.id, itemId: it.id }))}
                  className={cx('flex cursor-pointer items-center gap-2 border-b border-ink-850 px-2 py-1.5 text-sm', air ? 'bg-red-500/15' : cued ? 'bg-emerald-500/10' : 'hover:bg-ink-850')}
                  style={{ boxShadow: cued ? 'inset 3px 0 0 rgb(var(--emerald-400))' : air ? 'inset 3px 0 0 rgb(var(--red-500))' : undefined }}>
                  <span className="w-5 text-right text-xs tabular-nums text-ink-500">{i + 1}</span>
                  <span className="h-6 w-1 rounded-full" style={{ background: it.color || 'transparent' }} />
                  {it.together && i > 0 && <span className="text-ink-500" title="On air together with the item above">↳</span>}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-ink-100">{it.name}</span>
                    <span className="block truncate text-xs text-ink-500">{tpl?.name ?? 'graphic deleted'} · layer {layerOf(it)}{(it.duration ?? tpl?.duration) ? ` · ${it.duration ?? tpl?.duration} s` : ''}{it.outputs?.length ? ` · only ${it.outputs.map((o) => chs.find((c) => c.id === o)?.name ?? o).join(', ')}` : ''}</span>
                  </span>
                  {air && <span className="tally rounded px-1.5 py-0.5 text-[10px] font-bold">ON AIR{where.length < chs.length && ` ${where.map((c) => c.name).join(' ')}`}</span>}
                  {cued && !air && <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">CUED</span>}
                  {withCue && !air && <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">WITH IT</span>}
                  {it.hotkey && <kbd className="rounded border border-ink-700 bg-ink-850 px-1.5 text-[11px] text-ink-300">{it.hotkey}</kbd>}
                  <button onClick={(e) => { e.stopPropagation(); void run(() => isIn ? acts.toggle(pl.id, it.id) : acts.take({ playlistId: pl.id, itemId: it.id })); }}
                    className={cx('h-7 w-12 rounded text-xs font-bold', isIn ? 'border border-red-500/60 text-red-300 hover:bg-red-500/20' : 'border border-emerald-600/60 text-emerald-300 hover:bg-emerald-500/20')}>{isIn ? 'OUT' : 'IN'}</button>
                </li>
              );
            })}
            {!pl?.items.length && <li className="p-6 text-center text-sm text-ink-500">This playlist is empty. <Link className="text-accent-300 underline" to="/gfx/prepare#playlists">Add graphics</Link></li>}
          </ul>
        </div>

        <div className="card flex min-h-0 flex-col">
          <div className="border-b border-ink-800 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-ink-400">On air</div>
          <ul className="min-h-0 flex-1 overflow-y-auto">
            {/* the front layer first; a layer can hold one graphic per language */}
            {[...st.program].sort((a, b) => b.layer - a.layer).map((l) => {
              const def = config.layers.find((x) => x.id === l.layer);
              return <LayerRow key={l.token} name={def?.name ?? 'layer'} id={l.layer} air={l} now={now} chs={chs} muted={st.muted} layerOutputs={def?.outputs}
                onOut={() => void run(() => acts.route(l.token, []))} onRoute={(o) => void run(() => acts.route(l.token, o))}
                changed={templates.some((t) => t.id === l.template.id && t.updatedAt !== l.template.updatedAt)} />;
            })}
            <li className="px-3 py-2 text-xs leading-relaxed text-ink-500">Free layers: {[...config.layers].filter((x) => !st.program.some((l) => l.layer === x.id)).sort((a, b) => a.id - b.id).map((x) => `${x.id} ${x.name}`).join(' · ') || 'none'}</li>
          </ul>
          <details className="border-t border-ink-800 px-3 py-2 text-xs text-ink-500">
            <summary className="cursor-pointer select-none">Last actions</summary>
            <ul className="mt-1 max-h-28 space-y-0.5 overflow-y-auto font-mono">{st.log.map((l, i) => <li key={i}><span className="text-ink-600">{new Date(l.at).toLocaleTimeString()}</span> {l.text}</li>)}</ul>
          </details>
        </div>

        <ValuesPanel st={st} pl={pl} cuedItem={cuedItem} />
      </div>
    </div>
  );
}

/** Which languages the next key goes to, and which are shown at all. */
function LanguageBar({ chs, st, run }: { chs: ChannelDef[]; st: GfxStatus; run: (f: () => Promise<unknown>) => Promise<void> }) {
  const acts = useGfxActions();
  const others = (id: string) => chs.map((c) => c.id).filter((x) => x !== id);
  const pick = (id: string, add: boolean) => { const now = st.to ?? []; void run(() => acts.send(add && st.to ? (now.includes(id) ? now.filter((x) => x !== id) : [...now, id]) : now.length === 1 && now[0] === id ? null : [id])); };
  return (
    <div className="flex shrink-0 flex-wrap items-stretch gap-1.5" role="group" aria-label="Languages">
      <button aria-pressed={!st.to} onClick={() => void run(() => acts.send(null, false))} title="Every key goes to all languages (Shift+0)"
        className={cx('rounded-lg border px-3 text-sm font-bold', !st.to ? 'border-emerald-500 bg-emerald-500/20 text-emerald-300' : 'border-ink-700 text-ink-300 hover:text-ink-50')}>Send to ALL</button>
      {chs.map((c, i) => {
        const to = !!st.to?.includes(c.id), off = st.muted.includes(c.id), only = !off && chs.length > 1 && others(c.id).every((x) => st.muted.includes(x));
        return (
          <div key={c.id} className={cx('flex items-stretch overflow-hidden rounded-lg border', to ? 'border-emerald-500' : off ? 'border-amber-600' : 'border-ink-700')}>
            <button aria-pressed={to} onClick={(e) => pick(c.id, e.ctrlKey || e.metaKey || e.shiftKey)} title={`The next key only to ${c.name} (Shift+${i + 1}). With Ctrl or Shift: several languages`}
              className={cx('h-10 px-3 text-sm font-bold', to ? 'bg-emerald-500/20 text-emerald-300' : off ? 'text-ink-500 line-through' : 'text-ink-100 hover:bg-ink-800')}>{c.name}</button>
            <button aria-pressed={off} onClick={() => void run(() => acts.mute(off ? st.muted.filter((x) => x !== c.id) : [...st.muted, c.id]))} title={off ? `Show ${c.name} again, with what is on air` : `Hide every graphic on ${c.name} at once`}
              className={cx('border-l border-ink-700 px-2 text-xs font-semibold', off ? 'bg-amber-500/25 text-amber-200' : 'text-ink-400 hover:text-ink-100')}>{off ? 'HIDDEN' : 'Hide'}</button>
            <button aria-pressed={only} onClick={() => void run(() => acts.mute(only ? [] : others(c.id)))} title={only ? 'Show every language again' : `Show only ${c.name}: hide all the others`}
              className={cx('border-l border-ink-700 px-2 text-xs font-semibold', only ? 'bg-amber-500/25 text-amber-200' : 'text-ink-400 hover:text-ink-100')}>Only</button>
          </div>
        );
      })}
      {st.to && <label className="flex items-center gap-1.5 text-xs text-ink-300" title="Off: after one take or out, the keys go to all languages again"><input type="checkbox" checked={st.hold} onChange={(e) => { e.target.blur(); void run(() => acts.send(st.to, e.target.checked)); }} /> Keep this choice</label>}
      {st.muted.length > 0 && <button className="rounded-lg border border-amber-600 px-3 text-xs font-bold text-amber-200 hover:bg-amber-500/20" onClick={() => void run(() => acts.mute([]))}>Show all languages</button>}
    </div>
  );
}

function LayerRow({ id, name, air, now, chs, muted, layerOutputs, onOut, onRoute, changed }: { id: number; name: string; air: OnAir; now: number; chs: ChannelDef[]; muted: string[]; layerOutputs?: string[] | null; onOut: () => void; onRoute: (o: string[] | null) => void; changed: boolean }) {
  const on = air.state === 'in';
  const can = chs.filter((c) => (!layerOutputs?.length || layerOutputs.includes(c.id)) && !(air.ownOnly && c.lang && !Object.keys(air.lang?.[c.lang] ?? {}).length));
  const has = (c: string) => !air.outputs || air.outputs.includes(c);
  const flip = (c: string) => { const next = chs.map((x) => x.id).filter((x) => (x === c ? !has(x) : has(x))); onRoute(next.length === chs.length ? null : next.some((x) => can.some((y) => y.id === x)) ? next : []); };
  return (
    <li className={cx('border-b border-ink-850 px-3 text-sm', on ? 'bg-red-500/10 py-1.5' : 'py-1')}>
      <div className="flex items-center gap-2">
        <span className={cx('led', on ? 'bad' : 'warn')} />
        <span className="w-32 shrink-0 truncate text-xs text-ink-500" title={name}>{id} · {name}</span>
        <span className="min-w-0 flex-1 truncate"><span className={on ? 'text-ink-50' : 'text-ink-500 line-through'}>{air.name}</span>{changed && <span className="ml-1.5 text-[10px] text-amber-300" title="The graphic was saved after this take: take it again to show the new look">edited</span>}</span>
        {on && <span className="tabular-nums text-xs text-ink-300" title="On air for">{fmtMs(now - air.at)}</span>}
        {on && air.autoOutAt && <span className="tabular-nums text-xs text-amber-300" title="Goes out by itself in">−{fmtMs(air.autoOutAt - now + 999)}</span>}
        {on && <button onClick={onOut} className="h-6 rounded border border-red-500/60 px-2 text-xs font-bold text-red-300 hover:bg-red-500/20">OUT</button>}
      </div>
      {on && can.length > 1 && (
        <div className="mt-1 flex flex-wrap gap-1 pl-4">
          {can.map((c) => <button key={c.id} aria-pressed={has(c.id)} onClick={() => flip(c.id)} title={(muted.includes(c.id) ? 'This language is hidden now. ' : '') + (has(c.id) ? `Take it out on ${c.name} only` : `Bring it in on ${c.name}`)} className={cx('h-5 rounded px-1.5 text-[10px] font-bold', !has(c.id) ? 'border border-ink-700 text-ink-500 hover:text-ink-200' : muted.includes(c.id) ? 'border border-amber-600 text-amber-200 line-through' : 'tally')}>{c.name}</button>)}
        </div>
      )}
    </li>
  );
}

/** The values of the cued item (kept in the playlist) or of a graphic on air (UPDATE changes it on air). */
function ValuesPanel({ st, pl, cuedItem }: { st: GfxStatus; pl?: Playlist; cuedItem: PlaylistItem | null }) {
  const gfx = useGfx(), acts = useGfxActions(), toast = useToast();
  const onAir = st.program.filter((l) => l.state === 'in');
  const [target, setTarget] = useState<string>('cue');
  const air = target !== 'cue' ? onAir.find((l) => l.token === target) : undefined;
  useEffect(() => { if (target !== 'cue' && !air) setTarget('cue'); }, [air, target]);
  const tpl = air ? air.template : cuedItem ? gfx.data!.templates.find((t) => t.id === cuedItem.templateId) : undefined;
  const base = air ? air.values : cuedItem?.values ?? {};
  const baseLang: LangValues = (air ? air.lang : cuedItem?.lang) ?? {};
  const [vals, setVals] = useState(base);
  const [lang, setLangs] = useState(baseLang);
  const [tab, setTab] = useState('');
  const baseKey = JSON.stringify([target, air?.token, air?.rev, cuedItem?.id, base, baseLang]);
  useEffect(() => { setVals(base); setLangs(baseLang); }, [baseKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify([vals, lang]) !== JSON.stringify([base, baseLang]);
  const [busy, setBusy] = useState(false);
  const saveItem = async (p: Partial<PlaylistItem>) => { if (cuedItem && pl) await acts.savePlaylist({ ...pl, items: pl.items.map((i) => (i.id === cuedItem.id ? { ...i, ...p } : i)) }); };
  const apply = async () => {
    setBusy(true);
    try {
      if (air) await acts.update(air.token, vals, lang);
      else await saveItem({ values: vals, lang });
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keyRef.current = (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && dirty) { e.preventDefault(); void apply(); } };
  useEffect(() => { const f = (e: KeyboardEvent) => keyRef.current(e); addEventListener('keydown', f); return () => removeEventListener('keydown', f); }, []);
  return (
    <div className="card flex min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-ink-800 p-2">
        <select className="input !h-8 !py-0 text-sm" value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Values of">
          <option value="cue">Cued: {cuedItem?.name ?? 'nothing'}</option>
          {onAir.map((l) => <option key={l.token} value={l.token}>On air · layer {l.layer}: {l.name}</option>)}
        </select>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {!air && cuedItem && tpl && (
          <div className="mb-3 space-y-2 border-b border-ink-800 pb-3">
            <label className="flex items-center gap-2 text-xs text-ink-400"><span className="w-14 shrink-0">Layer</span><select className="input !h-7 !py-0 text-xs" value={cuedItem.layer ?? ''} onChange={(e) => { e.target.blur(); void saveItem({ layer: e.target.value ? Number(e.target.value) : null }).catch(toast.error); }}><option value="">{gfx.data!.config.layers.find((l) => l.id === tpl.layer)?.name ?? 'layer'} · {tpl.layer} (of the graphic)</option>{gfx.data!.config.layers.map((l) => <option key={l.id} value={l.id}>{l.id} · {l.name}</option>)}</select></label>
            {gfx.data!.config.channels.length > 1 && <div className="flex items-start gap-2 text-xs text-ink-400"><span className="mt-1 w-14 shrink-0">Goes to</span><OutputsPick value={cuedItem.outputs} onChange={(outputs) => void saveItem({ outputs }).catch(toast.error)} /></div>}
          </div>
        )}
        {tpl ? <LangForm fields={tpl.fields} values={vals} lang={lang} onChange={(v, l) => { setVals(v); setLangs(l); }} tab={tab} setTab={setTab} compact /> : <p className="text-sm text-ink-500">Cue a graphic to see its values here.</p>}
      </div>
      {tpl && tpl.fields.length > 0 && (
        <div className="flex items-center gap-2 border-t border-ink-800 p-2">
          <span className="text-xs text-ink-500">{air ? 'Only what changed moves on air.' : 'Kept in the playlist item.'}</span>
          <Button className="ml-auto" size="sm" variant={air ? 'danger' : 'primary'} disabled={!dirty} busy={busy} onClick={() => void apply()} title="Ctrl+Enter">{air ? 'UPDATE on air' : 'Save values'}</Button>
        </div>
      )}
    </div>
  );
}

