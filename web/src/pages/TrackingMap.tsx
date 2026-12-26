import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { cx } from '../components/ui';
import { StatusCard, TimesCard, useTrackingView, WindCard } from './Tracking';

/**
 * The 2D tracking map (Adam, 11 Dec): the course, the boats with their tails, the wind the boards measure on and the
 * laylines at the boats' angles, with the race control beside it (wind, angles, times, boats out, penalties).
 * GET /api/tracking/map (server/src/services/tracking/map.ts).
 */
interface LatLng { lat: number; lng: number }
interface MapMark { id: string; name: string; role: string; order: number; points: LatLng[]; approach: 'up' | 'down' | 'reach' | null }
interface MapBoat {
  id: string; code: string; name: string; color: string; position: number; lat: number; lng: number; heading: number; speedKn: number;
  finished: boolean; stale: boolean; status: string; passed: number; track: [number, number, number][];
}
interface TrackingMapData {
  raceId: string; raceName: string; phase: string; now: number; startTime: string | null;
  wind: { dir: number | null; mode: string; auto: number | null; manual: number };
  tack: { up: number; down: number };
  marks: MapMark[]; boats: MapBoat[]; leaderNext: number;
}

const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;
const norm = (d: number) => ((d % 360) + 360) % 360;
const STARBOARD = '#34d399', PORT = '#f87171', MARK = '#fb923c', WIND = '#7dd3fc';
const TAILS = [[60, '1 min'], [180, '3 min'], [600, '10 min'], [10800, 'All']] as const;

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.max(200, e.contentRect.width), h: Math.max(200, e.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, ...size };
}

/** A round length for the scale bar, at most `max` metres. */
const niceLen = (max: number) => {
  const p = 10 ** Math.floor(Math.log10(max));
  return [5, 2, 1].map((k) => k * p).find((v) => v <= max) ?? p;
};
const fmtClock = (s: number) => {
  const t = Math.abs(Math.round(s)), m = Math.floor(t / 60), sec = t % 60;
  return `${s < 0 ? '−' : ''}${m}:${String(sec).padStart(2, '0')}`;
};
const compass = (d: number) => ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'][Math.round(norm(d) / 22.5) % 16];

