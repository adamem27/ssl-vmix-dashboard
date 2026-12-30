import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, Meta } from '../api';
import { setTheme, Theme, useTheme } from '../theme';
import { beforeGun, fmtAge, Overview, useOverview } from '../pages/racing/data';
import { desktop, useModule3d } from '../desktop';
import { useGraphicsOn, useTrackingOn } from '../modules';
import { ThreeDControls } from '../pages/ThreeD';
import { Eye, Logo } from './Brand';
import { CommentatorLinkButton } from './CommentatorLink';
import { Icon, IconName, Popover } from './kit';
import { StagePicker } from './StagePicker';
import { VersionBadge } from './VersionBadge';
import { cx } from './ui';

interface Item { to: string; label: string; icon: IconName; end?: boolean; keys?: string }
/** The whole dashboard in one menu. */
const NAV: { label: string; items: Item[] }[] = [
  // On air first: it is what is used during the show. Then, in the order of the work: the event, its teams and graphics, the races
  { label: 'On air', items: [
    { to: '/vmix/show', label: 'Show control', icon: 'live' },
    { to: '/gfx/live', label: 'HTML graphics live', icon: 'layers' },
    { to: '/vmix/tracking', label: 'Tracking GFX', icon: 'general' },
    { to: '/vmix/tracking-map', label: 'Tracking map', icon: 'map' },
    ...(desktop ? [{ to: '/3d', label: '3D', icon: 'cube' as const }] : []),
    { to: '/commentator', label: 'Commentator', icon: 'mic' },
    { to: '/draw', label: 'Draw', icon: 'draw', end: true },
  ] },
  { label: 'Event', items: [
    { to: '/racing/events', label: 'Events', icon: 'calendar', keys: 'E' },
    { to: '/racing/setup', label: 'Event setup', icon: 'sliders', keys: 'C' },
  ] },
  { label: 'Teams & results', items: [
    { to: '/vmix/overview', label: 'Teams & crews', icon: 'teams' },
    { to: '/vmix/groups', label: 'Groups', icon: 'groups' },
    { to: '/vmix/declarations', label: 'Declarations & line-ups', icon: 'declarations' },
    { to: '/vmix/results', label: 'Results', icon: 'results' },
  ] },
  { label: 'Graphics', items: [
    { to: '/gfx/prepare', label: 'HTML graphics', icon: 'layers' },
    { to: '/vmix/general', label: 'General graphics', icon: 'general' },
    { to: '/vmix/generator', label: 'PNG generator', icon: 'png' },
    { to: '/vmix/gtzip', label: 'GTZIP generator', icon: 'gtzip' },
    { to: '/vmix/editor', label: 'Graphics editor', icon: 'editor' },
    { to: '/vmix/json', label: 'Data for vMix', icon: 'json' },
  ] },
  { label: 'Tracking', items: [
    { to: '/racing', label: 'Races', icon: 'races', end: true, keys: 'B' },
    { to: '/racing/signals', label: 'Live signals', icon: 'signal', keys: 'S' },
    { to: '/racing/teams', label: 'Trackers', icon: 'tracker', keys: 'T' },
    { to: '/racing/marks', label: 'Buoys & committee boat', icon: 'buoy', keys: 'M' },
    { to: '/racing/import', label: 'Import & outputs', icon: 'exchange', keys: 'I' },
  ] },
];
/** With the tracking module off its pages go: the event, its setup and every other graphic stay. */
const NAV_PLAIN = NAV.filter((g) => g.label !== 'Tracking').map((g) => ({ ...g, items: g.items.filter((i) => !i.to.startsWith('/vmix/tracking')) }));
const KEYED = NAV.flatMap((g) => g.items).filter((i) => i.keys);
const SETTINGS: Item = { to: '/vmix/settings', label: 'Settings', icon: 'settings' };

const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
};

