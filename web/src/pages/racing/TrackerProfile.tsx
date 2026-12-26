// The profile of trackers: how often they take a position and send it. Set for all boats, all buoys or one tracker.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api';
import { Button, cx, Field, Modal, useToast } from '../../components/ui';
import { Overview, realTrackers, useAct } from './data';
import { batteryHours, differs, inWords, MAX_BATCH, PRESETS, Rate, short } from './profiles';
import type { TrackerDetail } from './trackerList';

export const useTrackerDetails = () => useQuery({ queryKey: ['racing', 'tracker-details'], queryFn: () => api.get<TrackerDetail[]>('/api/racing/tracker-details'), refetchInterval: 15_000 });
const wanted = (t: TrackerDetail): Rate | null => (t.collectS && t.sendS ? { collectS: t.collectS, sendS: t.sendS } : null);

/** Short state for the list: the wanted profile and whether the tracker has it, else what it is seen doing. */
export function ProfileText({ t }: { t: TrackerDetail }) {
  const w = wanted(t);
  if (!w) return t.measured ? <span className="text-ink-400" title={`Not set here. Measured: ${inWords(t.measured)}`}>about {short(t.measured)}</span> : <span className="text-ink-500">Not set</span>;
  const off = t.profileState === 'set' && t.measured && differs(w, t.measured);
  const [word, title] = t.profileState === 'waiting' ? ['waiting', 'Goes to the tracker with its next message'] : t.profileState === 'failed' ? ['no answer', 'The tracker did not confirm it'] : t.profileState === 'changed' ? ['changed', 'Somebody else has set this tracker since'] : off ? [`really ${short(t.measured!)}`, `Confirmed, but measured: ${inWords(t.measured!)}`] : ['', `${inWords(w)}. Confirmed by the tracker`];
  return <span title={title}><span className="font-medium text-ink-50">{short(w)}</span>{word && <span className="text-amber-300"> {word}</span>}</span>;
}

type Scope = 'boats' | 'buoys' | 'all';
interface Result { set: number[]; sent: number; skipped: { id: number; name: string; reason: string }[] }