export function TrackingMapPage({ standalone = false }: { standalone?: boolean }) {
  const [tail, setTail] = useState<number>(180);
  const [windUp, setWindUp] = useState(true);
  const [lay, setLay] = useState<'next' | 'all' | 'off'>('next');
  const [pick, setPick] = useState('');
  const q = useQuery({ queryKey: ['tracking-map', tail], queryFn: () => api.get<TrackingMapData>(`/api/tracking/map?tail=${tail}`), refetchInterval: 1000 });
  const box = useSize<HTMLDivElement>();
  const d = q.data;

  return (
    <div className={cx('flex flex-col gap-3 lg:flex-row', standalone ? 'min-h-screen bg-ink-950 p-3 lg:h-screen' : 'lg:h-[calc(100vh-6rem)]')}>
      <div className="relative h-[55vh] min-w-0 shrink-0 overflow-hidden rounded-lg border border-ink-800 theme-dark bg-[#0b1a2b] text-ink-100 lg:h-auto lg:flex-1 lg:shrink" ref={box.ref}>
        {d && <MapCanvas d={d} w={box.w} h={box.h} windUp={windUp} lay={lay} pick={pick} />}
        {!d && <div className="grid h-full place-items-center text-sm text-ink-400">{q.error ? 'No map: the dashboard does not answer.' : 'Loading…'}</div>}
        {d && !d.marks.length && !d.boats.length && <div className="absolute inset-0 grid place-items-center text-sm text-ink-300">No race with a course or boats picked in Tracking GFX.</div>}
      </div>
      {/* race control (Adam, 11 Dec): what changes during a race is set here, beside the map; TRACKING GFX keeps the rest */}
      <aside className="flex w-full shrink-0 flex-col lg:w-[460px] gap-3 overflow-y-auto pr-1">
        <section className="space-y-2 rounded-lg border border-ink-800 bg-ink-900/50 p-3">
          <div className="flex items-baseline gap-2">
            <div className="min-w-0 flex-1 truncate text-sm font-bold text-ink-50">{d?.raceName || 'No race'}</div>
            <span className="text-xs uppercase text-ink-400">{d?.phase ?? ''}</span>
            {d?.startTime && <span className="font-mono text-lg font-bold tabular-nums text-ink-100">{fmtClock((d.now - Date.parse(d.startTime)) / 1000)}</span>}
          </div>
          <Row label="View">
            <Seg on={windUp} onClick={() => setWindUp(true)}>Wind up</Seg>
            <Seg on={!windUp} onClick={() => setWindUp(false)}>North up</Seg>
          </Row>
          <Row label="Laylines">
            <Seg on={lay === 'next'} onClick={() => setLay('next')}>Next mark</Seg>
            <Seg on={lay === 'all'} onClick={() => setLay('all')}>All</Seg>
            <Seg on={lay === 'off'} onClick={() => setLay('off')}>Off</Seg>
          </Row>
          <Row label="Tails">
            {TAILS.map(([s, l]) => <Seg key={s} on={tail === s} onClick={() => setTail(s)}>{l}</Seg>)}
          </Row>
          <div className="flex items-center gap-2 text-[11px] text-ink-400">
            <span className="inline-block h-0.5 w-5" style={{ background: STARBOARD }} />starboard
            <span className="ml-1 inline-block h-0.5 w-5" style={{ background: PORT }} />port layline
            {!standalone && <a href="/tracking-map" target="_blank" rel="noreferrer" className="ml-auto text-accent-300 hover:underline">Full screen ↗</a>}
          </div>
        </section>
        <section className="rounded-lg border border-ink-800 bg-ink-900/50 p-2">
          <div className="px-1 pb-1 text-[10px] font-bold  text-ink-500">Boats · click to pick out</div>
          {(d?.boats ?? []).slice().sort((a, b) => a.position - b.position).map((b) => {
            const next = d!.marks[Math.min(d!.marks.length - 1, Math.max(1, b.passed))];
            const c = next?.points.length ? { lat: next.points.reduce((a, p) => a + p.lat, 0) / next.points.length, lng: next.points.reduce((a, p) => a + p.lng, 0) / next.points.length } : null;
            const dist = c ? Math.hypot(rad(c.lng - b.lng) * Math.cos(rad(b.lat)) * R, rad(c.lat - b.lat) * R) : null;
            return (
              <button key={b.id} onClick={() => setPick(pick === b.id ? '' : b.id)}
                className={cx('flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-sm', pick === b.id ? 'bg-accent-500/20' : 'hover:bg-ink-800', b.stale && 'opacity-50')}>
                <span className="w-5 text-right font-black tabular-nums text-ink-100">{b.position}</span>
                <span className="h-3 w-3 shrink-0 rounded-full border border-white/60" style={{ background: b.color }} />
                <span className="w-11 font-bold text-ink-50">{b.code}</span>
                <span className="min-w-0 flex-1 truncate text-xs text-ink-400">
                  {b.status ? <b className="text-red-400">{b.status}</b> : b.finished ? 'finished' : b.stale ? 'NO DATA' : next ? `→ ${next.name}` : ''}
                </span>
                <span className="w-14 shrink-0 text-right font-mono text-xs tabular-nums text-ink-300">{b.status || b.finished || b.stale || dist == null ? '' : dist >= 1000 ? `${(dist / 1000).toFixed(1)} km` : `${Math.round(dist)} m`}</span>
                <span className="w-14 shrink-0 text-right font-mono text-xs tabular-nums text-ink-300">{b.finished || b.status ? '' : `${b.speedKn.toFixed(1)} kn`}</span>
              </button>
            );
          })}
        </section>
        <RaceControl />
      </aside>
    </div>
  );
}

const CONTROL_TABS = [['wind', 'Wind & laylines'], ['times', 'Finish & split times'], ['status', 'Out · penalty']] as const;
type ControlTab = (typeof CONTROL_TABS)[number][0];

/** The race run from beside the map: the wind and the boats' angles (laylines), the finish and split times by hand,
 * boats out of the race and penalties. The same cards and settings TRACKING GFX had. */