/** Menu on the left, a slim bar on top, the page under it. */
export function Shell() {
  const [smallState, setSmallState] = useState(() => store.get('nav-collapsed') === '1');
  const [wide, setWide] = useState(false); // the menu opened by hand on such a page
  const [drawer, setDrawer] = useState(false); // phone: the menu slides over the page
  const [find, setFind] = useState(false);
  const { pathname } = useLocation();
  // the commentator screen and the 3D panel need the width: the menu starts as icons there and the choice elsewhere is kept
  const roomy = pathname.startsWith('/commentator') || pathname === '/3d' || pathname.startsWith('/gfx/edit') || pathname === '/gfx/live';
  const small = roomy ? !wide : smallState;
  const setSmall = (v: boolean) => {
    if (roomy) return setWide(!v);
    setSmallState(v);
    store.set('nav-collapsed', v ? '1' : '0');
  };
  useEffect(() => { setDrawer(false); setWide(false); }, [pathname]);
  useShortcuts(() => setFind(true));
  return (
    <div className="flex min-h-screen">
      {drawer && <div className="fixed inset-0 z-40 bg-black/50 md:hidden" onClick={() => setDrawer(false)} />}
      <Sidebar small={small && !drawer} setSmall={setSmall} drawer={drawer} onFind={() => setFind(true)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar onMenu={() => setDrawer(true)} />
        <Outlet />
      </div>
      {find && <Finder onClose={() => setFind(false)} />}
    </div>
  );
}

/** Pages with the usual margins (Commentator and Draw fill the window themselves). */
export function Padded() {
  return <main className="min-w-0 flex-1 px-4 py-4 lg:px-6 lg:py-5"><CopyNote /><Outlet /></main>;
}

function useShortcuts(find: () => void) {
  const nav = useNavigate();
  const on = useTrackingOn(), racing = useLocation().pathname.startsWith('/racing') && on;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); find(); return; }
      const t = e.target as HTMLElement;
      if (!racing || e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) || t.isContentEditable) return;
      if (e.key === '/') { e.preventDefault(); find(); return; }
      const to = KEYED.find((i) => i.keys === e.key.toUpperCase());
      if (to) nav(to.to);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nav, racing, find]);
}

const liveNow = (ov: Overview | undefined) => {
  if (!ov) return [];
  const inGroups = ov.stages.flatMap((s) => s.groups.flatMap((g) => g.races.map((r) => ({ id: r.id, state: r.state, startAt: r.startAt, label: `${g.name} · Race ${r.raceNo}` }))));
  return [...inGroups, ...ov.otherRaces.map((r) => ({ id: r.id, state: r.state, startAt: r.startAt, label: r.name }))].filter((r) => r.state === 'live');
};

