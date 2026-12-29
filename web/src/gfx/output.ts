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
const fonts = new Set<string>();
function loadFonts(list: { family: string; url: string }[]) {
  for (const f of list) {
    if (fonts.has(f.url)) continue;
    fonts.add(f.url);
    try { const ff = new FontFace(f.family, `url(${f.url})`); document.fonts.add(ff); void ff.load(); } catch { /* a font that cannot load: the next one in the list is used */ }
  }
}

const KEY = `gfx-view-${channel}`;
function show(v: ChannelView & { fonts?: { family: string; url: string }[] }) {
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

let es: EventSource | null = null, lastMsg = Date.now(), retry = 1000;
function connect() {
  es?.close();
  es = new EventSource(`/gfx/api/stream?ch=${encodeURIComponent(channel)}`);
  es.addEventListener('view', (m) => { lastMsg = Date.now(); retry = 1000; status(''); try { show(JSON.parse((m as MessageEvent).data)); } catch { /* a broken message: the next one comes */ } });
  es.addEventListener('ping', () => { lastMsg = Date.now(); });
  es.addEventListener('reload', () => location.reload());
  es.onerror = () => { status('Reconnecting…'); es?.close(); es = null; setTimeout(connect, retry); retry = Math.min(retry * 2, 10_000); };
}
connect();
// a connection that went quiet (sleeping network, a proxy) is opened again; the server pings every 10 s
setInterval(() => { if (Date.now() - lastMsg > 25_000) { status('Reconnecting…'); lastMsg = Date.now(); connect(); } }, 5000);
