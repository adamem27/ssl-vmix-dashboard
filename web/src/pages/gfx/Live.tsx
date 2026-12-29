// HTML graphics → Live: the operator's page. Preview and program as vMix gets them, the playlist with the cued item,
// big keys for TAKE and OUT, the layers on air with their times, and the values of what is on air to change.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../components/kit';
import { Button, cx, ErrorBox, Loading, useToast } from '../../components/ui';
import type { OnAir, Playlist, PlaylistItem } from '../../gfx/types';
import { GfxStatus, outputUrl, useGfx, useGfxActions, useLive } from './data';
import { fmtMs, Monitor, useGfxFonts, ValuesForm } from './parts';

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
  const layerOf = (it: PlaylistItem) => it.layer ?? tplOf(it.templateId)?.layer ?? 20;
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<unknown>) => { if (busy) return; setBusy(true); try { await f(); } catch (e) { toast.error(e); } finally { setBusy(false); } };
  const take = () => run(() => acts.take());
  const cue = (it: PlaylistItem) => run(() => acts.cue({ playlistId: pl!.id, itemId: it.id }));
  const clearAll = () => { if (!armed) { setArmed(true); setTimeout(() => setArmed(false), 2500); return; } setArmed(false); void run(() => acts.clear()); };
  const outCued = () => { const l = cuedItem ? layerOf(cuedItem) : onAir[onAir.length - 1]?.layer; if (l != null) void run(() => acts.out(l)); };

  // the keys of the operator
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keyRef.current = (e: KeyboardEvent) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName);
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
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
      {/* top: the two outputs and the keys */}
      <div className="grid shrink-0 gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_260px]">
        <Monitor channel="preview" label={<>Preview {cuedItem ? <span className="ml-1 normal-case text-ink-200">· {cuedItem.name}</span> : <span className="ml-1 normal-case">· nothing cued</span>}</>} />
        <Monitor channel="program" tally={onAir.length > 0} label={<>Program {onAir.length > 0 ? <span className="ml-1 normal-case">· {onAir.length} on air</span> : <span className="ml-1 normal-case">· clear</span>}</>}
          right={<button onClick={() => window.open(outputUrl('program', '&bg=checker'), '_blank')} className="normal-case opacity-80 hover:opacity-100" title="Open the program output in a window">open ↗</button>} />
        <div className="flex flex-col gap-2">
          <button disabled={!st.cue || busy} onClick={() => void take()} className="flex flex-1 flex-col items-center justify-center rounded-xl bg-emerald-600 py-3 text-2xl font-black tracking-wide text-white shadow-lg transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40" title="Take the cued graphic on air (Space)">
            TAKE<span className="text-xs font-semibold opacity-80">Space · {cuedItem ? cuedItem.name : 'nothing cued'}</span>
          </button>
          <div className="grid grid-cols-2 gap-2">
            <Button onClick={() => void run(() => acts.next(-1))} title="Cue the one before (↑)">↑ Back</Button>
            <Button onClick={() => void run(() => acts.next(1))} title="Cue the next one (↓)">↓ Next</Button>
          </div>
          <Button onClick={outCued} disabled={!onAir.length} title="Take out the layer of the cued graphic (O)">OUT {cuedItem ? `layer ${layerOf(cuedItem)}` : ''} · O</Button>
          <button onClick={clearAll} disabled={!onAir.length} className={cx('h-10 rounded-md border text-sm font-bold transition-colors disabled:opacity-40', armed ? 'tally border-red-500' : 'border-red-900/70 bg-red-950/40 text-red-300 hover:bg-red-900/50')} title="Everything out, with its animations (Shift+Esc). Press twice.">
            {armed ? 'Press again: ALL OUT' : 'ALL OUT'}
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
              const air = onAir.find((l) => l.itemId === it.id);
              const cued = cuedItem?.id === it.id;
              const tpl = tplOf(it.templateId);
              return (
                <li key={it.id} onClick={() => void cue(it)} onDoubleClick={() => void run(() => acts.take({ playlistId: pl.id, itemId: it.id }))}
                  className={cx('flex cursor-pointer items-center gap-2 border-b border-ink-850 px-2 py-1.5 text-sm', air ? 'bg-red-500/15' : cued ? 'bg-emerald-500/10' : 'hover:bg-ink-850')}
                  style={{ boxShadow: cued ? 'inset 3px 0 0 rgb(var(--emerald-400))' : air ? 'inset 3px 0 0 rgb(var(--red-500))' : undefined }}>
                  <span className="w-5 text-right text-xs tabular-nums text-ink-500">{i + 1}</span>
                  <span className="h-6 w-1 rounded-full" style={{ background: it.color || 'transparent' }} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-ink-100">{it.name}</span>
                    <span className="block truncate text-xs text-ink-500">{tpl?.name ?? 'graphic deleted'} · layer {layerOf(it)}{(it.duration ?? tpl?.duration) ? ` · ${it.duration ?? tpl?.duration} s` : ''}</span>
                  </span>
                  {air && <span className="tally rounded px-1.5 py-0.5 text-[10px] font-bold">ON AIR</span>}
                  {cued && !air && <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">CUED</span>}
                  {it.hotkey && <kbd className="rounded border border-ink-700 bg-ink-850 px-1.5 text-[11px] text-ink-300">{it.hotkey}</kbd>}
                  <button onClick={(e) => { e.stopPropagation(); void run(() => air ? acts.out(air.layer) : acts.take({ playlistId: pl.id, itemId: it.id })); }}
                    className={cx('h-7 w-12 rounded text-xs font-bold', air ? 'border border-red-500/60 text-red-300 hover:bg-red-500/20' : 'border border-emerald-600/60 text-emerald-300 hover:bg-emerald-500/20')}>{air ? 'OUT' : 'IN'}</button>
                </li>
              );
            })}
            {!pl?.items.length && <li className="p-6 text-center text-sm text-ink-500">This playlist is empty. <Link className="text-accent-300 underline" to="/gfx/prepare#playlists">Add graphics</Link></li>}
          </ul>
        </div>

        <div className="card flex min-h-0 flex-col">
          <div className="border-b border-ink-800 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-ink-400">On air</div>
          <ul className="min-h-0 flex-1 overflow-y-auto">
            {[...config.layers].sort((a, b) => b.id - a.id).map((ly) => {
              const l = st.program.find((x) => x.layer === ly.id);
              return <LayerRow key={ly.id} name={ly.name} id={ly.id} air={l} now={now} onOut={() => void run(() => acts.out(ly.id))} changed={!!l && templates.find((t) => t.id === l.template.id)?.updatedAt !== l.template.updatedAt} />;
            })}
            {st.program.filter((l) => !config.layers.some((c) => c.id === l.layer)).map((l) => <LayerRow key={l.layer} name="layer" id={l.layer} air={l} now={now} onOut={() => void run(() => acts.out(l.layer))} changed={false} />)}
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