function Sidebar({ small, setSmall, drawer, onFind }: { small: boolean; setSmall: (v: boolean) => void; drawer: boolean; onFind: () => void }) {
  const trackingOn = useTrackingOn(), graphicsOn = useGraphicsOn();
  const meta = useQuery({ queryKey: ['meta'], queryFn: () => api.get<Meta>('/api/meta'), staleTime: 60_000 });
  const ov = useOverview();
  const [shut, setShut] = useState<Record<string, boolean>>(() => { try { return JSON.parse(store.get('nav-shut') || '{}'); } catch { return {}; } });
  const fold = (k: string) => setShut((o) => { const n = { ...o, [k]: !o[k] }; store.set('nav-shut', JSON.stringify(n)); return n; });
  const live = liveNow(ov.data), three = useModule3d(), { pathname } = useLocation();
  const rc = ov.data?.receiver, age = rc?.lastAt ? (Date.now() - rc.lastAt) / 1000 : null;
  const cloud = ov.data?.relay;
  const signal = !rc ? null : cloud?.on && cloud.state !== 'connected' ? { tone: 'bg-red-400', text: `Trackers through the cloud: ${cloud.error || 'connecting'}` } : rc.error ? { tone: 'bg-red-400', text: `Receiver: ${rc.error}` } : !rc.port ? { tone: 'bg-ink-600', text: 'Tracker receiver is off' }
    : { tone: age != null && age < 30 ? 'bg-emerald-400' : 'bg-ink-600', text: `Trackers send to ${cloud?.on ? cloud.url.replace(/^https?:\/\//, '') : `port ${rc.port}`} · ${age == null ? 'no data yet' : `last message ${fmtAge(age)} ago`}` };
  const link = (it: Item) => (
    <li key={it.to}>
      <NavLink to={it.to} end={it.end} title={small ? it.label : it.keys && `${it.label} (key ${it.keys})`} className={({ isActive }) => cx('flex h-8 items-center gap-2.5 rounded-md text-sm', small ? 'justify-center' : 'px-2',
        isActive ? 'bg-accent-500 font-semibold text-onaccent' : 'text-ink-300 hover:bg-ink-800 hover:text-ink-50')}>
        <Icon name={it.icon} size={17} />
        {!small && <span className="min-w-0 flex-1 truncate">{it.label}</span>}
        {it.to === '/3d' && !small && <span className="text-xs text-ink-500">{three.output ? 'Output on' : three.state === 'off' ? 'Off' : three.state === 'on' ? 'On' : '…'}</span>}
        {it.to === '/racing/signals' && signal && !small && <span className={cx('h-2 w-2 rounded-full', signal.tone)} title={signal.text} />}
      </NavLink>
      {it.to === '/racing' && !small && live.slice(0, 3).map((r) => (
        <Link key={r.id} to={`/racing/race/${r.id}`} className="ml-[1.15rem] flex h-7 items-center gap-2 border-l border-ink-800 pl-3 text-[13px] text-ink-300 hover:text-ink-50"><span className={'h-1.5 w-1.5 shrink-0 animate-pulse rounded-full' + (beforeGun(r.startAt) ? ' bg-amber-400' : ' bg-red-500')} /><span className="truncate">{r.label}</span></Link>
      ))}
    </li>
  );
  return (
    <aside className={cx('side theme-dark z-50 flex h-screen shrink-0 flex-col bg-ink-900 text-ink-100', small ? 'w-14' : 'w-60', drawer ? 'fixed inset-y-0 left-0 shadow-2xl' : 'sticky top-0 hidden md:flex')} aria-label="Menu">
      <div className={cx('flex h-12 shrink-0 items-center gap-2.5', small ? 'justify-center' : 'pl-4 pr-2')}>
        {small ? <button onClick={() => setSmall(false)} title="Open the menu" aria-label="Open the menu" className="grid h-9 w-9 place-items-center rounded-md hover:bg-ink-800"><Eye className="h-7 w-7" /></button> : <>
          <span className="flex-1"><Logo className="h-[23px] w-auto" /></span>
          {!drawer && <button onClick={() => setSmall(true)} title="Fold the menu to icons" aria-label="Fold the menu" className="grid h-7 w-7 place-items-center rounded-md text-ink-500 hover:bg-ink-800 hover:text-ink-50"><Icon name="panel" /></button>}
        </>}
      </div>
      {!small && <div className="shrink-0 truncate px-4 pb-2.5 text-[13px] font-medium text-ink-300" title={meta.data && `${meta.data.event.name} · ${meta.data.event.timezone}`}>{meta.data?.event.name}</div>}
      <div className={cx('shrink-0 pb-2', small ? 'px-2' : 'px-2.5')}>
        <button onClick={onFind} title="Find a page, race or team (⌘K)" className={cx('flex h-8 w-full items-center gap-2 rounded-md border border-ink-700 text-sm text-ink-500 hover:border-ink-600 hover:text-ink-300', small ? 'justify-center' : 'px-2')}>
          <Icon name="search" />{!small && <><span className="flex-1 text-left">Find…</span><kbd className="text-xs">⌘K</kbd></>}
        </button>
      </div>
      <nav className={cx('min-h-0 flex-1 overflow-y-auto pb-3', small ? 'px-2' : 'px-2.5')} aria-label="Pages">
        {(trackingOn ? NAV : NAV_PLAIN).map((g) => graphicsOn ? g : { ...g, items: g.items.filter((i) => !i.to.startsWith('/gfx/')) }).map((g, i) => (
          <section key={g.label} className={cx(i > 0 && 'mt-3 border-t border-ink-700/70 pt-3')}>
            {(() => {
              const open = !shut[g.label], here = g.items.filter((it) => (it.end ? pathname === it.to : pathname === it.to || pathname.startsWith(`${it.to}/`)));
              return <>
                <h2>{small
                  ? <button onClick={() => fold(g.label)} aria-expanded={open} aria-label={open ? `Fold ${g.label}` : `Show ${g.label}`} title={open ? `Fold ${g.label}` : `Show ${g.label} (${g.items.length})`} className="flex h-5 w-full items-center justify-center gap-0.5 rounded text-ink-500 hover:bg-ink-800 hover:text-ink-100">
                      <Icon name="chevron" size={11} className={cx('transition-transform', open && 'rotate-90')} />{!open && <span className="text-[10px] font-semibold tabular-nums">{g.items.length}</span>}
                    </button>
                  : <button onClick={() => fold(g.label)} aria-expanded={open} title={open ? `Fold ${g.label}` : `Show ${g.label}`} className="flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-[11px] font-semibold uppercase tracking-wider text-ink-400 hover:bg-ink-800 hover:text-ink-100">
                      <span className="flex-1 text-left">{g.label}</span>{!open && <span className="font-medium normal-case tracking-normal text-ink-500">{g.items.length}</span>}
                      <Icon name="chevron" size={12} className={cx('transition-transform', open && 'rotate-90')} />
                    </button>}</h2>
                {/* folded, a section still shows the page that is open */}
                {(open ? g.items : here).length > 0 && <ul className="mt-0.5 space-y-px">{(open ? g.items : here).map(link)}</ul>}
              </>;
            })()}
          </section>
        ))}
      </nav>
      <div className={cx('shrink-0 border-t border-ink-800 py-2', small ? 'px-2' : 'px-2.5')}>
        <ul>{link(SETTINGS)}</ul>
        <ThemeSwitch small={small} />
        {!small && <div className="flex items-center justify-between pt-1"><VmixPc /><VersionBadge /></div>}
      </div>
    </aside>
  );
}

