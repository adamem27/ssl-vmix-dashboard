// Trackers through the cloud. Trackers need an address on the internet that never changes; the dashboard that runs the
// show stands in a studio that has none. So a second dashboard on a small server receives them, and this one connects
// OUT to it (nothing to open in the studio's router) and takes every message, in order:
//   studio → GET wss://<cloud>/relay/v1?since=<number of the last message it has>   (the cloud dashboard's password)
//   cloud  → {type:'hello', log, last} · {type:'messages', list:[[number, receivedAt, remote, raw], …]} · {type:'beat', last}
//   studio → {type:'command', imei, text}   a tracker profile set in the studio
//   studio → {type:'setup', tables} · {type:'picture', …}   the races, when the cloud is the studio's copy (copy.ts)
// The cloud keeps the messages (trk_raw), so after a break in the internet the studio asks from where it stopped.
import { randomUUID } from 'node:crypto';
import type http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { getSetting, setSetting, type DB } from '../../db/db.js';
import { badRequest } from '../errors.js';
import { passwordOk } from '../mirror.js';
import { parseMessage, type TrackMessage } from './parser.js';
import { applyPicture, applyTables, Changes, nextPicture, picturesHere } from './copy.js';
import type { AssetCtx } from '../assets.js';

/** marks the messages that came this way: they are not passed on again, or two dashboards would feed each other forever */
const REMOTE = 'cloud';
const BATCH = 500;
/** a studio that connects for the first time gets this much of what the trackers sent before */
const FIRST_MS = 2 * 3600_000;
const SILENT_MS = 10_000;
/** the only command passed on: the tracker's reporting profile (profile.ts) */
const COMMAND = /^AT\+GTFRI=[\x20-\x23\x25-\x7e]{1,200}\$$/;

// ---------- the cloud's side ----------

interface CloudOptions {
  password: string;
  command: (imei: string, text: string) => void;
  /** this dashboard is the studio's copy (STUDIO_COPY=1): its races are replaced by the studio's; called after each change */
  copy?: (() => void) | null;
  everyMs?: number;
}
/** Another dashboard may take over the copy only when the one that fed it has been away this long. */
const OWNER_AWAY_MS = 30_000;

export function attachRelay(server: http.Server, ctx: AssetCtx, o: CloudOptions) {
  const { db } = ctx, { password, command } = o;
  const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024 });
  /** the studio dashboard whose races these are: two (the main one and a spare) would overwrite each other's changes */
  let owner = { id: '', ws: null as WebSocket | null, at: 0 };
  const mine = (id: string, ws: WebSocket) => {
    if (owner.id !== id && owner.id && (owner.ws || Date.now() - owner.at < OWNER_AWAY_MS)) return false;
    owner = { id, ws, at: Date.now() };
    return true;
  };
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname !== '/relay/v1') return;
    const no = (s: string) => { socket.write(`HTTP/1.1 ${s}\r\nConnection: close\r\n\r\n`); socket.destroy(); };
    // tracks are not given to just anybody: a dashboard on the internet without a password passes nothing on
    if (!password) return no('403 Forbidden');
    if (!passwordOk(req.headers.authorization, password)) return no('401 Unauthorized');
    wss.handleUpgrade(req, socket, head, (ws) => serve(ws, url));
  });
  const next = db.prepare(`SELECT id, received_at AS at, remote, message FROM trk_raw WHERE id > ? ORDER BY id LIMIT ${BATCH}`);
  function serve(ws: WebSocket, url: URL) {
    let log = getSetting(db, 'racing.relayLog');
    if (!log) setSetting(db, 'racing.relayLog', (log = randomUUID())); // another database counts its messages from 1 again
    const last = (db.prepare('SELECT MAX(id) AS m FROM trk_raw').get() as { m: number | null }).m ?? 0;
    const since = Number(url.searchParams.get('since') ?? NaN);
    let at = url.searchParams.get('log') === log && Number.isInteger(since) && since >= 0 && since <= last ? since
      : ((db.prepare('SELECT MIN(id) AS m FROM trk_raw WHERE received_at > ?').get(Date.now() - FIRST_MS) as { m: number | null }).m ?? last + 1) - 1;
    let beatAt = 0;
    const send = (m: unknown) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); };
    send({ type: 'hello', log, last, copy: !!o.copy, ...(o.copy && { pictures: picturesHere(db) }) });
    const studio = url.searchParams.get('id') ?? '';
    const timer = setInterval(() => {
      if (ws.bufferedAmount > 1_000_000) return; // a slow line: wait until it has taken what was sent
      const rows = next.all(at) as { id: number; at: number; remote: string | null; message: string }[];
      if (rows.length) {
        at = rows[rows.length - 1].id;
        const list = rows.filter((r) => !r.remote?.startsWith(REMOTE)).map((r) => [r.id, r.at, r.remote ?? '', r.message]);
        send({ type: 'messages', list, upTo: at });
      }
      if (Date.now() - beatAt > 2000) { beatAt = Date.now(); send({ type: 'beat', now: beatAt }); }
    }, o.everyMs ?? 200);
    ws.on('message', (buf) => {
      try {
        const m = JSON.parse(String(buf));
        if (m.type === 'command' && /^\d{10,20}$/.test(m.imei) && COMMAND.test(m.text)) command(m.imei, m.text);
        else if ((m.type === 'setup' || m.type === 'picture') && o.copy) {
          if (!mine(studio, ws)) return send({ type: 'setup', error: 'another dashboard sends its races there' });
          if (m.type === 'picture') return applyPicture(ctx, m);
          try { applyTables(db, m.tables); o.copy(); send({ type: 'setup', error: '' }); } catch (e) { send({ type: 'setup', error: (e as Error).message }); }
        }
      } catch { /* not ours */ }
    });
    ws.on('error', () => ws.terminate());
    ws.on('close', () => { clearInterval(timer); if (owner.ws === ws) owner = { id: owner.id, ws: null, at: Date.now() }; });
  }
  return wss;
}