function RaceControl() {
  const { q, save } = useTrackingView();
  const [tab, setTab] = useState<ControlTab>(() => (localStorage.getItem('trk-map-tab') as ControlTab) || 'wind');
  const pickTab = (t: ControlTab) => { setTab(t); localStorage.setItem('trk-map-tab', t); };
  return (
    <div className="space-y-2">
      <div className="flex gap-1" role="tablist" aria-label="Race control">
        {CONTROL_TABS.map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => pickTab(k)}
            className={cx('h-9 flex-1 rounded-md border px-2 text-xs font-bold ', tab === k ? 'border-accent-500 bg-accent-500 text-white' : 'border-ink-700 bg-ink-950 text-ink-300 hover:border-ink-500')}>{l}</button>
        ))}
      </div>
      {tab === 'wind' && (q.data ? <WindCard v={q.data} save={save} /> : <div className="text-sm text-ink-400">Loading…</div>)}
      {tab === 'times' && <TimesCard />}
      {tab === 'status' && <StatusCard />}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="pb-1 text-[10px] font-bold  text-ink-500">{label}</div>
      <div className="flex flex-wrap gap-1">{children}</div>
    </div>
  );
}
function Seg({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} aria-pressed={on}
      className={cx('flex-1 rounded-md border px-2 py-1 text-xs font-bold', on ? 'border-accent-500 bg-accent-500 text-white' : 'border-ink-700 bg-ink-950 text-ink-300 hover:border-ink-500')}>{children}</button>
  );
}

