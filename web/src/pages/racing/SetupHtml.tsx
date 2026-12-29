// Event setup, the step of the HTML graphics module: the playlist of the show, and whether vMix has the output open.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api';
import { Button, cx, Loading, useToast } from '../../components/ui';
import { Pill } from '../../components/kit';
import { type GfxSummary, outputUrl } from '../gfx/data';
import { inUse } from '../gfx/languages';

const useHtml = (on: boolean) => useQuery({ queryKey: ['gfx'], queryFn: () => api.get<GfxSummary>('/api/gfx'), refetchInterval: 5000, enabled: on });

export function useHtmlState(on: boolean) {
  const d = useHtml(on).data;
  if (!d) return { ok: false, note: 'Checking…' };
  const items = d.playlists.reduce((k, p) => k + p.items.length, 0), shut = inUse(d.config.channels).filter((c) => !d.open?.[c.id]);
  if (!items) return { ok: false, note: 'The playlist is empty' };
  return shut.length ? { ok: false, note: shut.length === inUse(d.config.channels).length ? 'Output not open in vMix' : `Not open: ${shut.map((c) => c.name).join(', ')}` } : { ok: true, note: 'Output open, playlist ready' };
}

export function HtmlStep() {
  const q = useHtml(true), toast = useToast(), [busy, setBusy] = useState('');
  if (!q.data) return <Loading />;
  const d = q.data, outs = inUse(d.config.channels), known = new Set(d.templates.map((t) => t.id));
  const add = async (channel: string) => {
    setBusy(channel);
    try { const r = await api.post<{ added: boolean; input: string }>('/api/gfx/vmix', { channel, base: location.origin }); toast.ok(r.added ? `vMix has a new Browser input "${r.input}". Put it on an overlay channel.` : `"${r.input}" is already in vMix.`); void q.refetch(); }
    catch (e) { toast.error(e); } finally { setBusy(''); }
  };
  return (
    <>
      <section className="card p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1"><h3 className="font-semibold text-ink-50">Output</h3><p className="text-sm text-ink-400">One Browser input in vMix, on an overlay channel, shows every HTML graphic.</p></div>
          <Link to="/gfx/prepare#outputs"><Button size="sm" variant="ghost">Outputs & languages</Button></Link>
        </div>
        <ul className="mt-3 divide-y divide-ink-800 border-t border-ink-800">
          {outs.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-3 py-2.5">
              <span className={cx('led', d.open?.[c.id] ? 'ok' : '')} /><b className="w-28 truncate font-medium text-ink-100">{c.name}</b>
              <code className="min-w-0 flex-1 truncate text-xs text-ink-400" title={outputUrl(c.id)}>{outputUrl(c.id)}</code>
              <Pill tone={d.open?.[c.id] ? 'green' : 'grey'}>{d.open?.[c.id] ? 'Open' : 'Not open anywhere'}</Pill>
              <Button size="sm" busy={busy === c.id} onClick={() => void add(c.id)}>Add to vMix</Button>
            </li>
          ))}
        </ul>
      </section>
      <section className="card p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1"><h3 className="font-semibold text-ink-50">Playlists</h3><p className="text-sm text-ink-400">What the operator takes on air, in the order of the show. {d.templates.length} graphics to choose from.</p></div>
          <Link to="/gfx/prepare#graphics"><Button size="sm" variant="ghost">Graphics</Button></Link>
          <Link to="/gfx/prepare#playlists"><Button size="sm">Playlists</Button></Link>
        </div>
        <ul className="mt-3 divide-y divide-ink-800 border-t border-ink-800">
          {d.playlists.map((p) => { const lost = p.items.filter((i) => !known.has(i.templateId)).length; return (
            <li key={p.id} className="flex items-center gap-3 py-2.5 text-sm"><span className="min-w-0 flex-1 truncate font-medium text-ink-100">{p.name}</span>
              {lost > 0 && <span className="text-amber-300">{lost} without a graphic</span>}
              <span className={p.items.length ? 'text-ink-400' : 'text-amber-300'}>{p.items.length ? `${p.items.length} ${p.items.length === 1 ? 'item' : 'items'}` : 'Empty'}</span></li>); })}
          {!d.playlists.length && <li className="py-2.5 text-sm text-amber-300">No playlist yet.</li>}
        </ul>
      </section>
    </>
  );
}
