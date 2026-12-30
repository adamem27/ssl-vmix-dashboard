// The output page: /gfx/output?ch=program. A transparent 1920×1080 page for a vMix Browser input, OBS or a key & fill
// card. It keeps what is on air through a lost connection or a restart of the dashboard, and never plays an In again
// for a graphic that was already on air when it (re)connected.
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/archivo/wdth.css';
import { Stage } from './stage';
import type { ChannelView } from './types';

const q = new URLSearchParams(location.search);
const channel = (q.get('ch') || 'program').replace(/[^\w-]/g, '');
const debug = q.get('debug') === '1';
const stageEl = document.getElementById('stage') as HTMLDivElement;
const statusEl = document.getElementById('status') as HTMLDivElement;
const bg = q.get('bg');
if (bg === 'checker') document.body.classList.add('checker');
else if (bg) document.body.style.background = /^[0-9a-f]{3,8}$/i.test(bg) ? `#${bg}` : bg;

let size = { w: 1920, h: 1080 };
function layout() {
  stageEl.style.width = `${size.w}px`; stageEl.style.height = `${size.h}px`;
  const k = Math.min(innerWidth / size.w, innerHeight / size.h) || 1;
  stageEl.style.transform = `scale(${k})`;
}
addEventListener('resize', layout);
layout();

const stage = new Stage(stageEl);
/** a monitor of the dashboard or a window opened to look: not counted as an output in use */
const test = /[?&](monitor|debug)=1/.test(location.search) ? '&test=1' : '';
const fonts = new Set<string>();
function loadFonts(list: { family: string; url: string; weight?: string }[]) {
  for (const f of list) {
    if (fonts.has(f.url)) continue;
    fonts.add(f.url);
    try { const ff = new FontFace(f.family, `url(${f.url})`, f.weight ? { weight: f.weight } : {}); document.fonts.add(ff); void ff.load(); } catch { /* a font that cannot load: the next one in the list is used */ }
  }
}

const KEY = `gfx-view-${channel}`;
function show(v: ChannelView & { fonts?: { family: string; url: string; weight?: string }[] }) {
  if (v.fonts) loadFonts(v.fonts);
  if (v.width && v.height && (v.width !== size.w || v.height !== size.h)) { size = { w: v.width, h: v.height }; layout(); }
  stage.apply(v.off ? { ...v, layers: [] } : v);
  try { localStorage.setItem(KEY, JSON.stringify({ ...v, savedAt: Date.now() })); } catch { /* storage full or off */ }
}
function status(t: string) { statusEl.textContent = t; statusEl.style.display = debug && t ? 'block' : 'none'; }

// what was on air before this page was (re)loaded, until the server answers: vMix reloading a Browser input never blanks the graphics
try {
  const kept = JSON.parse(localStorage.getItem(KEY) ?? 'null');
  if (kept && Date.now() - kept.savedAt < 6 * 3600_000) { const age = Date.now() - kept.savedAt; show({ ...kept, now: kept.now + age }); }
} catch { /* nothing kept */ }

// A WebSocket: a browser opens only six ordinary connections to one address, too few for many languages in one vMix.
// Where none gets through (some proxies), an event stream after two tries.
let close: () => void = () => undefined, lastMsg = Date.now(), retry = 1000, failed = 0, timer = 0;
function got(data: string) {
  lastMsg = Date.now(); retry = 1000; failed = 0; status('');
  try {
    const m = JSON.parse(data);
    if (typeof m === 'number' || m.ping) stage.setServerTime(typeof m === 'number' ? m : m.ping); // the clocks stay right for days
    else show(m);
  } catch { /* a broken message: the next one comes */ }
}
function connect() {
  clearTimeout(timer);
  close();
  let done = false;
  const lost = () => { if (done) return; done = true; close(); failed++; status('Reconnecting…'); timer = window.setTimeout(connect, retry); retry = Math.min(retry * 2, 10_000); };
  const ch = encodeURIComponent(channel);
  if (failed < 2 || failed % 2) {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/gfx/api/ws?ch=${ch}${test}`);
    close = () => { done = true; ws.close(); };
    ws.onmessage = (m) => got(String(m.data));
    ws.onclose = lost; ws.onerror = lost;
  } else {
    const es = new EventSource(`/gfx/api/stream?ch=${ch}${test}`);
    close = () => { done = true; es.close(); };
    for (const t of ['view', 'ping']) es.addEventListener(t, (m) => got((m as MessageEvent).data));
    es.onerror = lost;
  }
}
connect();
// a connection that went quiet (sleeping network, a proxy) is opened again; the server pings every 10 s
setInterval(() => { if (Date.now() - lastMsg > 25_000) { status('Reconnecting…'); lastMsg = Date.now(); connect(); } }, 5000);
