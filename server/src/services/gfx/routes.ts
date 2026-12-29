// HTML graphics: the REST of the Prepare and Live pages, the output page and its live stream, Companion keys and the
// vMix Browser input.
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ServerResponse } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { z } from 'zod';
import type { AssetCtx } from '../assets.js';
import { badRequest, notFound } from '../errors.js';
import { requestBase } from '../requestBase.js';
import { parseVmixXml, vmixUrl } from '../vmixResults.js';
import { GfxDataSource } from './data.js';
import { GfxLive, type TakeRef } from './live.js';
import { starterPlaylist, starterTemplates } from './samples.js';
import { FILE_TYPES, GfxStore, langSchema, type Kind } from './store.js';

/** What the output page reads without logging in: it is what goes on air anyway. */
export const isGfxPublicPath = (p: string) => p === '/gfx/output' || p === '/gfx/api/stream' || p === '/gfx/api/ws' || p === '/gfx/api/view' || p.startsWith('/gfx/files/') || p.startsWith('/gfx/asset/');

export interface Gfx { store: GfxStore; data: GfxDataSource; live: GfxLive }
export function createGfx(ctx: AssetCtx, opts: { stateFile: string; enabled: () => boolean; fetcher?: typeof fetch; now?: () => number }): Gfx {
  const store = new GfxStore(ctx.db, path.join(ctx.assetsDir, 'gfx'));
  const data = new GfxDataSource(ctx, opts.fetcher);
  const live = new GfxLive(store, data, { file: opts.stateFile, enabled: opts.enabled, now: opts.now });
  // a first start: the starter graphics are there to try and to copy
  if (!store.list('template').length) { for (const t of starterTemplates()) store.save('template', t); store.save('playlist', starterPlaylist()); }
  return { store, data, live };
}

const ref = z.union([z.object({ playlistId: z.string(), itemId: z.string() }), z.object({ templateId: z.string(), values: z.record(z.string(), z.string()).optional(), lang: langSchema.optional(), ownOnly: z.boolean().optional(), outputs: z.array(z.string().max(30)).max(40).nullable().optional(), layer: z.number().int().min(1).max(999).nullable().optional(), name: z.string().max(120).optional(), duration: z.number().min(0).nullable().optional() })]);