// ---------- the studio's side ----------

interface Kept { on: boolean; url: string; password: string }
export interface RelayStatus { on: boolean; url: string; hasPassword: boolean; state: 'off' | 'connecting' | 'connected' | 'error'; error: string; messages: number; lastAt: number | null;
  /** the races there: null = that dashboard is not a copy of this one; else when they were last sent, or why not */
  copy: { at: number | null; error: string } | null }
interface RelayOptions {
  /** where the teams' flags are, for the copy in the cloud */
  assetsDir?: string;
  /** stores one message as if the tracker had sent it here; what it returns is a command for the tracker */
  store: (msg: TrackMessage | null, raw: string, remote: string, at: number) => string | null;
  log?: (m: string) => void;
  retryMs?: number;
  copyMs?: number;
}

/** "track.example.com", "http://1.2.3.4:4310" → the address of the cloud dashboard without anything after it. */
export function relayUrl(v: unknown) {
  let s = String(v ?? '').trim();
  if (!s) throw badRequest('Type the address of the dashboard in the cloud.');
  if (!/^[a-z]+:\/\//i.test(s)) s = (/^[\d.]+(:\d+)?(\/|$)|^localhost\b/i.test(s) ? 'http://' : 'https://') + s;
  let u: URL;
  try { u = new URL(s); } catch { throw badRequest('This is not an address.'); }
  if (!/^https?:$/.test(u.protocol) || u.username) throw badRequest('This is not an address of a dashboard.');
  return u.origin;
}

export class RelayClient {
  private ws: WebSocket | null = null;
  private timers: NodeJS.Timeout[] = [];
  private running = false;
  private state: RelayStatus['state'] = 'off';
  private error = '';
  private messages = 0;
  private lastAt: number | null = null;
  private copy: RelayStatus['copy'] = null;
  private changes = new Changes();
  private readonly id = randomUUID();

  constructor(private db: DB, private o: RelayOptions) {}

  private kept(): Kept { try { return { on: false, url: '', password: '', ...JSON.parse(getSetting(this.db, 'racing.relay') || '{}') }; } catch { return { on: false, url: '', password: '' }; } }
  private place(): { url: string; log: string; seq: number } | null { try { return JSON.parse(getSetting(this.db, 'racing.relayPlace') || 'null'); } catch { return null; } }

  status(): RelayStatus {
    const k = this.kept();
    return { on: k.on, url: k.url, hasPassword: !!k.password, state: k.on ? this.state : 'off', error: k.on ? this.error : '', messages: this.messages, lastAt: this.lastAt, copy: k.on ? this.copy : null };
  }

  /** The address and password (left out = the saved one), or `on: false` to stop. */
  set(v: { on?: unknown; url?: unknown; password?: unknown }) {
    const k = this.kept(), on = v.on !== false;
    const next: Kept = { on, url: v.url === undefined ? k.url : relayUrl(v.url), password: v.password === undefined || v.password === '' ? k.password : String(v.password) };
    if (on && !next.url) throw badRequest('Type the address of the dashboard in the cloud.');
    if (on && next.url !== k.url && !v.password) next.password = ''; // a saved password goes only to the address it was typed for
    if (on && !next.password) throw badRequest('Type the password of the dashboard in the cloud.');
    setSetting(this.db, 'racing.relay', JSON.stringify(next));
    if (this.running) { this.drop(); if (on) this.connect(); }
    return this.status();
  }

  start() { this.running = true; if (this.kept().on) this.connect(); }
  stop() { this.running = false; this.drop(); }

  private drop() {
    this.timers.splice(0).forEach(clearTimeout);
    const ws = this.ws; this.ws = null;
    ws?.removeAllListeners(); ws?.on('error', () => {}); ws?.terminate();
    this.state = 'off'; this.error = ''; this.copy = null;
  }

  private connect() {
    const k = this.kept(), place = this.place();
    const url = new URL('/relay/v1', k.url); url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    if (place?.url === k.url) { url.searchParams.set('log', place.log); url.searchParams.set('since', String(place.seq)); }
    url.searchParams.set('id', this.id);
    if (this.state !== 'error') this.state = 'connecting';
    const ws = (this.ws = new WebSocket(url, { headers: { authorization: 'Basic ' + Buffer.from(`relay:${k.password}`).toString('base64') }, handshakeTimeout: 8000 }));
    let heard = Date.now(), log = '', over = false;
    const end = (why: string) => {
      if (over || this.ws !== ws) return;
      over = true;
      if (this.error !== why) this.o.log?.(`trackers through the cloud: ${why}`);
      this.state = 'error'; this.error = why;
      this.timers.splice(0).forEach(clearTimeout);
      ws.terminate();
      this.timers.push(setTimeout(() => this.connect(), this.o.retryMs ?? 2000).unref());
    };
    // a pulled cable closes nothing: silence is the only sign
    this.timers.push(setInterval(() => { if (Date.now() - heard > SILENT_MS) end('no answer'); }, 1000).unref());
    ws.on('message', (buf) => {
      heard = Date.now();
      let m: any; try { m = JSON.parse(String(buf)); } catch { return; }
      if (m.type === 'hello') { log = String(m.log); this.state = 'connected'; this.error = ''; this.o.log?.('trackers through the cloud: connected'); if (m.copy) this.feedCopy(ws, m.pictures ?? {}); else this.copy = null; }
      else if (m.type === 'setup' && this.copy) this.copied(String(m.error ?? ''));
      else if (m.type === 'messages' && Array.isArray(m.list)) this.take(ws, k.url, log, m);
    });
    ws.on('unexpected-response', (_req, res) => {
      res.resume();
      end(res.statusCode === 401 ? 'the password is wrong' : res.statusCode === 403 ? 'the dashboard in the cloud has no password: set DASHBOARD_PASSWORD there' : `this address answers ${res.statusCode}: is it the dashboard, in its newest version?`);
    });
    ws.on('error', (e) => { const c = (e as NodeJS.ErrnoException).code; end(c === 'ECONNREFUSED' ? 'nothing answers at this address' : c === 'ENOTFOUND' ? 'this address does not exist' : c === 'EAI_AGAIN' ? 'no internet connection' : c === 'ETIMEDOUT' ? 'no answer' : e.message); });
    ws.on('close', () => end('the connection broke'));
  }

  /** Keeps the copy in the cloud up to date: the tables that changed, then the flags one by one. */
  private copyWait = 0;
  private feedCopy(ws: WebSocket, pictures: Record<string, string>) {
    this.copy = { at: this.copy?.at ?? null, error: '' };
    this.changes.forget(); this.copyWait = 0;
    let asked = false;
    const go = () => {
      if (ws.readyState !== ws.OPEN || ws.bufferedAmount > 1_000_000 || Date.now() < this.copyWait) return;
      const tables = this.changes.of(this.db);
      if (tables) { asked = true; ws.send(JSON.stringify({ type: 'setup', tables })); return; }
      const pic = asked && !this.copy?.error && this.o.assetsDir ? nextPicture({ db: this.db, assetsDir: this.o.assetsDir }, pictures) : null;
      if (pic) ws.send(JSON.stringify({ type: 'picture', ...pic }));
    };
    go();
    this.timers.push(setInterval(() => { try { go(); } catch (e) { this.copied((e as Error).message); } }, this.o.copyMs ?? 1000).unref());
  }
  private copied(error: string) {
    this.copy = { at: error ? this.copy?.at ?? null : Date.now(), error };
    if (error) { this.changes.forget(); this.copyWait = Date.now() + 10_000; } // everything again in a while
  }

  private take(ws: WebSocket, url: string, log: string, m: { list: [number, number, string, string][]; upTo: number }) {
    const commands: [string, string][] = [];
    // all or nothing, with the place in the log: a crash in the middle neither loses nor repeats a message
    this.db.transaction(() => {
      for (const [, at, remote, raw] of m.list) {
        let msg: TrackMessage | null = null;
        try { msg = parseMessage(String(raw)); } catch { /* kept raw */ }
        const text = this.o.store(msg, String(raw), `${REMOTE} ${remote}`, Number(at) || Date.now());
        if (text && msg?.imei) commands.push([msg.imei, text]);
        this.messages++; this.lastAt = Number(at) || Date.now();
      }
      setSetting(this.db, 'racing.relayPlace', JSON.stringify({ url, log, seq: m.upTo }));
    })();
    for (const [imei, text] of commands) if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: 'command', imei, text }));
  }
}
