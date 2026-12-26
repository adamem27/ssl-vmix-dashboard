import { ReactNode, useState } from 'react';
import { Icon, IconName } from './kit';
import { cx } from './ui';

/** Open or folded, remembered per section in this browser. */
export function useFold(id: string, openByDefault = true): [boolean, (v: boolean) => void] {
  const key = `fold:${id}`;
  const [open, setOpen] = useState(() => {
    try { const v = localStorage.getItem(key); return v === null ? openByDefault : v === '1'; } catch { return openByDefault; }
  });
  const set = (v: boolean) => { setOpen(v); try { localStorage.setItem(key, v ? '1' : '0'); } catch { /* storage unavailable */ } };
  return [open, set];
}

/** The arrow in front of a section title; the whole title folds the section. */
export function FoldTitle({ open, onToggle, children, className = 'text-sm font-semibold text-ink-50' }: { open: boolean; onToggle: () => void; children: ReactNode; className?: string }) {
  return (
    <button type="button" onClick={onToggle} aria-expanded={open} title={open ? 'Fold this section' : 'Open this section'} className={`group flex min-h-8 min-w-0 items-center gap-2 rounded-md text-left ${className}`}>
      <Icon name="chevron" size={15} className={cx('text-ink-500 transition-transform duration-150 group-hover:text-ink-100', open && 'rotate-90')} />
      {children}
    </button>
  );
}

export interface SectionProps {
  /** the name its open / folded state is kept under */
  id: string;
  title: ReactNode; icon?: IconName; children: ReactNode;
  /** what matters of it in a few words, always in sight: a folded section still tells its state */
  sum?: ReactNode;
  /** something in it needs a look */
  warn?: boolean;
  /** buttons on the right, only while it is open; `keep` = also when folded */
  right?: ReactNode; keep?: ReactNode;
  open?: boolean; anchor?: string; className?: string; body?: string;
}
/** Every group of options in the dashboard: icon, name, its state in a few words, and it folds. */
export function Section({ id, title, icon, children, sum, warn, right, keep, open: byDefault = true, anchor, className, body = 'p-4' }: SectionProps) {
  const [open, setOpen] = useFold(id, byDefault);
  return (
    <section id={anchor} className={cx('card scroll-mt-28', className)}>
      <header className={cx('flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-1.5', open && 'border-b border-ink-800')}>
        <h2 className="flex min-w-0 flex-1">
          <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="group flex min-h-9 min-w-0 flex-1 items-center gap-2.5 rounded-md text-left">
            {icon && <span className={cx('grid h-7 w-7 shrink-0 place-items-center rounded-lg', open ? 'bg-accent-500/15 text-accent-300' : 'bg-ink-800 text-ink-400 group-hover:text-ink-100')}><Icon name={icon} size={16} /></span>}
            <span className="shrink-0 text-sm font-semibold text-ink-50">{title}</span>
            {warn && <span className="led warn" title="Needs a look" />}
            {sum != null && <span className="min-w-0 truncate text-[13px] text-ink-400">{sum}</span>}
          </button>
        </h2>
        {(keep || (open && right)) && <div className="flex flex-wrap items-center gap-2">{open && right}{keep}</div>}
        <button type="button" onClick={() => setOpen(!open)} tabIndex={-1} aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-ink-500 hover:bg-ink-800 hover:text-ink-50"><Icon name="down" size={16} className={cx('transition-transform duration-150', open && 'rotate-180')} /></button>
      </header>
      {open && <div className={cx('sec-body', body)}>{children}</div>}
    </section>
  );
}

/** Small heading over a few sections or fields that belong together. */
export const GroupHead = ({ children, right }: { children: ReactNode; right?: ReactNode }) => (
  <div className="flex items-center gap-3 pt-1"><h2 className="text-[13px] font-semibold text-ink-400">{children}</h2><span className="h-px flex-1 bg-ink-800" />{right}</div>
);

/**
 * A long list: about `rows` items show at once and the rest scroll; “Show all” opens the whole list.
 * `rowPx` is the height of one item.
 */
export function ScrollList({ count, rows = 10, rowPx, children, className = '' }: { count: number; rows?: number; rowPx: number; children: ReactNode; className?: string }) {
  const [all, setAll] = useState(false);
  const long = count > rows;
  return (
    <div>
      <div className={`${className} ${long && !all ? 'overflow-y-auto pr-1' : ''}`} style={long && !all ? { maxHeight: rows * rowPx } : undefined}>{children}</div>
      {long && (
        <button type="button" onClick={() => setAll(!all)} className="mt-1 text-xs text-accent-300 hover:underline">
          {all ? `Show ${rows} at a time` : `Show all ${count}`}
        </button>
      )}
    </div>
  );
}
