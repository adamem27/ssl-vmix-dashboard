// The map used to mark where an event is sailed and to lay the buoys of a test race. MapLibre comes with the page that needs it.
import { useEffect, useRef, useState } from 'react';
import type { Map as LibreMap, Marker as LibreMarker } from 'maplibre-gl';
import { api } from '../../api';
import { Button, cx } from '../../components/ui';
import { Icon } from '../../components/kit';
import type { Area, LatLon } from './data';

export type Lib = typeof import('maplibre-gl');
export type { LibreMap, LibreMarker };
const R = 6371008.8, RAD = Math.PI / 180;
/** metres east and north of a point, and back */
export const toXY = (p: LatLon, o: LatLon) => ({ x: (p.lon - o.lon) * RAD * Math.cos(o.lat * RAD) * R, y: (p.lat - o.lat) * RAD * R });
export const toLL = (q: { x: number; y: number }, o: LatLon): LatLon => ({ lat: o.lat + q.y / (RAD * R), lon: o.lon + q.x / (RAD * R * Math.cos(o.lat * RAD)) });
export const km = (m: number) => (m < 995 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);
export const middle = (a: Area): LatLon => ({ lat: (a.s + a.n) / 2, lon: (a.w + a.e) / 2 });
const TILES = { map: ['light', '© OpenStreetMap contributors'], sat: ['sat', 'Imagery © Esri'] } as const;

interface Found { name: string; lat: number; lon: number; box: [number, number, number, number] }

/** A map in a box, with a search for places and the satellite picture. `ready` gets it once; what it returns runs at the end. */
export function MapBox({ start, ready, className, children }: { start: { center: LatLon; zoom: number } | { box: Area }; ready: (map: LibreMap, lib: Lib) => void | (() => void); className?: string; children?: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null), map = useRef<LibreMap | null>(null), [look, setLook] = useState<'map' | 'sat'>('map'), [fail, setFail] = useState('');
  const [q, setQ] = useState(''), [found, setFound] = useState<Found[] | null>(null), [note, setNote] = useState('');
  useEffect(() => {
    let end: void | (() => void), off = false;
    void Promise.all([import('maplibre-gl'), import('maplibre-gl/dist/maplibre-gl.css')]).then(([m]) => {
      if (off || !box.current) return;
      const lib = ((m as unknown as { default?: Lib }).default ?? m) as Lib;
      const style = { version: 8 as const, sources: Object.fromEntries(Object.entries(TILES).map(([k, [s, a]]) => [k, { type: 'raster' as const, tiles: [`${location.origin}/tiles/${s}/{z}/{x}/{y}.png`], tileSize: 256, maxzoom: 19, attribution: a }])), layers: Object.keys(TILES).map((k) => ({ id: k, type: 'raster' as const, source: k, layout: { visibility: (k === 'map' ? 'visible' : 'none') as 'visible' | 'none' } })) };
      const g = map.current = new lib.Map({ container: box.current, style, dragRotate: false, pitchWithRotate: false, attributionControl: { compact: false }, ...('box' in start ? { bounds: [start.box.w, start.box.s, start.box.e, start.box.n] as [number, number, number, number], fitBoundsOptions: { padding: { top: 62, bottom: 40, left: 30, right: 30 } } } : { center: [start.center.lon, start.center.lat] as [number, number], zoom: start.zoom }) });
      g.touchZoomRotate.disableRotation(); g.addControl(new lib.NavigationControl({ showCompass: false }), 'bottom-right'); g.addControl(new lib.ScaleControl({}), 'bottom-left');
      g.once('load', () => { if (!off) end = ready(g, lib); });
    }).catch(() => setFail('The map does not open on this computer.'));
    return () => { off = true; end?.(); map.current?.remove(); map.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const show = (k: 'map' | 'sat') => { setLook(k); for (const x of Object.keys(TILES)) map.current?.setLayoutProperty(x, 'visibility', x === k ? 'visible' : 'none'); };
  const search = async () => {
    if (q.trim().length < 2) return; setNote('Searching…'); setFound(null);
    try { const r = await api.get<Found[]>(`/api/racing/find-place?q=${encodeURIComponent(q)}`); setNote(r.length ? '' : 'Nothing found.'); if (r.length === 1) go(r[0]); else setFound(r); } catch (e) { setNote((e as Error).message); }
  };
  const go = (f: Found) => { setFound(null); setNote(''); map.current?.fitBounds(f.box, { padding: 20, maxZoom: 14, duration: 900 }); };
  return (
    <div className={cx('relative overflow-hidden rounded-lg border border-ink-700 bg-ink-800', className)}>
      <div ref={box} className="h-full w-full" />
      {fail && <p className="absolute inset-0 grid place-items-center text-sm text-ink-400">{fail}</p>}
      <div className="absolute left-2 top-2 z-10 w-64 max-w-[60%]">
        <div className="flex rounded-md border border-ink-600 bg-ink-900 shadow"><input className="h-8 min-w-0 flex-1 bg-transparent px-2.5 text-sm text-ink-50 outline-none placeholder:text-ink-500" aria-label="Find a place" placeholder="Find a place" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void search(); } if (e.key === 'Escape' && found) { e.stopPropagation(); setFound(null); } }} />
          <button type="button" aria-label="Search" className="px-2 text-ink-400 hover:text-ink-50" onClick={() => void search()}><Icon name="search" size={15} /></button></div>
        {note && <p role="status" className="mt-1 rounded-md bg-ink-900 px-2.5 py-1 text-xs text-ink-300 shadow">{note}</p>}
        {found && found.length > 0 && <ul className="mt-1 max-h-52 overflow-y-auto rounded-md border border-ink-600 bg-ink-900 shadow">{found.map((f, i) => <li key={i}><button type="button" className="block w-full px-2.5 py-1.5 text-left text-xs text-ink-200 hover:bg-ink-800" onClick={() => go(f)}>{f.name}</button></li>)}</ul>}
      </div>
      <div className="absolute right-2 top-2 z-10 flex rounded-md border border-ink-600 bg-ink-900 p-0.5 text-xs shadow">{([['map', 'Map'], ['sat', 'Satellite']] as const).map(([k, t]) => <button key={k} type="button" aria-pressed={look === k} className={cx('rounded px-2 py-1', look === k ? 'bg-ink-700 text-ink-50' : 'text-ink-400 hover:text-ink-100')} onClick={() => show(k)}>{t}</button>)}</div>
      {children}
    </div>
  );
}

