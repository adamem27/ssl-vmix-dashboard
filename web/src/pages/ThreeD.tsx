import { useEffect, useRef, useState } from 'react';
import { desktop, useModule3d } from '../desktop';
import { Button, cx, Modal } from '../components/ui';
import { Icon } from '../components/kit';

/** A menu or a window of the dashboard is open: the 3D panel is a view of the program over the page and would cover it. */
const somethingOpen = () => !!document.querySelector('[role="dialog"]') || [...document.body.children].some((e) => e.id !== 'root' && e instanceof HTMLElement && getComputedStyle(e).position === 'fixed');

/** The 3D panel fills the page while the module is on. Off, nothing of the 3D runs. */
export function ThreeDPage() {
  const m = useModule3d();
  const box = useRef<HTMLDivElement>(null);
  const [still, setStill] = useState<string | null>(null);
  const here = m.state === 'on' && !m.popped;
  useEffect(() => {
    if (!desktop || !here) return;
    const bridge = desktop;
    let covered = false, live = true;
    const place = () => { const r = box.current?.getBoundingClientRect(); if (r) bridge.place3d({ x: r.x, y: r.y, width: r.width, height: r.height }); };
    const check = async () => {
      const now = somethingOpen();
      if (now === covered) return;
      covered = now;
      if (!now) { place(); setStill(null); return; }
      const picture = await bridge.still3d();
      if (live && covered) { setStill(picture); bridge.place3d(null); }
    };
    const size = new ResizeObserver(() => { if (!covered) place(); });
    const open = new MutationObserver(() => void check());
    size.observe(box.current!); open.observe(document.body, { childList: true, subtree: true });
    place();
    return () => { live = false; size.disconnect(); open.disconnect(); bridge.place3d(null); };
  }, [here]);

  if (here) return <div ref={box} className="min-h-0 flex-1 overflow-hidden bg-ink-950">{still && <img src={still} alt="" className="h-full w-full object-cover object-left-top" />}</div>;
  return (
    <main className="grid flex-1 place-items-center p-6">
      <div className="card max-w-md p-6 text-center">
        <Icon name="cube" size={34} className="mx-auto text-ink-400" />
        {!desktop ? <>
          <h1 className="mt-3 text-lg font-semibold text-ink-50">The 3D runs in the Vanto program</h1>
          <p className="mt-1.5 text-sm text-ink-400">Open Vanto on a Mac or a PC with a graphics card. A browser shows only the dashboard.</p>
        </> : m.state === 'on' ? <>
          <h1 className="mt-3 text-lg font-semibold text-ink-50">The 3D panel is in its own window</h1>
          <Button className="mt-4" onClick={() => desktop!.popOut3d(false)}>Bring it back here</Button>
        </> : <>
          <h1 className="mt-3 text-lg font-semibold text-ink-50">{m.state === 'starting' ? 'Switching the 3D on…' : 'The 3D module is off'}</h1>
          <p className="mt-1.5 text-sm text-ink-400">{m.state === 'starting' ? 'The scene is loading.' : 'It does not use the graphics card now. Switch it on for the 3D cameras, replays and the 3D output.'}</p>
          {m.error && <p role="alert" className="mt-3 text-sm text-red-300">{m.error}</p>}
          <Button variant="primary" className="mt-4" busy={m.state === 'starting'} onClick={() => void desktop!.setModule3d(true)}>Switch the 3D on</Button>
        </>}
      </div>
    </main>
  );
}

/** In the top bar of the 3D page: the switch of the module and the panel's own window. */
export function ThreeDControls() {
  const m = useModule3d();
  const [ask, setAsk] = useState(false);
  if (!desktop) return null;
  const on = m.state !== 'off';
  const toggle = () => { if (on && m.output) setAsk(true); else void desktop!.setModule3d(!on); };
  return (
    <>
      {m.state === 'on' && !m.popped && <Button size="sm" onClick={() => desktop!.popOut3d(true)} title="For a second monitor">Own window</Button>}
      <button role="switch" aria-checked={on} disabled={m.state === 'starting'} onClick={toggle} title={on ? 'Switch the 3D off: it stops using the graphics card' : 'Switch the 3D on'}
        className="flex h-8 items-center gap-2 rounded-md px-2 text-[13px] font-medium text-ink-200 hover:bg-ink-800 disabled:opacity-60">
        3D module <span className={cx('flex h-5 w-9 items-center rounded-full p-0.5 transition-colors', on ? 'justify-end bg-accent-500' : 'bg-ink-700')}><span className="h-4 w-4 rounded-full bg-white" /></span><span className="w-6 text-left">{on ? 'On' : 'Off'}</span>
      </button>
      <Modal open={ask} onClose={() => setAsk(false)} title="The 3D output is running" footer={<><Button onClick={() => setAsk(false)}>Keep it on</Button><Button variant="danger" onClick={() => { setAsk(false); void desktop!.setModule3d(false); }}>Switch the 3D off</Button></>}>
        <p className="text-sm text-ink-300">Switching the module off ends the output now: {m.output}. If it is on air, the picture goes black.</p>
      </Modal>
    </>
  );
}