export function ProfileDialog({ ov, one, onClose }: { ov: Overview; one?: number; onClose: () => void }) {
  const act = useAct(), toast = useToast(), q = useTrackerDetails(), t = one ? q.data?.find((x) => x.id === one) : undefined;
  const real = realTrackers(ov.trackers).filter((x) => x.state === 'ok');
  const groups: Record<Scope, number[]> = { boats: real.filter((x) => x.team).map((x) => x.id), buoys: real.filter((x) => x.mark).map((x) => x.id), all: real.map((x) => x.id) };
  const [scope, setScope] = useState<Scope>(() => (groups.boats.length ? 'boats' : groups.buoys.length ? 'buoys' : 'all'));
  const [pick, setPick] = useState<string | null>(null), [collect, setCollect] = useState('5'), [batch, setBatch] = useState('1'), [skipped, setSkipped] = useState<Result['skipped']>([]);
  const ids = one ? [one] : groups[scope], w = t && wanted(t);
  const known = PRESETS.map((p) => `${p.collectS}x${p.batch}`), cur = pick ?? (w && known.includes(short(w)) ? short(w) : null);
  const c = Number(collect), n = Number(batch), p = PRESETS.find((x) => `${x.collectS}x${x.batch}` === cur);
  const rate: Rate | null = p ? { collectS: p.collectS, sendS: p.collectS * p.batch } : cur === 'own' && Number.isInteger(c) && c >= 1 && c <= 3600 && Number.isInteger(n) && n >= 1 && n <= MAX_BATCH ? { collectS: c, sendS: c * n } : null;
  const boat = one ? !!ov.trackers.find((x) => x.id === one)?.team : scope !== 'buoys' && groups.boats.length > 0;
  const blocked = t && !t.limits ? (t.model ? `This is a ${t.model}. Its command is not known here, so set it in the Queclink tool; what it really does is still measured.` : 'This tracker has not sent anything yet, so its model is not known. Set the profile after its first message.') : null;
  const save = async () => {
    const r = await act(() => api.post('/api/racing/trackers/profile', { ids, ...rate })) as Result | undefined;
    if (!r) return;
    const later = r.set.length - r.sent;
    if (r.set.length) toast.ok([r.sent && `Sent to ${r.sent} ${r.sent === 1 ? 'tracker' : 'trackers'}.`, later && `${later} ${later === 1 ? 'gets' : 'get'} it with the next message.`].filter(Boolean).join(' '));
    if (r.skipped.length) setSkipped(r.skipped); else if (!one) onClose();
    void q.refetch();
  };
  const row = (key: string, title: string, sub: string, r: Rate | null) => (
    <label key={key} className={cx('flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5', cur === key ? 'border-accent-500 bg-accent-500/10' : 'border-ink-700 hover:bg-ink-800')}>
      <input type="radio" name="profile" className="mt-1" checked={cur === key} onChange={() => setPick(key)} />
      <span className="w-14 shrink-0 font-semibold tabular-nums text-ink-50">{key === 'own' ? 'Other' : key}</span>
      <span className="min-w-0 flex-1"><span className="block text-ink-100">{title}</span><span className="block text-sm text-ink-400">{sub}</span></span>
      {r && <span className="hidden shrink-0 text-right text-sm text-ink-400 sm:block" title="Full battery. Racemap's figures for the GL320; the GL300 runs shorter">{batteryHours(r, 'GL320')}</span>}
    </label>
  );
  return (
    <Modal wide open onClose={onClose} title={t ? `Profile of ${t.label || t.key}` : 'Tracker profile'} footer={<>
      {w && <Button variant="ghost" className="mr-auto" onClick={() => void act(() => api.del(`/api/racing/trackers/${t!.id}/profile`), t!.profileState === 'waiting' ? 'Stopped.' : 'Forgotten here. The tracker keeps what it does now.').then(() => setPick(null))}>{t!.profileState === 'waiting' ? 'Stop waiting' : 'Forget'}</Button>}
      <Button onClick={onClose}>Close</Button><Button variant="primary" disabled={!rate || !ids.length || !!blocked} onClick={() => void save()}>{one ? 'Set profile' : `Set for ${ids.length} ${ids.length === 1 ? 'tracker' : 'trackers'}`}</Button></>}>
      <div className="space-y-4">
        {!one && <span role="radiogroup" aria-label="Which trackers" className="inline-flex rounded-md border border-ink-700 p-0.5">{([['boats', 'Boats'], ['buoys', 'Buoys'], ['all', 'All']] as [Scope, string][]).map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={scope === k} onClick={() => setScope(k)} className={cx('h-7 rounded px-3 text-sm font-medium', scope === k ? 'bg-accent-500 text-white' : 'text-ink-300 hover:bg-ink-800')}>{l} <span className="opacity-70">{groups[k].length}</span></button>)}</span>}
        {t && <Status t={t} w={w ?? null} />}
        {blocked ? <p className="text-amber-300">{blocked}</p> : <div role="radiogroup" aria-label="Profile" className="space-y-2">
          <p className="flex justify-between text-sm text-ink-400"><span>Seconds between positions x positions in one message</span><span className="hidden sm:block">Battery</span></p>
          {PRESETS.map((x) => { const r = { collectS: x.collectS, sendS: x.collectS * x.batch }; return row(`${x.collectS}x${x.batch}`, inWords(r), x.use, r); })}
          {row('own', 'Your own', cur === 'own' && rate ? `${short(rate)}: ${inWords(rate)}` : 'Any other pair', cur === 'own' ? rate : null)}
          {cur === 'own' && <div className="grid max-w-md grid-cols-2 gap-3 pl-3">
            <Field label="Position every (s)" hint={t?.limits && c < t.limits.minCollect ? <span className="text-amber-300">This model: {t.limits.minCollect} s or more</span> : undefined}><input className="input tabular-nums" type="number" min={1} max={3600} value={collect} onChange={(e) => setCollect(e.target.value)} /></Field>
            <Field label="Positions in one message" hint={`1 to ${MAX_BATCH}`}><input className="input tabular-nums" type="number" min={1} max={MAX_BATCH} value={batch} onChange={(e) => setBatch(e.target.value)} /></Field></div>}
        </div>}
        {rate && boat && rate.sendS > 15 && <p className="text-sm text-amber-300">Too slow for a boat in a race: the ranking falls behind, and after 20 s without a position the backup tracker takes over.</p>}
        {ov.receiver.upstream && <p className="text-sm text-amber-300">The messages also go to {ov.receiver.upstream}. That system can set the trackers too, so agree which one does it.</p>}
        {skipped.length > 0 && <div className="rounded-lg border border-amber-500/40 px-3 py-2 text-sm"><b className="text-amber-300">Not set</b><ul className="mt-1 max-h-32 overflow-auto text-ink-300">{skipped.map((s) => <li key={s.id}>{s.name}: {s.reason}</li>)}</ul></div>}
      </div>
    </Modal>
  );
}

function Status({ t, w }: { t: TrackerDetail; w: Rate | null }) {
  const toast = useToast(), say = !w ? 'Not set here yet.' : { waiting: t.profileSentAt ? `${short(w)} sent, waiting for the tracker to confirm.` : `${short(w)} goes out with the tracker's next message.`, set: `${short(w)} set, confirmed by the tracker.`, failed: `The tracker did not confirm ${short(w)}. Its password may be different (see the tracker's card), or send the command by SMS.`, changed: `${short(w)} was set, but somebody else has changed the tracker since.`, '': '' }[t.profileState];
  return (
    <div className="space-y-2 text-sm">
      <p className={t.profileState === 'failed' || t.profileState === 'changed' ? 'text-amber-300' : 'text-ink-200'}>{say} <span className="text-ink-400">{t.measured ? `Measured now: ${short(t.measured)}.` : 'Nothing to measure in the last 15 minutes.'}</span></p>
      {w && t.profileState !== 'set' && t.command && <div className="flex items-center gap-2"><code className="min-w-0 flex-1 truncate rounded bg-ink-950 px-2 py-1.5 text-xs text-ink-300" title={t.command}>{t.command}</code>
        <Button className="!h-8 shrink-0 !py-0" onClick={() => void navigator.clipboard?.writeText(t.command!).then(() => toast.ok(t.phone ? `Copied. Send it to ${t.phone}.` : 'Copied. Send it to the number of its SIM card.'), () => toast.error('The browser did not allow copying.'))}>Copy for SMS</Button></div>}
    </div>
  );
}