function LayerRow({ id, name, air, now, onOut, changed }: { id: number; name: string; air?: OnAir; now: number; onOut: () => void; changed: boolean }) {
  const on = air?.state === 'in';
  return (
    <li className={cx('flex items-center gap-2 border-b border-ink-850 px-3 py-2 text-sm', on && 'bg-red-500/10')}>
      <span className={cx('led', on ? 'bad' : air ? 'warn' : '')} />
      <span className="w-24 shrink-0 truncate text-xs text-ink-500">{id} · {name}</span>
      <span className="min-w-0 flex-1 truncate">{air ? <span className={on ? 'text-ink-50' : 'text-ink-500 line-through'}>{air.name}</span> : <span className="text-ink-600">—</span>}{changed && <span className="ml-1.5 text-[10px] text-amber-300" title="The graphic was saved after this take: take it again to show the new look">edited</span>}</span>
      {on && <span className="tabular-nums text-xs text-ink-300" title="On air for">{fmtMs(now - air!.at)}</span>}
      {on && air!.autoOutAt && <span className="tabular-nums text-xs text-amber-300" title="Goes out by itself in">−{fmtMs(air!.autoOutAt - now + 999)}</span>}
      <button disabled={!on} onClick={onOut} className="h-7 rounded border border-red-500/60 px-2 text-xs font-bold text-red-300 hover:bg-red-500/20 disabled:opacity-30">OUT</button>
    </li>
  );
}

/** The values of the cued item (kept in the playlist) or of a graphic on air (UPDATE changes it on air). */
function ValuesPanel({ st, pl, cuedItem }: { st: GfxStatus; pl?: Playlist; cuedItem: PlaylistItem | null }) {
  const gfx = useGfx(), acts = useGfxActions(), toast = useToast();
  const onAir = st.program.filter((l) => l.state === 'in');
  const [target, setTarget] = useState<string>('cue');
  const air = target.startsWith('layer:') ? onAir.find((l) => l.layer === Number(target.slice(6))) : undefined;
  useEffect(() => { if (target.startsWith('layer:') && !air) setTarget('cue'); }, [air, target]);
  const tpl = air ? air.template : cuedItem ? gfx.data!.templates.find((t) => t.id === cuedItem.templateId) : undefined;
  const base = air ? air.values : cuedItem?.values ?? {};
  const [vals, setVals] = useState(base);
  const baseKey = JSON.stringify([target, air?.token, air?.rev, cuedItem?.id, cuedItem?.values]);
  useEffect(() => setVals(base), [baseKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify(vals) !== JSON.stringify(base);
  const [busy, setBusy] = useState(false);
  const apply = async () => {
    setBusy(true);
    try {
      if (air) await acts.update(air.layer, vals);
      else if (cuedItem && pl) await acts.savePlaylist({ ...pl, items: pl.items.map((i) => (i.id === cuedItem.id ? { ...i, values: vals } : i)) });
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
          {onAir.map((l) => <option key={l.layer} value={`layer:${l.layer}`}>On air · layer {l.layer}: {l.name}</option>)}
        </select>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {tpl ? <ValuesForm fields={tpl.fields} values={vals} onChange={setVals} compact /> : <p className="text-sm text-ink-500">Cue a graphic to see its values here.</p>}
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

