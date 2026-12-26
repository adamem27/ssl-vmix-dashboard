import { ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { cx } from './ui';

/** Line icons (24×24, stroke = text colour). */
const ICON = {
  sliders: 'M4 7h9M17 7h3M15 7m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0M4 17h3M11 17h9M9 17m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0',
  calendar: 'M4 6h16v14H4zM4 10.500h16M8 3.500v4M16 3.500v4',
  races: 'M5 21V4M5 4h13l-3 4.5L18 13H5',
  signal: 'M12 12m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0M7.8 7.8a6 6 0 0 0 0 8.4M16.2 16.2a6 6 0 0 0 0-8.4M5 5a10 10 0 0 0 0 14M19 19a10 10 0 0 0 0-14',
  tracker: 'M12 21s-6-5.3-6-10a6 6 0 0 1 12 0c0 4.7-6 10-6 10zM12 11m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0',
  buoy: 'M9 9h6l3 8H6zM12 9V4M10 4h4M3 20c2 0 2-1 4.5-1s2.5 1 4.5 1 2.5-1 4.5-1 2.5 1 4.5 1',
  exchange: 'M4 8h13M13 4l4 4-4 4M20 16H7M11 12l-4 4 4 4',
  live: 'M4 5h16v11H4zM8 20h8M12 16v4M10.5 8.500v4l3.5-2z',
  map: 'M9 4L4 6v14l5-2 6 2 5-2V4l-5 2zM9 4v14M15 6v14',
  teams: 'M9 7m-3 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0M3 20v-1a5 5 0 0 1 10 0v1M16 4.500a3 3 0 0 1 0 5.500M21 20v-1a5 5 0 0 0-3.5-4.8',
  groups: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  declarations: 'M9 4h6v3H9zM7 5.500H5v15h14v-15h-2M8.5 12l2 2 4-4M8.5 17h7',
  results: 'M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3',
  general: 'M3 5h18v14H3zM6 14h9M6 16.500h6',
  png: 'M4 4h16v16H4zM8.5 9.500m-1.5 0a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0M20 15l-5-5-11 10',
  gtzip: 'M6 3h9l4 4v14H6zM14 3v5h5M10 10h2M10 13h2M10 16h2',
  editor: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.500l4 4',
  json: 'M8 4H7a2 2 0 0 0-2 2v4l-2 2 2 2v4a2 2 0 0 0 2 2h1M16 4h1a2 2 0 0 1 2 2v4l2 2-2 2v4a2 2 0 0 1-2 2h-1',
  settings: 'M12 12m-3 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0M12 2v3M12 19v3M4.9 4.900l2.1 2.100M17 17l2.1 2.100M2 12h3M19 12h3M4.9 19.100L7 17M17 7l2.1-2.1',
  mic: 'M9 4a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0M12 18v3',
  draw: 'M4 4h16v16H4zM8.5 8.500h.01M15.5 8.500h.01M12 12h.01M8.5 15.500h.01M15.5 15.500h.01',
  search: 'M11 11m-6 0a6 6 0 1 0 12 0a6 6 0 1 0 -12 0M20 20l-4.5-4.5',
  sun: 'M12 12m-4 0a4 4 0 1 0 8 0a4 4 0 1 0 -8 0M12 2v2M12 20v2M4.9 4.900l1.4 1.400M17.7 17.700l1.4 1.400M2 12h2M20 12h2M4.9 19.100l1.4-1.400M17.7 6.300l1.4-1.4',
  moon: 'M20 14.500A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.500z',
  screen: 'M3 4h18v12H3zM8 20h8M12 16v4',
  menu: 'M4 6h16M4 12h16M4 18h16',
  panel: 'M4 4h16v16H4zM9 4v16',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  plus: 'M12 5v14M5 12h14',
  chevron: 'M9 6l6 6-6 6',
  down: 'M6 9l6 6 6-6',
  play: 'M7 5l12 7-12 7z',
  check: 'M5 12.500l4.5 4.500L19 7.5',
  close: 'M6 6l12 12M18 6L6 18',
  clock: 'M12 12m-8.500 0a8.500 8.500 0 1 0 17 0a8.500 8.500 0 1 0 -17 0M12 7v5l3.5 2',
  wind: 'M3 9h11a2.500 2.500 0 1 0-2.500-2.500M3 13h15a2.500 2.500 0 1 1-2.500 2.500M3 17h7a2 2 0 1 1-2 2',
  text: 'M5 6h14M12 6v13M9 19h6',
  layers: 'M12 4l8.500 4.500L12 13 3.500 8.500zM3.500 12.500L12 17l8.500-4.500M3.500 16.500L12 21l8.500-4.500',
  cube: 'M12 3l8 4.500v9L12 21l-8-4.500v-9zM4 7.500l8 4.500 8-4.500M12 12v9',
  flask: 'M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3M8.500 3h7M7.500 15h9',
  heart: 'M12 20s-7.500-4.700-7.500-10A4.300 4.300 0 0 1 12 7.300 4.300 4.300 0 0 1 19.500 10c0 5.300-7.500 10-7.500 10z',
  globe: 'M12 12m-8.500 0a8.500 8.500 0 1 0 17 0a8.500 8.500 0 1 0 -17 0M3.500 12h17M12 3.500c5 5 5 12 0 17M12 3.500c-5 5-5 12 0 17',
  folder: 'M3 6h6l2 2.500h10V19H3z',
  save: 'M12 4v11M7.500 10.500L12 15l4.500-4.500M4 19h16',
  bell: 'M6 17V11a6 6 0 0 1 12 0v6l1.500 1.500h-15zM10 21h4',
} as const;
export type IconName = keyof typeof ICON;
export function Icon({ name, size = 16, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={name === 'more' ? 3 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={cx('shrink-0', className)}>
      <path d={ICON[name]} />
    </svg>
  );
}

/** Title row of a page: name, one quiet line under it, the actions on the right. */
export function PageHead({ title, sub, actions }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold text-ink-50">{title}</h1>
        {sub && <p className="mt-0.5 text-sm text-ink-500">{sub}</p>}
      </div>
      {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** Longer explanation, folded until asked for. */
export function Help({ title = 'How it works', children }: { title?: string; children: ReactNode }) {
  return (
    <details className="group text-sm text-ink-400">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-ink-500 hover:text-ink-200 [&::-webkit-details-marker]:hidden">
        <span className="text-xs transition group-open:rotate-90" aria-hidden>›</span>{title}
      </summary>
      <div className="mt-2 max-w-4xl space-y-2 leading-relaxed">{children}</div>
    </details>
  );
}

/** Views of one page, underlined, with an optional count. */
export function Tabs<K extends string>({ items, value, onChange, label, right }: { items: readonly { key: K; label: string; count?: number; hint?: string }[]; value: K; onChange: (k: K) => void; label: string; right?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end gap-x-4 gap-y-2 border-b border-ink-800">
      <nav className="-mb-px flex max-w-full gap-1 overflow-x-auto overflow-y-hidden" aria-label={label}>
        {items.map((t) => (
          <button key={t.key} onClick={() => onChange(t.key)} title={t.hint} aria-current={value === t.key ? 'page' : undefined}
            className={cx('flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 text-sm font-medium', value === t.key ? 'border-accent-500 text-ink-50' : 'border-transparent text-ink-500 hover:text-ink-100')}>
            {t.label}{t.count != null && <span className={cx('rounded px-1.5 text-xs tabular-nums', value === t.key ? 'bg-accent-500/15 text-accent-300' : 'bg-ink-800 text-ink-400')}>{t.count}</span>}
          </button>
        ))}
      </nav>
      {right && <div className="ml-auto flex flex-wrap items-center gap-2 pb-1.5">{right}</div>}
    </div>
  );
}

export function Search({ value, onChange, placeholder, className }: { value: string; onChange: (v: string) => void; placeholder: string; className?: string }) {
  return (
    <span className={cx('relative inline-block w-56', className)}>
      <Icon name="search" size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-500" />
      <input className="input !h-8 !py-0 !pl-8" type="search" placeholder={placeholder} aria-label={placeholder} value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') onChange(''); }} />
    </span>
  );
}

export type PillTone = 'live' | 'blue' | 'green' | 'amber' | 'grey';
const PILL: Record<PillTone, string> = {
  live: 'bg-red-600 text-white [.theme-light_&]:bg-red-500',
  blue: 'bg-accent-500/15 text-accent-300',
  green: 'bg-emerald-500/15 text-emerald-300',
  amber: 'bg-amber-500/20 text-amber-300',
  grey: 'bg-ink-800 text-ink-300',
};
/** State of something, the same width in every row so a column of them reads at a glance. */
export function Pill({ tone, children, title, className }: { tone: PillTone; children: ReactNode; title?: string; className?: string }) {
  return <span title={title} className={cx('inline-flex h-6 items-center justify-center whitespace-nowrap rounded px-2 text-xs font-semibold', PILL[tone], className)}>{children}</span>;
}

/** A panel hung under a button; closes on a click outside, Esc, or on a choice. Sits on <body>, so a table cannot clip it. */
export function Popover({ button, children, width = 240, align = 'right' }: { button: (p: { open: boolean; toggle: () => void }) => ReactNode; children: (close: () => void) => ReactNode; width?: number; align?: 'left' | 'right' }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
  const close = () => setOpen(false);
  useLayoutEffect(() => {
    if (!open) { setAt(null); return; }
    const a = anchor.current!.getBoundingClientRect(), h = panel.current!.offsetHeight, w = Math.min(width, window.innerWidth - 16);
    const left = Math.max(8, Math.min(align === 'right' ? a.right - w : a.left, window.innerWidth - w - 8));
    const below = window.innerHeight - a.bottom - 12, up = h > below && a.top > below;
    setAt({ left, top: up ? Math.max(8, a.top - 4 - h) : a.bottom + 4, maxHeight: up ? a.top - 12 : below });
  }, [open, width, align]);
  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => { if (!panel.current?.contains(e.target as Node) && !anchor.current?.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { close(); anchor.current?.querySelector('button')?.focus(); } };
    const scroll = (e: Event) => { if (!panel.current?.contains(e.target as Node)) close(); };
    document.addEventListener('mousedown', out); document.addEventListener('keydown', key); window.addEventListener('scroll', scroll, true); window.addEventListener('resize', close);
    return () => { document.removeEventListener('mousedown', out); document.removeEventListener('keydown', key); window.removeEventListener('scroll', scroll, true); window.removeEventListener('resize', close); };
  }, [open]);
  return (
    <span ref={anchor} className="inline-flex" onClick={(e) => e.stopPropagation()}>
      {button({ open, toggle: () => setOpen(!open) })}
      {open && createPortal(
        <div ref={panel} onClick={(e) => e.stopPropagation()} className="fixed z-50 overflow-y-auto rounded-lg border border-ink-700 bg-ink-900 p-1 text-sm shadow-xl" style={{ width: Math.min(width, window.innerWidth - 16), left: at?.left ?? 0, top: at?.top ?? 0, maxHeight: at?.maxHeight, visibility: at ? 'visible' : 'hidden' }}>
          {children(close)}
        </div>, document.body)}
    </span>
  );
}

export interface MenuItem { label: string; onClick?: () => void; href?: string; danger?: boolean; hint?: string; disabled?: boolean }
/** What a “⋯” button or a menu button offers. `null` draws a line, a string a small heading. */
export function Menu({ items, label = 'More', button, width = 220, align }: { items: (MenuItem | string | null | false | undefined)[]; label?: string; button?: (p: { open: boolean; toggle: () => void }) => ReactNode; width?: number; align?: 'left' | 'right' }) {
  return (
    <Popover width={width} align={align} button={button ?? (({ open, toggle }) => (
      <button type="button" onClick={toggle} aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label} className={cx('grid h-7 w-7 place-items-center rounded-md hover:bg-ink-800 hover:text-ink-50', open ? 'bg-ink-800 text-ink-50' : 'text-ink-500')}><Icon name="more" /></button>
    ))}>
      {(close) => (
        <div role="menu">
          {items.map((it, i) => {
            if (it === false || it === undefined) return null;
            if (it === null) return <div key={i} className="my-1 border-t border-ink-800" />;
            if (typeof it === 'string') return <div key={i} className="px-2.5 pb-1 pt-2 text-xs font-medium text-ink-500">{it}</div>;
            const cls = cx('flex w-full items-center gap-3 rounded-md px-2.5 py-1.5 text-left disabled:opacity-40', it.danger ? 'text-red-300 hover:bg-red-500/10' : 'text-ink-200 hover:bg-ink-800 hover:text-ink-50');
            const body = <><span className="min-w-0 flex-1 truncate">{it.label}</span>{it.hint && <span className="max-w-[55%] truncate text-xs text-ink-500">{it.hint}</span>}</>;
            return it.href ? <a key={i} role="menuitem" href={it.href} target="_blank" rel="noreferrer" className={cls} onClick={close}>{body}</a>
              : <button key={i} role="menuitem" type="button" disabled={it.disabled} className={cls} onClick={() => { close(); it.onClick?.(); }}>{body}</button>;
          })}
        </div>
      )}
    </Popover>
  );
}

/** Boat colour next to its code. */
export const Colour = ({ c }: { c: string | null | undefined }) => <span className="mr-2 inline-block h-4 w-1 rounded-full align-middle" style={{ background: c ?? '#f08a1c' }} />;

// ---------- controls: one look for every choice ----------
/** One choice out of a few, as a row of keys (put several side by side). */
export function Seg({ on, onClick, children, wide, title }: { on: boolean; onClick: () => void; children: ReactNode; wide?: boolean; title?: string }) {
  return (
    <button type="button" role="radio" aria-checked={on} onClick={onClick} title={title}
      className={cx('min-h-8 rounded-md border px-2.5 py-1 text-[13px] font-semibold tabular-nums transition-colors', wide && 'flex-1',
        on ? 'border-accent-500 bg-accent-500 text-white' : 'border-ink-700 bg-ink-850 text-ink-300 hover:border-ink-600 hover:text-ink-50')}>
      {children}
    </button>
  );
}

/** Something that is on or off: what it does on the left, the switch on the right. */
export function Switch({ on, onChange, children, hint, tone = 'accent' }: { on: boolean; onChange: (v: boolean) => void; children: ReactNode; hint?: ReactNode; tone?: 'accent' | 'amber' }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex w-full items-center gap-3 rounded-md py-1 text-left">
      <span className="min-w-0 flex-1"><span className="block text-sm text-ink-100">{children}</span>{hint && <span className="block text-xs text-ink-500">{hint}</span>}</span>
      <span className={cx('relative h-6 w-11 shrink-0 rounded-full transition-colors', on ? (tone === 'amber' ? 'bg-amber-500' : 'bg-accent-500') : 'bg-ink-700')}>
        <span className={cx('absolute top-1 h-4 w-4 rounded-full bg-white shadow transition-all', on ? 'left-6' : 'left-1')} />
      </span>
    </button>
  );
}

export interface SideItem { key: string; label: string; icon: IconName; sub?: ReactNode; warn?: boolean }
/** The parts of a page on the left, the chosen one on the right: no scrolling through everything. The choice is in the
 * address (#key), so a link can open a part. */
export function SidePage({ items, children, label }: { items: readonly SideItem[]; children: (key: string) => ReactNode; label: string }) {
  const nav = useNavigate(), { hash, pathname } = useLocation(), store = `part:${pathname}`;
  const [kept] = useState(() => { try { return localStorage.getItem(store); } catch { return null; } });
  const key = [hash.slice(1), kept].find((k) => items.some((i) => i.key === k)) ?? items[0].key;
  useEffect(() => { try { localStorage.setItem(store, key); } catch { /* storage unavailable */ } }, [store, key]);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[220px_minmax(0,1fr)]">
      <nav aria-label={label} className="lg:sticky lg:top-16">
        <ul className="flex gap-1 overflow-x-auto lg:block lg:space-y-1">
          {items.map((i) => (
            <li key={i.key} className="shrink-0">
              <button type="button" aria-current={i.key === key ? 'page' : undefined} onClick={() => nav(`#${i.key}`, { replace: true })}
                className={cx('flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left', i.key === key ? 'bg-accent-500/15' : 'hover:bg-ink-800')}>
                <span className={cx('grid h-7 w-7 shrink-0 place-items-center rounded-lg', i.key === key ? 'bg-accent-500 text-white' : 'bg-ink-800 text-ink-400')}><Icon name={i.icon} size={16} /></span>
                <span className="min-w-0 flex-1"><span className={cx('block truncate text-sm font-medium', i.key === key ? 'text-accent-300' : 'text-ink-100')}>{i.label}</span>{i.sub != null && <span className="block truncate text-xs text-ink-500">{i.sub}</span>}</span>
                {i.warn && <span className="led warn" />}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0 space-y-4" key={key}>{children(key)}</div>
    </div>
  );
}
