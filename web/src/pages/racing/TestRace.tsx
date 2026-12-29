// A test race: the start line, buoys and gates are laid on the map by hand, the boats sail it by themselves. To show a client
// what a race looks like at a venue, or to try the 3D and the graphics before anybody is there.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import { Button, cx, ErrorBox, Field, Loading } from '../../components/ui';
import { Icon, PageHead, Seg } from '../../components/kit';
import { eventPath } from './Events';
import { LatLon, Overview, setupPath, TestCourse, TestPoint, useAct, useOverview } from './data';
import { handle, km, Lib, LibreMap, LibreMarker, MapBox, toLL, toXY } from './raceMap';

type XY = { x: number; y: number };
const SHAPES = [['upwind', 'Windward-leeward'], ['triangle', 'Triangle'], ['coastal', 'Round the buoys']] as const;
type Shape = (typeof SHAPES)[number][0];
/** A ready-made course laid to the wind: u metres upwind and c metres to the right of the middle of its start line, for a leg of L metres. */
function lay(shape: Shape, o: LatLon, wind: number, L: number, keep: Pick<TestCourse, 'laps' | 'windFrom' | 'windKn'>): TestCourse {
  const w = (wind * Math.PI) / 180, at = (u: number, c: number) => { const p = toLL({ x: u * Math.sin(w) + c * Math.cos(w), y: u * Math.cos(w) - c * Math.sin(w) }, o); return { lat: Math.round(p.lat * 1e6) / 1e6, lon: Math.round(p.lon * 1e6) / 1e6 }; };
  const half = Math.min(110, Math.max(60, L * 0.09)), mark = (n: number, u: number, c: number): TestPoint => ({ kind: 'mark', name: `Mark ${n}`, a: at(u * L, c * L), b: null, side: 'port' });
  const points: TestPoint[] = shape === 'upwind' ? [mark(1, 1, 0), { kind: 'gate', name: 'Gate', a: at(0.16 * L, -40), b: at(0.16 * L, 40), side: null }] : shape === 'triangle' ? [mark(1, 1, 0), mark(2, 0.5, -0.55), mark(3, 0.12, 0.08)] : [mark(1, 1, 0.1), mark(2, 0.85, -0.7), mark(3, 0.15, -0.8), mark(4, -0.3, -0.25)];
  return { start: [at(0, -half), at(0, half)], points, finish: null, ...keep };
}
const mid = (a: LatLon, b: LatLon | null): LatLon => (b ? { lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2 } : a);
const stops = (c: TestCourse) => [mid(...c.start), ...Array.from({ length: c.laps }, () => c.points.map((p) => mid(p.a, p.b))).flat(), mid(...(c.finish ?? c.start))];
/** Length on the water and about how long it takes: zigzags into and down the wind count. */
function reckon(c: TestCourse) {
  const s = stops(c), at = (a: number) => { const P = [[0, 0.75 * Math.cos(0.733)], [42, 0.75], [90, 1.03], [144, 1], [180, Math.cos(0.628)]], i = Math.max(1, P.findIndex((p) => a <= p[0])); return P[i - 1][1] + ((P[i][1] - P[i - 1][1]) * (a - P[i - 1][0])) / (P[i][0] - P[i - 1][0]); };
  let m = 0, sec = 0; for (let i = 1; i < s.length; i++) { const d = toXY(s[i], s[i - 1]), l = Math.hypot(d.x, d.y), b = (Math.atan2(d.x, d.y) * 180) / Math.PI, a = Math.abs(((b - c.windFrom + 540) % 360 + 360) % 360 - 180); m += l; sec += l / (10.2 * 0.514444 * at(a) * ((1 - Math.exp(-c.windKn / 7)) / 0.8439)) + 12; }
  return { m, min: Math.max(1, Math.round(sec / 60)) };
}
const WINDS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

export function TestRacePage() {
  const { eventId } = useParams(), q = useOverview(eventId);
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorBox error={q.error} onRetry={() => q.refetch()} />;
  return <Editor key={q.data.event.id} ov={q.data} />;
}