const THEMES: [Theme, IconName, string][] = [['light', 'sun', 'Light'], ['dark', 'moon', 'Dark'], ['system', 'screen', 'Like this computer']];
function ThemeSwitch({ small }: { small: boolean }) {
  const theme = useTheme();
  if (small) {
    const i = THEMES.findIndex(([k]) => k === theme), next = THEMES[(i + 1) % THEMES.length];
    return <button onClick={() => setTheme(next[0])} title={`Theme: ${THEMES[i][2]}. Click for: ${next[2]}`} aria-label="Change the theme" className="flex h-8 w-full items-center justify-center rounded-md text-ink-300 hover:bg-ink-800 hover:text-ink-50"><Icon name={THEMES[i][1]} size={17} /></button>;
  }
  return (
    <div role="radiogroup" aria-label="Theme" className="mt-1 flex gap-0.5 rounded-md bg-ink-800 p-0.5">
      {THEMES.map(([k, icon, l]) => (
        <button key={k} role="radio" aria-checked={theme === k} title={l} onClick={() => setTheme(k)} className={cx('flex h-7 flex-1 items-center justify-center gap-1.5 rounded text-xs font-medium', theme === k ? 'bg-ink-900 text-ink-50 shadow-sm' : 'text-ink-500 hover:text-ink-100')}>
          <Icon name={icon} size={14} />{k === 'system' ? 'Auto' : l}
        </button>
      ))}
    </div>
  );
}

interface MirrorStatus { seen: { at: string; host: string; folder: string; error: string } | null; now: string }
/** Whether the vMix PC's sync program is checking in (it polls every 2 s). */
function VmixPc() {
  const q = useQuery({ queryKey: ['mirror-status'], queryFn: () => api.get<MirrorStatus>('/api/mirror/status'), refetchInterval: 5000 });
  if (!q.data) return <span />;
  const seen = q.data.seen;
  const ago = seen ? Math.max(0, Math.round((Date.parse(q.data.now) - Date.parse(seen.at)) / 1000)) : null;
  const state = !seen ? 'none' : ago! >= 20 ? 'offline' : seen.error ? 'error' : 'ok';
  const label = { none: 'vMix PC off', offline: `vMix PC offline ${ago! < 120 ? `${ago} s` : `${Math.round(ago! / 60)} min`}`, error: 'vMix PC: sync error', ok: 'vMix PC synced' }[state];
  return (
    <span title={seen ? `${seen.host} → ${seen.folder}${seen.error ? `\n${seen.error}` : ''}` : 'Run install-vmix-sync.bat on the vMix PC'} className={cx('flex min-w-0 items-center gap-1.5 truncate px-2 text-xs', state === 'ok' || state === 'none' ? 'text-ink-500' : 'font-semibold text-red-300')}>
      <span className={cx('h-2 w-2 shrink-0 rounded-full', state === 'ok' ? 'bg-emerald-400' : state === 'none' ? 'bg-ink-600' : 'bg-red-400')} />{label}
    </span>
  );
}