/** A handle on the map that can be dragged. */
export function handle(lib: Lib, map: LibreMap, at: LatLon, o: { className: string; html?: string; title?: string; onDrag: (p: LatLon) => void; onEnd?: () => void; anchor?: 'center' }) {
  const el = document.createElement('div'); el.className = o.className; el.innerHTML = o.html ?? ''; if (o.title) el.title = o.title;
  const m = new lib.Marker({ element: el, draggable: true }).setLngLat([at.lon, at.lat]).addTo(map);
  m.on('drag', () => { const p = m.getLngLat(); o.onDrag({ lat: p.lat, lon: p.lng }); }); if (o.onEnd) m.on('dragend', o.onEnd);
  return m;
}

const HANDLE = 'h-4 w-4 rounded-sm border-2 border-white bg-[#4B0A20] shadow cursor-pointer';
const ring = (a: Area) => [[a.w, a.s], [a.e, a.s], [a.e, a.n], [a.w, a.n], [a.w, a.s]];
const LIMIT = 30_000;
const size = (a: Area) => toXY({ lat: a.n, lon: a.e }, { lat: a.s, lon: a.w });

/** Marks the race area: a rectangle with corners to pull and a middle to move it by. */
export function AreaMap({ value, onChange, near, className = 'h-72' }: { value: Area | null; onChange: (a: Area | null) => void; /** where to open when nothing is marked yet */ near?: LatLon | null; className?: string }) {
  const cur = useRef(value), kit = useRef<{ map: LibreMap; lib: Lib } | null>(null), pins = useRef<LibreMarker[]>([]), say = useRef(onChange); say.current = onChange;
  const draw = () => {
    const k = kit.current; if (!k) return; const a = cur.current, src = k.map.getSource('area') as { setData?: (d: unknown) => void } | undefined;
    src?.setData?.({ type: 'FeatureCollection', features: a ? [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring(a)] } }] : [] });
    const at = a ? [[a.w, a.n], [a.e, a.n], [a.e, a.s], [a.w, a.s], [(a.w + a.e) / 2, (a.s + a.n) / 2]] : []; pins.current.forEach((p, i) => p.setLngLat(at[i] as [number, number]));
  };
  const put = (a: Area) => { const r = (x: number) => Math.round(x * 1e5) / 1e5; cur.current = { w: r(a.w), s: r(a.s), e: r(a.e), n: r(a.n) }; draw(); say.current(cur.current); };
  const pinsOn = () => {
    const k = kit.current; if (!k || !cur.current || pins.current.length) return;
    pins.current = [0, 1, 2, 3, 4].map((i) => handle(k.lib, k.map, middle(cur.current!), i === 4
      ? { className: 'grid h-7 w-7 place-items-center rounded-full border-2 border-white bg-[#4B0A20] text-white shadow cursor-move', html: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/></svg>', title: 'Move the area', onDrag: (p) => { const a = cur.current!, m = middle(a); put({ w: a.w + p.lon - m.lon, e: a.e + p.lon - m.lon, s: a.s + p.lat - m.lat, n: a.n + p.lat - m.lat }); } }
      : { className: HANDLE, title: 'Pull the corner', onDrag: (p) => { // never turned inside out, never bigger than the 3D can make
        const a = { ...cur.current! }, west = i === 0 || i === 3, north = i < 2, c = { lat: north ? a.s : a.n, lon: west ? a.e : a.w }, d = toXY(p, c), lim = (v: number, up: boolean) => (up ? Math.min(LIMIT, Math.max(300, v)) : Math.max(-LIMIT, Math.min(-300, v))), q = toLL({ x: lim(d.x, !west), y: lim(d.y, north) }, c);
        if (west) a.w = q.lon; else a.e = q.lon; if (north) a.n = q.lat; else a.s = q.lat; put(a);
      } }));
    draw();
  };
  const mark = () => {
    const k = kit.current; if (!k) return; const b = k.map.getBounds(), c = { lat: k.map.getCenter().lat, lon: k.map.getCenter().lng }, d = toXY({ lat: b.getNorth(), lon: b.getEast() }, { lat: b.getSouth(), lon: b.getWest() });
    const x = Math.min(LIMIT * 0.98, Math.max(600, Math.abs(d.x) * 0.55)) / 2, y = Math.min(LIMIT * 0.98, Math.max(600, d.y * 0.55)) / 2, lo = toLL({ x: -x, y: -y }, c), hi = toLL({ x, y }, c); put({ w: lo.lon, s: lo.lat, e: hi.lon, n: hi.lat }); pinsOn();
  };
  const clear = () => { cur.current = null; for (const p of pins.current) p.remove(); pins.current = []; draw(); say.current(null); };
  const d = value && size(value);
  return (
    <div>
      <MapBox className={className} start={value ? { box: value } : { center: near ?? { lat: 50, lon: 10 }, zoom: near ? 10 : 3 }} ready={(map, lib) => {
        kit.current = { map, lib };
        map.addSource('area', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        map.addLayer({ id: 'area-fill', type: 'fill', source: 'area', paint: { 'fill-color': '#4B0A20', 'fill-opacity': 0.14 } }); map.addLayer({ id: 'area-line', type: 'line', source: 'area', paint: { 'line-color': '#4B0A20', 'line-width': 2.5 } });
        pinsOn(); draw(); return () => { pins.current = []; kit.current = null; };
      }}>
        {!value && <div className="pointer-events-none absolute inset-x-0 bottom-12 z-10 flex justify-center"><Button type="button" variant="primary" className="pointer-events-auto shadow-lg" onClick={mark}>Mark the area here</Button></div>}
      </MapBox>
      <div className="mt-1.5 flex min-h-6 items-center gap-3 text-xs text-ink-400">{d ? <><span className="tabular-nums">{km(Math.abs(d.x))} × {km(d.y)}</span><button type="button" className="text-ink-300 underline-offset-2 hover:text-ink-50 hover:underline" onClick={clear}>Remove</button></> : <span>Find the place, zoom in on the water, then mark the area.</span>}</div>
    </div>
  );
}