function Editor({ ov }: { ov: Overview }) {
  const act = useAct(), nav = useNavigate(), e = ov.event, area = e.area, set = ov.marks.find((m) => m.lat != null && m.lon != null && !m.name.startsWith('SIM '));
  const [c, setC] = useState<TestCourse | null>(e.testCourse ?? null), [shape, setShape] = useState<Shape>('upwind'), [pick, setPick] = useState<number | null>(null);
  const [group, setGroup] = useState(''), [boats, setBoats] = useState(6), [busy, setBusy] = useState<'live' | 'ready' | null>(null);
  const kit = useRef<{ map: LibreMap; lib: Lib } | null>(null), [mapOn, setMapOn] = useState(false), pins = useRef(new Map<string, LibreMarker>()), last = useRef(c); last.current = c;
  const groups = ov.stages.flatMap((s) => s.groups.filter((g) => g.teams.length > 1).map((g) => ({ id: g.id, label: `${s.name} · ${g.name}`, n: g.teams.length })));
  const change = (f: (c: TestCourse) => TestCourse) => setC((x) => x && f(x)), sum = useMemo(() => c && reckon(c), [c]);

  // the course is kept with the event, so the same demonstration is there tomorrow
  const first = useRef(true); useEffect(() => { if (first.current) { first.current = false; return; } if (!c) return; const t = setTimeout(() => void api.put(`/api/racing/events/${e.id}/test-course`, c).catch(() => {}), 900); return () => clearTimeout(t); }, [c, e.id]);

  const fit = () => { const g = kit.current; if (!g || !last.current) return; const b = new g.lib.LngLatBounds(); for (const p of [...last.current.start, ...last.current.points.flatMap((x) => (x.b ? [x.a, x.b] : [x.a])), ...(last.current.finish ?? [])]) b.extend([p.lon, p.lat]); g.map.fitBounds(b, { padding: { top: 70, bottom: 60, left: 90, right: 60 }, maxZoom: 16, duration: 500 }); };
  const put = (k: Shape) => {
    const g = kit.current?.map; if (!g) return; const b = g.getBounds(), m = g.getCenter(), high = toXY({ lat: b.getNorth(), lon: b.getEast() }, { lat: b.getSouth(), lon: b.getWest() }), L = Math.round(Math.min(1200, Math.max(300, Math.min(high.y, Math.abs(high.x)) * 0.4)) / 50) * 50;
    const keep = { laps: c?.laps ?? 1, windFrom: c?.windFrom ?? 0, windKn: c?.windKn ?? 12 }, w = (keep.windFrom * Math.PI) / 180, o = toLL({ x: -Math.sin(w) * L * 0.5, y: -Math.cos(w) * L * 0.5 }, { lat: m.lat, lon: m.lng });
    setShape(k); setPick(null); setC(last.current = lay(k, o, keep.windFrom, L, keep)); fit();
  };
  const add = (kind: 'mark' | 'gate') => {
    const g = kit.current?.map; if (!g || !c) return; const m = g.getCenter(), o = { lat: m.lat, lon: m.lng }, n = c.points.filter((p) => p.kind === kind).length + 1;
    change((x) => ({ ...x, points: [...x.points, kind === 'mark' ? { kind, name: `Mark ${n}`, a: o, b: null, side: null } : { kind, name: n > 1 ? `Gate ${n}` : 'Gate', a: toLL({ x: -40, y: 0 }, o), b: toLL({ x: 40, y: 0 }, o), side: null }] })); setPick(c.points.length);
  };

  // the handles follow the course; while one is dragged only the lines are drawn again
  useEffect(() => {
    const k = kit.current; if (!k || !mapOn) return;
    const want = new Map<string, { p: LatLon; cls: string; html: string; title: string; drag: (p: LatLon) => void }>();
    if (c) {
      const line = (key: 'start' | 'finish', l: [LatLon, LatLon], names: [string, string]) => l.forEach((p, i) => want.set(`${key}${i}`, { p, title: `${names[i]}: drag it`, cls: 'tr-pin', html: i ? '<b class="boat"></b>' : `<b class="pin"></b>`, drag: (q) => change((x) => { const n = [...(x[key] ?? x.start)] as [LatLon, LatLon]; n[i] = q; return { ...x, [key]: n }; }) }));
      line('start', c.start, ['Pin end of the start line', 'Committee boat']);
      if (c.finish) line('finish', c.finish, ['Finish, pin end', 'Finish, boat']);
      want.set('all', { p: mid(...c.start), title: 'Move the whole course', cls: 'tr-all', html: 'START', drag: (q) => change((x) => { const o = mid(...x.start), d = toXY(q, o), mv = (p: LatLon) => { const a = toXY(p, o); return toLL({ x: a.x + d.x, y: a.y + d.y }, o); }; return { ...x, start: x.start.map(mv) as [LatLon, LatLon], finish: x.finish && (x.finish.map(mv) as [LatLon, LatLon]), points: x.points.map((p) => ({ ...p, a: mv(p.a), b: p.b && mv(p.b) })) }; }) });
      c.points.forEach((p, i) => (p.b ? (['a', 'b'] as const) : (['a'] as const)).forEach((s) => want.set(`p${i}${s}`, { p: p[s]!, title: `${p.name}: drag it`, cls: `tr-buoy${pick === i ? ' on' : ''}`, html: `<b></b><i>${i + 1}</i>`, drag: (q) => change((x) => ({ ...x, points: x.points.map((y, j) => (j === i ? { ...y, [s]: q } : y)) })) })));
    }
    for (const [key, m] of pins.current) if (!want.has(key)) { m.remove(); pins.current.delete(key); }
    for (const [key, w] of want) {
      let m = pins.current.get(key);
      if (!m) { m = handle(k.lib, k.map, w.p, { className: w.cls, html: w.html, title: w.title, onDrag: () => {} }); m.on('drag', () => { const p = m!.getLngLat(); drags.current.get(key)?.({ lat: p.lat, lon: p.lng }); }); const i = /^p(\d+)/.exec(key); if (i) m.getElement().addEventListener('pointerdown', () => setPick(Number(i[1]))); pins.current.set(key, m); }
      drags.current.set(key, w.drag); const at = m.getLngLat(); if (Math.abs(at.lat - w.p.lat) + Math.abs(at.lng - w.p.lon) > 1e-9) m.setLngLat([w.p.lon, w.p.lat]);
      const el = m.getElement(); el.classList.toggle('on', w.cls.endsWith(' on')); if (el.innerHTML !== w.html) el.innerHTML = w.html; el.title = w.title;
    }
    const src = (id: string) => k.map.getSource(id) as unknown as { setData: (d: unknown) => void }, seg = (a: LatLon, b: LatLon, t: string) => ({ type: 'Feature', properties: { t }, geometry: { type: 'LineString', coordinates: [[a.lon, a.lat], [b.lon, b.lat]] } });
    const way = c ? stops({ ...c, laps: 1 }) : []; src('course').setData({ type: 'FeatureCollection', features: c ? [...way.slice(1).map((p, i) => seg(way[i], p, 'way')), seg(...c.start, 'line'), ...(c.finish ? [seg(...c.finish, 'line')] : []), ...c.points.filter((p) => p.b).map((p) => seg(p.a, p.b!, 'gate'))] : [] });
  }, [c, mapOn, pick]); // eslint-disable-line react-hooks/exhaustive-deps
  const drags = useRef(new Map<string, (p: LatLon) => void>());

  const go = async (how: 'live' | 'ready') => {
    if (!c) return; setBusy(how);
    const r = (await act(() => api.post(`/api/racing/events/${e.id}/test-race`, { course: c, fleetId: group || null, boats, how, startInS: 60 }), how === 'live' ? 'The boats start in 1 minute.' : 'The test race is ready to play.')) as { id: number } | undefined;
    setBusy(null); if (r) nav(`/racing/race/${r.id}`);
  };
  const point = (i: number, v: Partial<TestPoint>) => change((x) => ({ ...x, points: x.points.map((p, j) => (j === i ? { ...p, ...v } : p)) })), swap = (i: number, j: number) => { change((x) => { const l = [...x.points]; [l[i], l[j]] = [l[j], l[i]]; return { ...x, points: l }; }); setPick(j); };

  return (
    <div className="space-y-4">
      <PageHead title="Test race" sub={<><Link to={eventPath(e)} className="hover:text-ink-100 hover:underline">{e.name}</Link> · boats sail your course by themselves, without trackers and without results</>} actions={c && sum && <>
        <span className="text-sm tabular-nums text-ink-400" title="From buoy to buoy">{km(sum.m)}, about {sum.min} min</span>
        <Button className="!h-8 !py-0" busy={busy === 'live'} disabled={!!busy || c.windKn < 4} title="The boats start in 1 minute, like on a race day" onClick={() => void go('live')}>Sail it live</Button>
        <Button variant="primary" className="!h-8 !py-0" busy={busy === 'ready'} disabled={!!busy || c.windKn < 4} title="The whole race at once, to play, pause and wind back" onClick={() => void go('ready')}>Have it ready</Button>
      </>} />
      {!area && <p className="flex flex-wrap items-center gap-3 rounded-lg border border-ink-700 bg-ink-900 px-4 py-2.5 text-sm text-ink-300"><span className="flex-1">The 3D shows open sea until the race area of this event is marked.</span><Button size="sm" onClick={() => nav(setupPath(e.id, 'event'))}>Mark the area</Button></p>}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <MapBox className="h-[60vh] min-h-96 lg:h-[calc(100vh-11rem)]" start={area ? { box: area } : { center: c ? mid(...c.start) : set ? { lat: set.lat!, lon: set.lon! } : { lat: 50, lon: 10 }, zoom: c || set ? 13 : 3 }} ready={(map, lib) => {
          kit.current = { map, lib }; map.addSource('course', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
          if (area) { map.addSource('area', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[area.w, area.s], [area.e, area.s], [area.e, area.n], [area.w, area.n], [area.w, area.s]] } } }); map.addLayer({ id: 'area', type: 'line', source: 'area', paint: { 'line-color': '#4B0A20', 'line-width': 1.5, 'line-dasharray': [4, 3], 'line-opacity': 0.7 } }); }
          map.addLayer({ id: 'way', type: 'line', source: 'course', filter: ['==', ['get', 't'], 'way'], paint: { 'line-color': '#4B0A20', 'line-width': 2, 'line-dasharray': [2, 2] } }); map.addLayer({ id: 'line', type: 'line', source: 'course', filter: ['!=', ['get', 't'], 'way'], paint: { 'line-color': '#22040E', 'line-width': 3.5 } });
          if (last.current) fit(); setMapOn(true); return () => { setMapOn(false); pins.current.clear(); kit.current = null; };
        }}>
          {c && <div className="pointer-events-none absolute left-2 top-12 z-10 flex flex-col items-center rounded-md bg-ink-900/90 px-3 py-1.5 text-xs text-ink-100 shadow" title="The wind blows this way"><svg width="26" height="26" viewBox="0 0 24 24" style={{ transform: `rotate(${c.windFrom + 180}deg)` }}><path d="M12 2l6 9h-4v11h-4V11H6z" fill="currentColor" /></svg><span className="tabular-nums">{c.windFrom}° · {c.windKn} kn</span></div>}
          {!c && <div className="pointer-events-none absolute inset-x-0 bottom-12 z-10 flex justify-center"><Button variant="primary" className="pointer-events-auto shadow-lg" onClick={() => put('upwind')}>Lay a course here</Button></div>}
          {c && <button type="button" className="absolute bottom-24 right-2.5 z-10 grid h-8 w-8 place-items-center rounded-md border border-ink-600 bg-ink-900 text-ink-200 shadow hover:text-ink-50" title="Show the whole course" aria-label="Show the whole course" onClick={fit}><Icon name="map" size={16} /></button>}
        </MapBox>
        <div className="space-y-4">
          <section className="card space-y-3 p-4"><h3 className="font-semibold text-ink-50">Course</h3>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Lay a ready-made course in the middle of the map">{SHAPES.map(([k, t]) => <Seg key={k} on={!!c && shape === k} onClick={() => put(k)} title="Laid to the wind in the middle of the map">{t}</Seg>)}</div>
            {c ? <>
              <p className="text-xs text-ink-500">Drag the buoys and the ends of the lines on the map. START moves everything.</p>
              <ol className="space-y-1">{c.points.map((p, i) => (
                <li key={i} className={cx('rounded-md border px-2 py-1.5', pick === i ? 'border-accent-500 bg-accent-500/10' : 'border-ink-700')} onFocus={() => setPick(i)} onClick={() => setPick(i)}>
                  <div className="flex items-center gap-2"><span className="w-4 text-center text-xs tabular-nums text-ink-500">{i + 1}</span><input className="min-w-0 flex-1 bg-transparent text-sm text-ink-50 outline-none" aria-label={`Name of ${p.name}`} maxLength={30} value={p.name} onChange={(x) => point(i, { name: x.target.value })} />
                    <button type="button" aria-label="Earlier" disabled={!i} className="text-ink-500 hover:text-ink-50 disabled:opacity-30" onClick={(x) => { x.stopPropagation(); swap(i, i - 1); }}><Icon name="down" size={15} className="rotate-180" /></button><button type="button" aria-label="Later" disabled={i === c.points.length - 1} className="text-ink-500 hover:text-ink-50 disabled:opacity-30" onClick={(x) => { x.stopPropagation(); swap(i, i + 1); }}><Icon name="down" size={15} /></button>
                    <button type="button" aria-label={`Remove ${p.name}`} disabled={c.points.length < 2} className="text-ink-500 hover:text-red-300 disabled:opacity-30" onClick={(x) => { x.stopPropagation(); setPick(null); change((y) => ({ ...y, points: y.points.filter((_, j) => j !== i) })); }}><Icon name="close" size={15} /></button></div>
                  {pick === i && p.kind === 'mark' && <label className="mt-1.5 flex items-center gap-2 pl-6 text-xs text-ink-400">Left to<select className="input !h-7 !w-auto !py-0 !text-xs" value={p.side ?? ''} onChange={(x) => point(i, { side: (x.target.value || null) as TestPoint['side'] })}><option value="port">port</option><option value="starboard">starboard</option><option value="">the side of the turn</option></select></label>}
                </li>))}</ol>
              <div className="flex gap-2"><Button size="sm" disabled={c.points.length >= 12} onClick={() => add('mark')}><Icon name="plus" size={14} />Buoy</Button><Button size="sm" disabled={c.points.length >= 12} onClick={() => add('gate')}><Icon name="plus" size={14} />Gate</Button></div>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Finish"><select className="input" value={c.finish ? 'own' : ''} onChange={(x) => change((y) => { if (!x.target.value) return { ...y, finish: null }; const o = mid(...y.start), p = toXY(y.start[1], y.start[0]), l = Math.hypot(p.x, p.y) || 1; return { ...y, finish: [0, 1].map((k) => toLL({ x: (p.x / l) * (l / 2 + 50 + k * 90), y: (p.y / l) * (l / 2 + 50 + k * 90) }, o)) as [LatLon, LatLon] }; })}><option value="">at the start line</option><option value="own">a line of its own</option></select></Field>
                <Field label="Laps"><select className="input" value={c.laps} onChange={(x) => change((y) => ({ ...y, laps: Number(x.target.value) }))}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}</select></Field>
              </div>
            </> : <p className="text-sm text-ink-400">Move the map to the water, then lay a course. Every buoy can be moved afterwards.</p>}
          </section>
          {c && <section className="card space-y-3 p-4"><h3 className="font-semibold text-ink-50">Wind and boats</h3>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Wind from, °"><input className="input tabular-nums" type="number" min={0} max={359} value={c.windFrom} onChange={(x) => change((y) => ({ ...y, windFrom: ((Math.round(Number(x.target.value)) % 360) + 360) % 360 }))} /></Field>
              <Field label="Wind, kn"><input className="input tabular-nums" type="number" min={4} max={35} value={c.windKn} onChange={(x) => change((y) => ({ ...y, windKn: Math.max(0, Math.min(35, Math.round(Number(x.target.value)))) }))} /></Field>
            </div>
            <div className="flex flex-wrap gap-1">{WINDS.map((n, i) => <Seg key={n} on={c.windFrom === i * 45} onClick={() => change((y) => ({ ...y, windFrom: i * 45 }))}>{n}</Seg>)}</div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Teams"><select className="input" value={group} onChange={(x) => setGroup(x.target.value)}><option value="">{ov.teams.length ? 'of this event' : 'from the database'}</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}</select></Field>
              <Field label="Boats"><input className="input tabular-nums" type="number" min={2} max={20} disabled={!!group} value={group ? groups.find((g) => g.id === group)?.n ?? '' : boats} onChange={(x) => setBoats(Math.max(2, Math.min(20, Number(x.target.value) || 2)))} /></Field>
            </div>
            <p className="text-xs text-ink-500"><b className="font-medium text-ink-300">Have it ready</b>: the whole race at once, to play, pause and wind back. <b className="font-medium text-ink-300">Sail it live</b>: the boats start in 1 minute, like on a race day. Both are in the 3D under Events.</p>
          </section>}
        </div>
      </div>
    </div>
  );
}