export function registerGfxRoutes(app: FastifyInstance, ctx: AssetCtx, gfx: Gfx, webDist?: string, fetcher: typeof fetch = fetch) {
  const { store, data, live } = gfx;
  const fonts = () => store.files().filter((f) => f.kind === 'font').map((f) => ({ family: path.basename(f.name, path.extname(f.name)), url: f.url }));
  const summary = () => ({
    config: store.config(), enabled: live.enabled(),
    templates: store.list('template').map((d) => d.json), playlists: store.list('playlist').map((d) => d.json),
    files: store.files(), fonts: fonts(),
  });
  app.get('/api/gfx', async () => summary());
  app.put('/api/gfx/config', async (req) => { const c = store.setConfig(req.body); await live.configChanged(); return c; });

  // ---------- graphics and playlists ----------
  const docRoutes = (kind: Kind, plural: string) => {
    app.get<{ Params: { id: string } }>(`/api/gfx/${plural}/:id`, async (req) => store.need(kind, req.params.id).json);
    app.put<{ Params: { id: string } }>(`/api/gfx/${plural}/:id`, async (req) => {
      const body = { ...(req.body as object), id: req.params.id };
      const d = store.save(kind, body).json;
      if (kind === 'playlist') await live.playlistChanged(); else await live.recue();
      return d;
    });
    app.delete<{ Params: { id: string } }>(`/api/gfx/${plural}/:id`, async (req) => {
      if (kind === 'template') {
        const used = store.list('playlist').filter((p) => p.json.items.some((i: any) => i.templateId === req.params.id)).map((p) => p.name);
        if (used.length && (req.query as { force?: string }).force !== '1') throw badRequest(`This graphic is in the playlist ${used.map((u) => `"${u}"`).join(', ')}. Take it out of there first.`);
      }
      store.remove(kind, req.params.id);
      if (kind === 'playlist') await live.cue(null).catch(() => undefined);
      return { ok: true };
    });
    app.post<{ Params: { id: string } }>(`/api/gfx/${plural}/:id/duplicate`, async (req) => {
      const d = store.need(kind, req.params.id).json;
      return store.save(kind, { ...d, id: store.newId(kind === 'template' ? 't' : 'p'), name: `${d.name} copy`.slice(0, 120) }).json;
    });
    app.post(`/api/gfx/${plural}/order`, async (req) => { store.reorder(kind, z.object({ ids: z.array(z.string()).max(1000) }).parse(req.body).ids); return { ok: true }; });
  };
  docRoutes('template', 'templates');
  docRoutes('playlist', 'playlists');

  /** A package: graphics and playlists as one file, to keep or to move to another computer. */
  app.get('/api/gfx/export', async (_req, reply) => {
    reply.header('Content-Disposition', `attachment; filename="vanto-graphics-${new Date().toISOString().slice(0, 10)}.json"`);
    return { kind: 'vanto-graphics', version: 1, templates: store.list('template').map((d) => d.json), playlists: store.list('playlist').map((d) => d.json) };
  });
  app.post('/api/gfx/import', async (req) => {
    const b = z.object({ templates: z.array(z.any()).max(500).default([]), playlists: z.array(z.any()).max(200).default([]), replace: z.boolean().default(false) }).parse(req.body);
    const ids = new Map<string, string>();
    let t = 0, p = 0;
    for (const x of b.templates) {
      const id = !b.replace && store.get('template', x.id) ? store.newId('t') : x.id;
      ids.set(x.id, id);
      store.save('template', { ...x, id }); t++;
    }
    for (const x of b.playlists) {
      const id = !b.replace && store.get('playlist', x.id) ? store.newId('p') : x.id;
      store.save('playlist', { ...x, id, items: (x.items ?? []).map((i: any) => ({ ...i, templateId: ids.get(i.templateId) ?? i.templateId })) }); p++;
    }
    return { templates: t, playlists: p };
  });
  app.post('/api/gfx/starters', async () => {
    let n = 0;
    for (const s of starterTemplates()) if (!store.get('template', s.id)) { store.save('template', s); n++; }
    return { added: n };
  });

  // ---------- files ----------
  app.get('/api/gfx/files', async () => store.files());
  app.post('/api/gfx/files', async (req: any) => {
    const file = await req.file({ limits: { fileSize: 500 * 1024 * 1024 } });
    if (!file) throw badRequest('No file was uploaded.');
    return store.saveFile(file.filename, await file.toBuffer());
  });
  app.delete<{ Params: { name: string } }>('/api/gfx/files/:name', async (req) => { store.removeFile(req.params.name); return { ok: true }; });
  const sendFile = (reply: FastifyReply, file: string) => {
    const type = FILE_TYPES[path.extname(file).toLowerCase()];
    if (!type) throw notFound('File');
    // a picture opened on its own never runs a script (SVG)
    return reply.type(type).header('Cache-Control', 'no-cache').header('Content-Security-Policy', "script-src 'none'").header('Access-Control-Allow-Origin', '*').send(fs.createReadStream(file));
  };
  app.get<{ Params: { name: string } }>('/gfx/files/:name', async (req, reply) => {
    const f = store.filePath(req.params.name);
    if (!f) throw notFound('File');
    return sendFile(reply, f);
  });
  app.get<{ Params: { '*': string } }>('/gfx/asset/*', async (req, reply) => {
    const rel = String(req.params['*'] ?? '').split('/').map((s) => decodeURIComponent(s));
    if (rel.some((s) => !s || s === '..' || s === '.' || /[\\\0]/.test(s))) throw notFound('File');
    const base = path.resolve(ctx.assetsDir), f = path.resolve(base, ...rel);
    if (!f.startsWith(base + path.sep) || !fs.existsSync(f) || !/^(image|video)\//.test(FILE_TYPES[path.extname(f).toLowerCase()] ?? '')) throw notFound('File');
    return sendFile(reply, f);
  });

  // ---------- data ----------
  app.get('/api/gfx/data', async () => ({ sheets: data.catalog(), teams: data.teams(), groups: data.groups() }));
  app.post('/api/gfx/resolve', async (req) => {
    const b = z.object({ sources: z.array(z.any()).max(20).default([]), values: z.record(z.string(), z.string()).default({}) }).parse(req.body);
    return data.resolve(b.sources, b.values);
  });

  // ---------- live ----------
  app.get('/api/gfx/live/names', async () => live.names());
  app.get('/api/gfx/live', async () => live.status());
  app.post('/api/gfx/live/take', async (req) => { const b = (req.body ?? {}) as { ref?: unknown }; await live.take(b.ref ? ref.parse(b.ref) as TakeRef : undefined); return live.status(); });
  app.post('/api/gfx/live/out', async (req) => { const b = z.object({ layer: z.number().int(), output: z.string().max(30).optional() }).parse(req.body); live.out(b.layer, b.output); return live.status(); });
  app.post('/api/gfx/live/clear', async (req) => { live.clear(z.object({ all: z.boolean().optional(), output: z.string().max(30).optional() }).parse(req.body ?? {})); return live.status(); });
  app.post('/api/gfx/live/update', async (req) => { const b = z.object({ layer: z.number().int().optional(), token: z.string().max(60).optional(), values: z.record(z.string(), z.string().max(20000)).default({}), lang: langSchema.optional() }).parse(req.body); await live.update(b, b.values, b.lang); return live.status(); });
  app.post('/api/gfx/live/route', async (req) => { const b = z.object({ token: z.string().max(60), outputs: z.array(z.string().max(30)).max(40).nullable() }).parse(req.body); live.route(b.token, b.outputs); return live.status(); });
  const outs = z.array(z.string().max(30)).max(40);
  app.post('/api/gfx/live/send', async (req) => { const b = z.object({ to: outs.nullable(), hold: z.boolean().optional() }).parse(req.body); live.sendTo(b.to, b.hold); return live.status(); });
  app.post('/api/gfx/live/mute', async (req) => { live.mute(z.object({ muted: outs }).parse(req.body).muted); return live.status(); });
  app.post('/api/gfx/live/cue', async (req) => { const b = z.object({ playlistId: z.string(), itemId: z.string() }).nullable().parse(req.body ?? null); await live.cue(b); return live.status(); });
  app.post('/api/gfx/live/next', async (req) => { const b = z.object({ step: z.union([z.literal(1), z.literal(-1)]).default(1) }).parse(req.body ?? {}); await live.next(b.step); return live.status(); });
  app.post('/api/gfx/live/toggle', async (req) => { const b = z.object({ playlistId: z.string(), itemId: z.string() }).parse(req.body); await live.toggle(b.playlistId, b.itemId); return live.status(); });

  /**
   * One address per key, for Companion or any button box: /api/gfx/do?a=take | next | prev | clear | clear:all | clear:esp |
   * out:7 | out:7:esp (only on that output) | to:esp or to:esp+pol (the next key only there) | to:all |
   * hide:esp | show:esp | show:all | only:esp |
   * toggle:<item id or n> | in:<item id or n> | cue:<item id or n> | playlist:<id or name>. n counts from 1 in the
   * playlist of the cued item (or the first playlist).
   */
  const act = async (req: FastifyRequest) => {
    const a = String((req.query as { a?: string }).a ?? (req.body as { a?: string } | null)?.a ?? '').trim();
    if (!a) throw badRequest('Add ?a=<action>: take, next, prev, clear, clear:<output>, out:<layer>, out:<layer>:<output>, to:<output>, hide:<output>, show:<output>, only:<output>, toggle:<item>, in:<item>, cue:<item>, playlist:<name>.');
    const [verb, ...rest] = a.split(':'), arg = rest.join(':');
    const pls = store.list('playlist').map((d) => d.json);
    const st = live.status();
    const curPl = pls.find((p) => p.id === st.cue?.playlistId) ?? pls[0];
    const itemOf = (x: string) => {
      for (const p of [curPl, ...pls].filter(Boolean)) {
        const i = /^\d+$/.test(x) && p === curPl ? p.items[Number(x) - 1] : p.items.find((it: any) => it.id === x || it.name.toLowerCase() === x.toLowerCase());
        if (i) return { playlistId: p.id as string, itemId: i.id as string };
      }
      throw notFound(`Playlist item "${x}"`);
    };
    const output = (id: string) => { if (!store.config().channels.some((c) => c.id === id && !c.off)) throw notFound(`Output "${id}"`); return id; };
    switch (verb) {
      case 'take': await live.take(); break;
      case 'next': await live.next(1); break;
      case 'prev': await live.next(-1); break;
      case 'clear': if (arg && arg !== 'all') output(arg); live.clear(arg === 'all' ? { all: true } : { output: arg || undefined }); break;
      case 'out': if (arg) live.out(Number(rest[0]), rest[1] ? output(rest[1]) : undefined); else for (const l of st.program) if (l.state === 'in') { live.out(l.layer); break; } break;
      case 'to': live.sendTo(arg === 'all' || !arg ? null : arg.split(/[+, ]+/).map(output)); break;
      case 'hide': output(arg); live.mute([...st.muted, arg]); break;
      case 'show': if (arg === 'all' || !arg) live.mute([]); else { output(arg); live.mute(st.muted.filter((x) => x !== arg)); } break;
      case 'only': { const keep = arg.split(/[+, ]+/).map(output); live.mute(store.config().channels.filter((c) => !c.off).map((c) => c.id).filter((x) => !keep.includes(x))); break; }
      case 'toggle': { const r = itemOf(arg); await live.toggle(r.playlistId, r.itemId); break; }
      case 'in': await live.take(itemOf(arg)); break;
      case 'cue': await live.cue(itemOf(arg)); break;
      case 'playlist': { const p = pls.find((x) => x.id === arg || x.name.toLowerCase() === arg.toLowerCase()); if (!p?.items.length) throw notFound(`Playlist "${arg}"`); await live.cue({ playlistId: p.id, itemId: p.items[0].id }); break; }
      default: throw badRequest(`Unknown action "${verb}".`);
    }
    return { ok: true, action: a };
  };
  app.get('/api/gfx/do', act);
  app.post('/api/gfx/do', act);

  // ---------- vMix ----------
  app.post('/api/gfx/vmix', async (req) => {
    const b = z.object({ channel: z.string().regex(/^[\w-]{1,30}$/).default('program'), base: z.string().max(300).optional() }).parse(req.body ?? {});
    const base = b.base && /^https?:\/\/[^\s"'<>]+$/.test(b.base) ? b.base.replace(/\/+$/, '') : requestBase(req);
    const url = `${base}/gfx/output?ch=${b.channel}`;
    const vbase = store.config().channels.find((c) => c.id === b.channel)?.vmix || vmixUrl(ctx.db); // a language may be streamed by another vMix
    const call = async (q: string) => {
      let res;
      try { res = await fetcher(`${vbase}/api/${q}`, { signal: AbortSignal.timeout(4000) }); } catch { throw badRequest(`vMix does not answer at ${vbase}. Turn on Settings → Web Controller in vMix.`); }
      if (!res.ok) throw badRequest(`vMix answered ${res.status}.`);
      return res.text();
    };
    const name = b.channel === 'program' ? store.config().vmixInput : `${store.config().vmixInput}_${b.channel}`;
    const before = parseVmixXml(await call(''));
    const have = before.find((x) => x.title.toLowerCase() === name.toLowerCase());
    if (have) { await call(`?Function=BrowserNavigate&Input=${encodeURIComponent(have.key)}&Value=${encodeURIComponent(url)}`); return { added: false, input: name, url }; }
    await call(`?Function=AddInput&Value=${encodeURIComponent(`Browser|${url}`)}`);
    const fresh = parseVmixXml(await call('')).find((x) => !before.some((y) => y.key === x.key));
    if (fresh) await call(`?Function=SetInputName&Input=${encodeURIComponent(fresh.key)}&Value=${encodeURIComponent(name)}`);
    return { added: true, input: name, url, renamed: !!fresh };
  });

  // ---------- the output page ----------
  const open = new Set<ServerResponse>();
  const socks = new Set<WebSocket>();
  app.addHook('preClose', async () => { for (const r of open) r.end(); open.clear(); for (const s of socks) s.terminate(); socks.clear(); });
  app.get('/gfx/output', async (_req, reply) => {
    const f = webDist && path.join(webDist, 'gfx-output.html');
    if (!f || !fs.existsSync(f)) return reply.redirect('/gfx-output.html' + (_req.url.includes('?') ? _req.url.slice(_req.url.indexOf('?')) : ''));
    return reply.type('text/html').header('Cache-Control', 'no-cache').send(fs.createReadStream(f));
  });
  const clean = (ch: unknown) => String(ch ?? 'program').replace(/[^\w-]/g, '').slice(0, 30) || 'program';
  const channelOf = (req: FastifyRequest) => clean((req.query as { ch?: string }).ch);
  app.get('/gfx/api/view', async (req, reply) => { reply.header('Cache-Control', 'no-store'); return { ...live.view(channelOf(req)), fonts: fonts() }; });
  /** Every new state of an output, as JSON; the first at once. */
  const follow = (ch: string, write: (json: string) => void) => {
    let last = '', queued = false;
    const send = () => {
      if (queued) return;
      queued = true;
      setImmediate(() => {
        queued = false;
        const v = live.view(ch), body = JSON.stringify({ ...v, now: 0 });
        if (body === last) return; // nothing new for this output
        last = body;
        write(JSON.stringify({ ...v, fonts: fonts() }));
      });
    };
    send();
    return live.subscribe(send);
  };
  // The output pages listen on a WebSocket: a browser opens only six ordinary connections to one address, and a vMix
  // with six languages (or the Live page with all its monitors) would use them up with event streams.
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  app.server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname !== '/gfx/api/ws') return; // other upgrade handlers run on their own
    wss.handleUpgrade(req, socket, head, (ws) => {
      socks.add(ws);
      const off = follow(clean(url.searchParams.get('ch') ?? undefined), (json) => { if (ws.readyState === ws.OPEN) ws.send(json); });
      const ping = setInterval(() => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ ping: live.now() })); }, 10_000);
      ws.on('error', () => undefined);
      ws.on('close', () => { off(); clearInterval(ping); socks.delete(ws); });
    });
  });
  // the same as an event stream, for a network that lets no WebSocket through
  app.get('/gfx/api/stream', (req, reply) => {
    const ch = channelOf(req);
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    open.add(res);
    res.write('retry: 1000\n\n');
    const off = follow(ch, (json) => res.write(`event: view\ndata: ${json}\n\n`));
    const ping = setInterval(() => res.write(`event: ping\ndata: ${live.now()}\n\n`), 10_000);
    req.raw.on('close', () => { off(); clearInterval(ping); open.delete(res); });
  });
}
