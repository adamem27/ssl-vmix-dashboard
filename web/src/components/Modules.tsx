import { useState } from 'react';
import { Outlet } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { desktop, useModule3d } from '../desktop';
import { useSetTracking, useTrackingOn } from '../modules';
import { useOverview } from '../pages/racing/data';
import { Icon, Switch } from './kit';
import { Button, useConfirm, useToast } from './ui';

/** The pages of the tracking module; with it off, an offer to switch it on. */
export function NeedsTracking() {
  const on = useTrackingOn(), set = useSetTracking(), toast = useToast();
  const [busy, setBusy] = useState(false);
  if (on) return <Outlet />;
  return (
    <div className="card mx-auto mt-[12vh] max-w-md p-6 text-center">
      <Icon name="tracker" size={34} className="mx-auto text-ink-400" />
      <h1 className="mt-3 text-lg font-semibold text-ink-50">The tracking module is off</h1>
      <p className="mt-1.5 text-sm text-ink-400">Trackers are not received and the tracking graphics do not run. Everything recorded so far is kept.</p>
      <Button variant="primary" className="mt-4" busy={busy} onClick={() => { setBusy(true); void set(true).catch(toast.error).finally(() => setBusy(false)); }}>Switch the tracking on</Button>
    </div>
  );
}

/** Settings → Modules. */
export function ModuleSwitches() {
  const on = useTrackingOn(), set = useSetTracking(), three = useModule3d(), ov = useOverview(), toast = useToast(), { ask, dialog } = useConfirm();
  const tally = useQuery({ queryKey: ['tally'], queryFn: () => api.get<{ onAir: { id: string }[] }>('/api/show/tally') });
  const tracking = async (v: boolean) => {
    const live = (ov.data?.live.length ?? 0) > 0, air = tally.data?.onAir.some((g) => g.id.startsWith('trk_'));
    if (!v && (live || air) && !(await ask('Switch the tracking off now?', [live && 'A race is live: the positions of its boats will not be recorded.', air && 'A tracking graphic is on air: it stops where it is.'].filter(Boolean).join(' '), 'Switch off'))) return;
    await set(v).catch(toast.error);
  };
  const threeD = async (v: boolean) => {
    if (!v && three.output && !(await ask('Switch the 3D off now?', `The 3D output is running (${three.output}) and ends.`, 'Switch off'))) return;
    await desktop!.setModule3d(v);
  };
  return (
    <div className="max-w-xl divide-y divide-ink-800">
      {dialog}
      <div className="pb-3"><Switch on={on} onChange={(v) => void tracking(v)} hint="Trackers, live races, Tracking GFX and the tracking map. Off, the menu is shorter and only the other graphics run.">Tracking</Switch></div>
      {desktop && <div className="pt-3"><Switch on={three.state !== 'off'} onChange={(v) => void threeD(v)} hint="Cameras, replays and the 3D output. Off, it does not use the graphics card.">3D</Switch></div>}
    </div>
  );
}