function TopBar({ onMenu }: { onMenu: () => void }) {
  const three = useLocation().pathname === '/3d';
  return (
    <header className="sticky top-0 z-30 flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-b border-ink-800 bg-ink-900 px-3 py-1 lg:px-6">
      <button onClick={onMenu} aria-label="Open the menu" className="grid h-8 w-8 place-items-center rounded-md text-ink-300 hover:bg-ink-800 md:hidden"><Icon name="menu" size={18} /></button>
      <Crumbs />
      <Status />
      <div className="ml-auto flex items-center gap-2">{three ? <ThreeDControls /> : <>
        <div className="hidden lg:block"><StagePicker /></div>
        <div className="lg:hidden"><Popover width={300} button={({ toggle }) => <button onClick={toggle} className="rounded-md border border-ink-700 px-2 py-1 text-xs font-medium text-ink-300">Day & stage</button>}>{() => <div className="p-2"><StagePicker /></div>}</Popover></div>
        <CommentatorLinkButton />
      </>}</div>
    </header>
  );
}

interface Tally { vmix: boolean; onAir: { id: string; label: string; overlay: number }[]; stations: { from: string; behindMs: number; replay: boolean }[] }
/** The state of the show on every page: what is on air, vMix, the trackers, the 3D. Each one leads to its page. */
function Status() {
  const q = useQuery({ queryKey: ['tally'], queryFn: () => api.get<Tally>('/api/show/tally'), refetchInterval: 2000 });
  const graphicsOn = useGraphicsOn();
  const html = useQuery({ queryKey: ['gfx-names'], queryFn: () => api.get<{ token: string; name: string; layer: number }[]>('/api/gfx/live/names'), refetchInterval: 2000, enabled: graphicsOn });
  const gfx = (graphicsOn && html.data) || [];
  const on = useTrackingOn(), ov = useOverview(), t = q.data, air = t?.onAir ?? [], rc = ov.data?.receiver, age = rc?.lastAt ? (Date.now() - rc.lastAt) / 1000 : null;
  const chip = (to: string, led: string, name: string, title: string) => <Link key={name} to={to} title={title} className="flex h-8 items-center gap-2 rounded-md px-2 text-[13px] text-ink-300 hover:bg-ink-800 hover:text-ink-50"><span className={cx('led', led)} /><span className="hidden xl:inline">{name}</span></Link>;
  if (!t) return null;
  const count = air.length + gfx.length;
  return (
    <div className="ml-2 hidden items-center gap-1 md:flex" role="status" aria-label="State of the show">
      <Popover width={300} align="left" button={({ open, toggle }) => (
        <button onClick={toggle} aria-expanded={open} className={cx('flex h-8 items-center gap-2 whitespace-nowrap rounded-md px-2.5 text-[13px] font-semibold', count ? 'tally' : 'bg-ink-800 font-medium text-ink-400 hover:text-ink-50')}>{count ? `On air ${count}` : 'Nothing on air'}</button>
      )}>
        {(close) => <div className="p-1">
          {air.map((g) => <Link key={g.id} onClick={close} to={g.id.startsWith('trk_') ? '/vmix/tracking' : '/vmix/show'} className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-ink-100 hover:bg-ink-800"><span className="led bad" /><span className="min-w-0 flex-1 truncate">{g.label}</span><span className="text-xs text-ink-500">overlay {g.overlay}</span></Link>)}
          {gfx.map((g) => <Link key={g.token} onClick={close} to="/gfx/live" className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-ink-100 hover:bg-ink-800"><span className="led bad" /><span className="min-w-0 flex-1 truncate">{g.name}</span><span className="text-xs text-ink-500">layer {g.layer}</span></Link>)}
          {!count && <p className="px-2 py-1.5 text-ink-400">No graphic of the dashboard is on air.</p>}
        </div>}
      </Popover>
      {chip('/vmix/settings#paths', t.vmix ? 'ok' : 'bad', 'vMix', t.vmix ? 'vMix answers' : 'vMix does not answer: its address is in Settings')}
      {on && rc?.port ? chip('/racing/signals', rc.error ? 'bad' : age != null && age < 30 ? 'ok' : '', 'Trackers', rc.error ? `Receiver: ${rc.error}` : age == null ? 'No tracker has sent anything yet' : `Last message ${fmtAge(age)} ago`) : null}
      {t.stations.length > 0 && chip(desktop ? '/3d' : '/vmix/tracking', t.stations.some((s) => s.replay) ? 'warn' : 'ok', '3D', t.stations.map((s) => (s.replay ? 'The 3D is playing a replay' : `The 3D is ${(s.behindMs / 1000).toFixed(1)} s behind`)).join('\n'))}
    </div>
  );
}

/** Where you are. In a race its name opens the list of races, so the next one is one click away. */
function Crumbs() {
  const { pathname } = useLocation();
  const raceId = Number(pathname.match(/^\/racing\/race\/(\d+)/)?.[1]) || 0;
  const all = [...NAV.flatMap((g) => g.items.map((i) => ({ ...i, group: g.label }))), { ...SETTINGS, group: '' }];
  const here = raceId ? all.find((i) => i.to === '/racing') : pathname.startsWith('/racing/event/') ? all[0] : all.filter((i) => pathname === i.to || (!i.end && pathname.startsWith(`${i.to}/`))).sort((a, b) => b.to.length - a.to.length)[0]
    ?? (/^\/vmix\/(teams|sailors)\//.test(pathname) ? all.find((i) => i.to === '/vmix/overview') : undefined);
  if (!here) return null;
  const deeper = raceId || pathname !== here.to;
  return (
    <nav aria-label="You are here" className="flex min-w-0 items-center gap-1.5 text-sm">
      {here.group && <><span className="hidden text-ink-500 sm:inline">{here.group}</span><span className="hidden text-ink-600 sm:inline">/</span></>}
      {deeper ? <Link to={here.to} className="text-ink-400 hover:text-ink-50">{here.label}</Link> : <span className="truncate font-medium text-ink-50">{here.label}</span>}
      {!!raceId && <><span className="text-ink-600">/</span><RaceSwitch id={raceId} /></>}
    </nav>
  );
}

function RaceSwitch({ id }: { id: number }) {
  const ov = useOverview();
  const nav = useNavigate();
  const { pathname } = useLocation();
  const tab = pathname.split('/')[4];
  const sections = useMemo(() => [
    ...(ov.data?.stages ?? []).map((s) => ({ name: s.name, races: s.groups.flatMap((g) => g.races.map((r) => ({ ...r, label: `${g.name} · Race ${r.raceNo}` }))) })),
    { name: 'Not in a group', races: (ov.data?.otherRaces ?? []).map((r) => ({ ...r, label: r.name })) },
  ].filter((s) => s.races.length), [ov.data]);
  const cur = sections.flatMap((s) => s.races).find((r) => r.id === id);
  return (
    <Popover width={280} align="left" button={({ open, toggle }) => (
      <button onClick={toggle} aria-expanded={open} title="Go to another race" className="flex min-w-0 items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-ink-50 hover:bg-ink-800"><span className="truncate">{cur?.label ?? `Race ${id}`}</span><Icon name="down" size={14} className="text-ink-500" /></button>
    )}>
      {(close) => (
        <div className="max-h-[60vh]">
          {sections.map((s) => (
            <div key={s.name}>
              <div className="px-2.5 pb-1 pt-2 text-xs font-medium text-ink-500">{s.name}</div>
              {s.races.map((r) => (
                <button key={r.id} ref={r.id === id ? (el) => el?.scrollIntoView({ block: 'center' }) : undefined} onClick={() => { close(); nav(`/racing/race/${r.id}${tab ? `/${tab}` : ''}`); }}
                  className={cx('flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left', r.id === id ? 'bg-accent-500/15 text-accent-300' : 'text-ink-200 hover:bg-ink-800')}>
                  <span className={cx('h-1.5 w-1.5 rounded-full', r.state === 'live' ? (beforeGun(r.startAt) ? 'bg-amber-400' : 'bg-red-500') : r.state === 'upcoming' ? 'bg-accent-400' : 'bg-ink-600')} />{r.label}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </Popover>
  );
}

/** ⌘K: type a few letters of a page, a race or a team and press Enter. */
function Finder({ onClose }: { onClose: () => void }) {
  const on = useTrackingOn(), graphicsOn = useGraphicsOn();
  const ov = useOverview();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const hits = useMemo(() => {
    const pages = [...(on ? NAV : NAV_PLAIN).flatMap((g) => g.items.filter((i) => graphicsOn || !i.to.startsWith('/gfx/')).map((i) => ({ to: i.to, label: i.label, sub: g.label, icon: i.icon }))), { to: SETTINGS.to, label: SETTINGS.label, sub: '', icon: SETTINGS.icon }];
    const races = !on ? [] : [...(ov.data?.stages ?? []).flatMap((s) => s.groups.flatMap((g) => g.races.map((r) => ({ to: `/racing/race/${r.id}`, label: `${g.name} · Race ${r.raceNo}`, sub: `${s.name} · ${g.teams.map((t) => t.code).join(' ')}`, icon: 'races' as IconName })))),
      ...(ov.data?.otherRaces ?? []).map((r) => ({ to: `/racing/race/${r.id}`, label: r.name, sub: 'Not in a group', icon: 'races' as IconName }))];
    const teams = (ov.data?.teams ?? []).map((t) => ({ to: `/vmix/teams/${t.id}`, label: `${t.code} · ${t.name}`, sub: 'Team', icon: 'teams' as IconName }));
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return pages;
    // a name that starts with the text, then one that contains it, then the rest (section, stage, teams)
    const rank = (label: string) => { const i = label.toLowerCase().indexOf(words[0]); return i === 0 ? 0 : i > 0 ? 1 : 2; };
    return [...pages, ...teams, ...races].filter((h) => { const t = `${h.label} ${h.sub}`.toLowerCase(); return words.every((w) => t.includes(w)); })
      .sort((a, b) => rank(a.label) - rank(b.label)).slice(0, 40);
  }, [q, ov.data, on, graphicsOn]);
  useEffect(() => setAt(0), [q]);
  useEffect(() => { list.current?.children[at]?.scrollIntoView({ block: 'nearest' }); }, [at]);
  const go = (to: string) => { onClose(); nav(to); };
  return (
    <div className="fixed inset-0 z-[70] flex justify-center bg-black/50 px-4 pt-[12vh]" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="Find" className="flex h-fit max-h-[60vh] w-full max-w-xl flex-col overflow-hidden rounded-lg border border-ink-700 bg-ink-900 shadow-2xl">
        <div className="flex items-center gap-2.5 border-b border-ink-800 px-4">
          <Icon name="search" className="text-ink-500" />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Page, race or team" aria-label="Page, race or team" className="h-12 flex-1 bg-transparent text-base text-ink-50 placeholder:text-ink-500 focus:outline-none focus-visible:ring-0 focus-visible:ring-offset-0"
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt((v) => (hits.length ? (v + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length : 0)); }
              else if (e.key === 'Enter' && hits[at]) go(hits[at].to);
              else if (e.key === 'Escape') onClose();
            }} />
        </div>
        <ul ref={list} className="min-h-0 overflow-y-auto p-1.5">
          {hits.map((h, i) => (
            <li key={h.to}><button onMouseMove={() => setAt(i)} onClick={() => go(h.to)} className={cx('flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-sm', i === at ? 'bg-accent-500/15 text-accent-300' : 'text-ink-200')}>
              <Icon name={h.icon} /><span className="shrink-0">{h.label}</span><span className="ml-auto truncate text-xs text-ink-500">{h.sub}</span>
            </button></li>
          ))}
          {!hits.length && <li className="px-3 py-6 text-center text-sm text-ink-500">Nothing found.</li>}
        </ul>
      </div>
    </div>
  );
}

/** On the dashboard in the cloud: what is typed here is replaced by the studio's. */
function CopyNote() {
  const ov = useOverview();
  if (!ov.data?.copy) return null;
  return <p className="mb-4 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-200">This is the copy of the studio's dashboard, for the public player and the trackers. Set up races in the studio: changes to races, teams and buoys made here are replaced.</p>;
}