function MapCanvas({ d, w, h, windUp, lay, pick }: { d: TrackingMapData; w: number; h: number; windUp: boolean; lay: 'next' | 'all' | 'off'; pick: string }) {
  const wind = d.wind.dir;
  // no wind known (before the start, after the finish): the first leg up, so the map does not turn over
  const mid = (m?: { points: { lat: number; lng: number }[] }) => (m?.points.length ? { lat: m.points.reduce((a, p) => a + p.lat, 0) / m.points.length, lng: m.points.reduce((a, p) => a + p.lng, 0) / m.points.length } : null);
  const from = mid(d.marks[0]), to = mid(d.marks[1]);
  const axis = from && to ? (Math.atan2((to.lng - from.lng) * Math.cos((from.lat * Math.PI) / 180), to.lat - from.lat) * 180) / Math.PI : 0;
  const rot = windUp ? wind ?? axis : 0;
  // the projection: metres around the course's middle, turned so the wind (or north) is up
  const origin = useMemo(() => {
    const pts = d.marks.flatMap((m) => m.points);
    const all = pts.length ? pts : d.boats.map((b) => ({ lat: b.lat, lng: b.lng }));
    if (!all.length) return { lat: 0, lng: 0 };
    return { lat: all.reduce((a, p) => a + p.lat, 0) / all.length, lng: all.reduce((a, p) => a + p.lng, 0) / all.length };
  }, [d.raceId, d.marks.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const cosR = Math.cos(rad(rot)), sinR = Math.sin(rad(rot)), cosLat = Math.cos(rad(origin.lat));
  const toM = (p: LatLng) => {
    const x = rad(p.lng - origin.lng) * cosLat * R, y = rad(p.lat - origin.lat) * R;
    return { x: x * cosR - y * sinR, y: x * sinR + y * cosR };
  };

  // the view: the course and the boats with a margin; kept while they stay inside it and fill most of it (no jitter)
  const view = useRef<{ key: string; cx: number; cy: number; half: number } | null>(null);
  const pts = [...d.marks.flatMap((m) => m.points), ...d.boats.filter((b) => !b.stale).map((b) => ({ lat: b.lat, lng: b.lng }))].map(toM);
  if (pts.length) {
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const aspect = w / h;
    const needHalf = Math.max(80, Math.max((x1 - x0) / aspect, y1 - y0) / 2) * 1.25;
    const key = `${d.raceId}|${rot}|${Math.round(aspect * 10)}`;
    const v = view.current;
    // inside = clear of the edges by a tenth, so a mark or a boat never sits under the frame or a corner badge
    const m = 0.88, inside = v && v.key === key && x0 >= v.cx - v.half * aspect * m && x1 <= v.cx + v.half * aspect * m && y0 >= v.cy - v.half * m && y1 <= v.cy + v.half * m;
    if (!v || !inside || v.half > needHalf * 1.6) view.current = { key, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, half: needHalf };
  }
  const v = view.current ?? { cx: 0, cy: 0, half: 500 };
  const k = h / 2 / v.half; // px per metre
  const S = (p: LatLng) => { const m = toM(p); return { x: w / 2 + (m.x - v.cx) * k, y: h / 2 - (m.y - v.cy) * k }; };
  const dirV = (brg: number) => { const b = rad(brg - rot); return { x: Math.sin(b), y: -Math.cos(b) }; };
  const far = Math.hypot(w, h);

  // laylines: from each element of a mark reached on a beat (down the wind at ± the upwind angle) or a run (up the
  // wind at ± the downwind angle); starboard green, port red
  const layMarks = lay === 'off' || wind == null ? [] : d.marks.map((m, i) => ({ m, i })).filter(({ m, i }) => (m.approach === 'up' || m.approach === 'down') && (lay === 'all' || i === d.leaderNext));
  const laylines = layMarks.flatMap(({ m, i }) => m.points.map((p, j) => {
    const P = S(p);
    const [st, po] = m.approach === 'up' ? [wind! + 180 - d.tack.up, wind! + 180 + d.tack.up] : [wind! + d.tack.down, wind! - d.tack.down];
    const a = dirV(st), b = dirV(po);
    const strong = i === d.leaderNext;
    return (
      <g key={`${m.id}-${j}`} opacity={strong ? 0.9 : 0.35}>
        <line x1={P.x} y1={P.y} x2={P.x + a.x * far} y2={P.y + a.y * far} stroke={STARBOARD} strokeWidth={strong ? 1.6 : 1} strokeDasharray="8 6" />
        <line x1={P.x} y1={P.y} x2={P.x + b.x * far} y2={P.y + b.y * far} stroke={PORT} strokeWidth={strong ? 1.6 : 1} strokeDasharray="8 6" />
      </g>
    );
  }));

  // wind streaks across the water, blowing the way the wind does
  const streaks = wind == null ? null : (() => {
    const dv = dirV(wind + 180), n = { x: -dv.y, y: dv.x };
    const out = [];
    for (let i = -8; i <= 8; i++) for (let j = -6; j <= 6; j++) {
      const cx = w / 2 + n.x * i * 90 + dv.x * j * 110 + ((i % 2) * dv.x * 55), cy = h / 2 + n.y * i * 90 + dv.y * j * 110 + ((i % 2) * dv.y * 55);
      if (cx < -40 || cx > w + 40 || cy < -40 || cy > h + 40) continue;
      out.push(<line key={`${i},${j}`} x1={cx - dv.x * 18} y1={cy - dv.y * 18} x2={cx + dv.x * 18} y2={cy + dv.y * 18} stroke={WIND} strokeOpacity={0.08} strokeWidth={1.5} markerEnd="url(#windHead)" />);
    }
    return out;
  })();

  // the course: lines, gates, marks (one buoy used twice gets one circle, both names)
  const centre = (m: MapMark) => (m.points.length ? { lat: m.points.reduce((a, p) => a + p.lat, 0) / m.points.length, lng: m.points.reduce((a, p) => a + p.lng, 0) / m.points.length } : null);
  const route = d.marks.map(centre).filter((p): p is LatLng => !!p).map(S);
  // each buoy drawn once (MARK 1 and MARK 3 are often the same buoy); each mark's name once, over its middle (a
  // gate's name between its two buoys), names of marks in the same place together
  const buoys = new Map<string, { p: { x: number; y: number }; next: boolean }>();
  const names = new Map<string, { p: { x: number; y: number }; top: number; names: string[]; next: boolean }>();
  d.marks.forEach((m, i) => {
    if (m.role === 'start' || m.role === 'finish' || !m.points.length) return;
    m.points.forEach((p) => {
      const key = `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;
      const b = buoys.get(key) ?? { p: S(p), next: false };
      b.next ||= i === d.leaderNext;
      buoys.set(key, b);
    });
    const c = centre(m)!;
    const key = `${c.lat.toFixed(5)},${c.lng.toFixed(5)}`;
    const sp = m.points.map(S);
    const n = names.get(key) ?? { p: S(c), top: Math.min(...sp.map((q) => q.y)), names: [], next: false };
    if (!n.names.includes(m.name)) n.names.push(m.name);
    n.next ||= i === d.leaderNext;
    names.set(key, n);
  });
  const lineOf = (m: MapMark, i: number) => {
    if (m.points.length < 2) return null;
    const [a, b] = [S(m.points[0]), S(m.points[1])];
    const start = m.role === 'start', finish = m.role === 'finish';
    const colour = start ? '#22c55e' : finish ? '#f8fafc' : MARK;
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    return (
      <g key={m.id}>
        {finish && <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#111" strokeWidth={4} />}
        <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={colour} strokeWidth={start || finish ? 3 : 1.2} strokeDasharray={finish ? '6 6' : start ? undefined : '4 5'} opacity={start || finish ? 0.95 : 0.7} />
        {(start || finish) && [a, b].map((p, j) => <circle key={j} cx={p.x} cy={p.y} r={4.5} fill={colour} stroke="#0b1a2b" strokeWidth={1.5} />)}
        {/* the start's name on one side of its line, the finish's on the other: they often share the committee boat */}
        {(start || finish) && <Label x={mid.x} y={mid.y + (start ? 18 : -18)} text={m.name.toUpperCase()} colour={colour} strong={i === d.leaderNext} />}
      </g>
    );
  };

  const scale = niceLen((w * 0.22) / k);
  const north = dirV(0);
  return (
    <svg width={w} height={h} className="block select-none">
      <defs>
        <marker id="windHead" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill={WIND} fillOpacity={0.35} /></marker>
      </defs>
      {streaks}
      {route.length > 1 && <polyline points={route.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke="#94a3b8" strokeOpacity={0.18} strokeWidth={1} strokeDasharray="2 6" />}
      {laylines}
      {d.marks.map(lineOf)}
      {[...buoys.values()].map((b, i) => (
        <g key={i}>
          {b.next && <circle cx={b.p.x} cy={b.p.y} r={15} fill="none" stroke={MARK} strokeWidth={2} opacity={0.8}><animate attributeName="r" values="11;19;11" dur="2s" repeatCount="indefinite" /></circle>}
          <circle cx={b.p.x} cy={b.p.y} r={7} fill={MARK} stroke="#fff" strokeWidth={1.5} />
        </g>
      ))}
      {[...names.values()].map((n, i) => <Label key={i} x={n.p.x} y={n.top - 20} text={n.names.join(' · ')} colour={MARK} strong={n.next} />)}
      {/* tails, oldest faintest */}
      {d.boats.map((b) => {
        const pts = [...b.track.map(([lat, lng, age]) => ({ ...S({ lat, lng }), age })), { ...S(b), age: 0 }];
        const maxAge = Math.max(1, ...pts.map((p) => p.age));
        const segs = [];
        for (let i = 1; i < pts.length; i++) {
          const o = 0.12 + 0.78 * (1 - pts[i].age / maxAge);
          segs.push(<line key={i} x1={pts[i - 1].x} y1={pts[i - 1].y} x2={pts[i].x} y2={pts[i].y} stroke={b.color} strokeOpacity={b.stale ? 0.2 : o} strokeWidth={pick === b.id ? 3 : 2} strokeLinecap="round" />);
        }
        return <g key={b.id}>{segs}</g>;
      })}
      {/* boats: the hull along its course; its place, code and speed in a tag set where it covers no other tag */}
      {(() => {
        const sorted = d.boats.slice().sort((a, b) => a.position - b.position);
        // the marks' names, the start / finish names and the buoys themselves are taken before any tag
        const lw = (t: string) => t.length * 6.6 + 12;
        const placed: { x: number; y: number; w: number }[] = [
          ...[...names.values()].map((n) => { const t = n.names.join(' · '); return { x: n.p.x - lw(t) / 2, y: n.top - 19, w: lw(t) }; }),
          ...d.marks.filter((m) => (m.role === 'start' || m.role === 'finish') && m.points.length >= 2).map((m) => {
            const [a, b] = [S(m.points[0]), S(m.points[1])], t = m.name.toUpperCase();
            return { x: (a.x + b.x) / 2 - lw(t) / 2, y: (a.y + b.y) / 2 + (m.role === 'start' ? 19 : -17), w: lw(t) };
          }),
          ...[...buoys.values()].map((b) => ({ x: b.p.x - 9, y: b.p.y + 1, w: 18 })),
        ];
        const tags = new Map<string, { x: number; y: number }>();
        for (const b of sorted) {
          const p = S(b), tw = b.status || b.stale ? 92 : 84;
          const tries = [[14, -10], [14, 12], [-14 - tw, -10], [-14 - tw, 12], [14, -32], [14, 34], [-14 - tw, -32], [-14 - tw, 34], [14, 56], [-14 - tw, 56]];
          const free = (x: number, y: number) => placed.every((q) => x + tw < q.x || x > q.x + q.w || y + 9 < q.y - 11 || y - 11 > q.y + 9);
          const [dx, dy] = tries.find(([dx, dy]) => free(p.x + dx, p.y + dy)) ?? tries[0];
          placed.push({ x: p.x + dx, y: p.y + dy, w: tw });
          tags.set(b.id, { x: p.x + dx, y: p.y + dy });
        }
        return sorted.slice().reverse().map((b) => ({ b, tag: tags.get(b.id)! }));
      })().map(({ b, tag }) => {
        const p = S(b);
        const big = pick === b.id;
        const sc = big ? 1.35 : 1;
        const lead = b.position === 1 && !b.status;
        const tw = b.status || b.stale ? 92 : 84;
        const nearX = tag.x > p.x ? tag.x : tag.x + tw;
        return (
          <g key={b.id} opacity={b.stale || b.status ? 0.55 : 1}>
            {Math.hypot(nearX - p.x, tag.y - p.y) > 24 && <line x1={p.x} y1={p.y} x2={nearX} y2={tag.y - 2} stroke={b.color} strokeOpacity={0.6} strokeWidth={1} />}
            <g transform={`translate(${p.x},${p.y}) rotate(${b.heading - rot}) scale(${sc})`}>
              <path d="M0 -13 C5 -6 6 3 4.5 10 L-4.5 10 C-6 3 -5 -6 0 -13 Z" fill={b.color} stroke={lead ? '#facc15' : '#0b1a2b'} strokeWidth={lead ? 2.2 : 1.5} />
            </g>
            <g transform={`translate(${tag.x},${tag.y})`}>
              <rect x={0} y={-11} rx={4} width={tw} height={18} fill="#0b1a2b" fillOpacity={0.82} stroke={big ? '#38bdf8' : b.color} strokeOpacity={0.9} />
              <text x={6} y={2} className="fill-white text-[11px] font-black tabular-nums">{b.position}</text>
              <text x={20} y={2} className="fill-white text-[11px] font-bold">{b.code}</text>
              <text x={52} y={2} className={cx('text-[10px] font-bold tabular-nums', b.status ? 'fill-red-400' : b.stale ? 'fill-amber-300' : 'fill-sky-200')}>
                {b.status || (b.finished ? 'FIN' : b.stale ? 'NO DATA' : `${b.speedKn.toFixed(1)}`)}
              </text>
            </g>
          </g>
        );
      })}
      {/* wind, north and the scale */}
      {wind != null && (
        <g transform={`translate(${w - 52},52)`}>
          <circle r={34} fill="#0b1a2b" fillOpacity={0.8} stroke="#334155" />
          <g transform={`rotate(${wind - rot})`}>
            <line x1={0} y1={-24} x2={0} y2={14} stroke={WIND} strokeWidth={4} strokeLinecap="round" />
            <path d="M0 26 L-8 12 L8 12 Z" fill={WIND} />
          </g>
          <text y={50} textAnchor="middle" className="fill-sky-200 text-[11px] font-bold">{Math.round(wind)}° {d.wind.mode === 'manual' ? 'HAND' : d.wind.mode.toUpperCase()}</text>
        </g>
      )}
      <g transform={`translate(30,34)`}>
        <circle r={16} fill="#0b1a2b" fillOpacity={0.8} stroke="#334155" />
        <g transform={`rotate(${-rot})`}>
          <path d="M0 -12 L5 2 L0 -1 L-5 2 Z" fill="#f87171" />
          <path d="M0 12 L5 2 L0 -1 L-5 2 Z" fill="#475569" />
        </g>
        <text x={north.x * 26} y={north.y * 26 + 4} textAnchor="middle" className="fill-ink-200 text-[10px] font-bold">N</text>
      </g>
      <g transform={`translate(20,${h - 20})`}>
        <line x1={0} y1={0} x2={scale * k} y2={0} stroke="#e2e8f0" strokeWidth={2} />
        <line x1={0} y1={-5} x2={0} y2={5} stroke="#e2e8f0" strokeWidth={2} />
        <line x1={scale * k} y1={-5} x2={scale * k} y2={5} stroke="#e2e8f0" strokeWidth={2} />
        <text x={(scale * k) / 2} y={-8} textAnchor="middle" className="fill-ink-200 text-[11px] font-bold">{scale >= 1000 ? `${scale / 1000} km` : `${scale} m`}</text>
      </g>
    </svg>
  );
}

function Label({ x, y, text, colour, strong }: { x: number; y: number; text: string; colour: string; strong?: boolean }) {
  const wpx = text.length * 6.6 + 12;
  return (
    <g transform={`translate(${x},${y})`}>
      <rect x={-wpx / 2} y={-9} width={wpx} height={16} rx={4} fill="#0b1a2b" fillOpacity={0.85} stroke={colour} strokeOpacity={strong ? 1 : 0.5} />
      <text y={3} textAnchor="middle" className="text-[10px] font-bold" fill={colour}>{text}</text>
    </g>
  );
}
