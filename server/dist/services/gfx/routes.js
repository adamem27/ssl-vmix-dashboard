// HTML graphics: the REST of the Prepare and Live pages, the output page and its live stream, Companion keys and the
// vMix Browser input.
import fs from 'node:fs';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { z } from 'zod';
import { badRequest, notFound } from '../errors.js';
import { requestBase } from '../requestBase.js';
import { parseVmixXml, vmixUrl } from '../vmixResults.js';
import { GfxDataSource } from './data.js';
import { GfxLive } from './live.js';
import { fromTitle, graphicOfTitle, titleKey } from './fromTitle.js';
import { sniffMime } from '../gtzip/gtzip.js';
import { sourceName } from '../gtzip/model.js';
import { uploadedSansFiles, groteskPath } from '../matchboard/matchboard.js';
import { DEFAULT_GRAPHICS } from '../show.js';
import { starterPlaylist, starterTemplates } from './samples.js';
import { FILE_TYPES, GfxStore, langSchema } from './store.js';
/** What the output page reads without logging in: it is what goes on air anyway. */
export const isGfxPublicPath = (p) => p === '/gfx/output' || p.startsWith('/gfx/font/') || p === '/gfx/api/stream' || p === '/gfx/api/ws' || p === '/gfx/api/view' || p.startsWith('/gfx/files/') || p.startsWith('/gfx/asset/');
export function createGfx(ctx, opts) {
    const store = new GfxStore(ctx.db, path.join(ctx.assetsDir, 'gfx'));
    const data = new GfxDataSource(ctx, opts.fetcher);
    const live = new GfxLive(store, data, { file: opts.stateFile, enabled: opts.enabled, now: opts.now });
    // a first start: the starter graphics are there to try and to copy
    if (!store.list('template').length) {
        for (const t of starterTemplates())
            store.save('template', t);
        store.save('playlist', starterPlaylist());
    }
    return { store, data, live };
}
const ref = z.union([z.object({ playlistId: z.string(), itemId: z.string() }), z.object({ templateId: z.string(), values: z.record(z.string(), z.string()).optional(), lang: langSchema.optional(), ownOnly: z.boolean().optional(), outputs: z.array(z.string().max(30)).max(40).nullable().optional(), layer: z.number().int().min(1).max(999).nullable().optional(), name: z.string().max(120).optional(), duration: z.number().min(0).nullable().optional() })]);
export function registerGfxRoutes(app, ctx, gfx, webDist, fetcher = fetch, gtzip) {
    const { store, data, live } = gfx;
    // the fonts of the titles (General Sans as uploaded for the matchboard, Space Grotesk), and the uploaded ones
    const titleFonts = () => [...uploadedSansFiles(ctx.assetsDir).map((f) => ({ family: 'General Sans', url: `/gfx/font/general-sans-${f.weight}`, weight: String(f.weight), file: f.file })), { family: 'Space Grotesk', url: '/gfx/font/space-grotesk', weight: '700', file: groteskPath() }];
    app.get('/gfx/font/:name', async (req, reply) => {
        const f = titleFonts().find((x) => x.url === `/gfx/font/${req.params.name}`);
        if (!f || !fs.existsSync(f.file))
            throw notFound('Font');
        return reply.type(FILE_TYPES[path.extname(f.file).toLowerCase()] ?? 'font/ttf').header('Cache-Control', 'private, max-age=3600').header('Access-Control-Allow-Origin', '*').send(fs.createReadStream(f.file));
    });
    const fonts = () => [...titleFonts().map(({ file: _f, ...f }) => f), ...store.files().filter((f) => f.kind === 'font').map((f) => ({ family: path.basename(f.name, path.extname(f.name)), url: f.url }))];
    /** how many places have each output open (vMix, OBS, a key & fill computer); the monitors of the Live page and test windows do not count */
    const opened = new Map();
    const isOpen = (ch, test) => { if (test)
        return () => undefined; opened.set(ch, (opened.get(ch) ?? 0) + 1); return () => { opened.set(ch, Math.max(0, (opened.get(ch) ?? 1) - 1)); }; };
    const summary = () => ({
        open: Object.fromEntries([...opened].filter(([, n]) => n > 0)),
        config: store.config(), enabled: live.enabled(),
        templates: store.list('template').map((d) => d.json), playlists: store.list('playlist').map((d) => d.json),
        files: store.files(), fonts: fonts(),
    });
    app.get('/api/gfx', async () => summary());
    app.put('/api/gfx/config', async (req) => { const c = store.setConfig(req.body); await live.configChanged(); return c; });
    // ---------- graphics and playlists ----------
    const docRoutes = (kind, plural) => {
        app.get(`/api/gfx/${plural}/:id`, async (req) => store.need(kind, req.params.id).json);
        app.put(`/api/gfx/${plural}/:id`, async (req) => {
            const body = { ...req.body, id: req.params.id };
            const d = store.save(kind, body).json;
            if (kind === 'playlist')
                await live.playlistChanged();
            else
                await live.recue();
            return d;
        });
        app.delete(`/api/gfx/${plural}/:id`, async (req) => {
            if (kind === 'template') {
                const used = store.list('playlist').filter((p) => p.json.items.some((i) => i.templateId === req.params.id)).map((p) => p.name);
                if (used.length && req.query.force !== '1')
                    throw badRequest(`This graphic is in the playlist ${used.map((u) => `"${u}"`).join(', ')}. Take it out of there first.`);
            }
            store.remove(kind, req.params.id);
            if (kind === 'playlist')
                await live.cue(null).catch(() => undefined);
            return { ok: true };
        });
        app.post(`/api/gfx/${plural}/:id/duplicate`, async (req) => {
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
        const ids = new Map();
        let t = 0, p = 0;
        for (const x of b.templates) {
            const id = !b.replace && store.get('template', x.id) ? store.newId('t') : x.id;
            ids.set(x.id, id);
            store.save('template', { ...x, id });
            t++;
        }
        for (const x of b.playlists) {
            const id = !b.replace && store.get('playlist', x.id) ? store.newId('p') : x.id;
            store.save('playlist', { ...x, id, items: (x.items ?? []).map((i) => ({ ...i, templateId: ids.get(i.templateId) ?? i.templateId })) });
            p++;
        }
        return { templates: t, playlists: p };
    });
    /** A title of the GTZIP editor as a graphic: its look, its animations and the data vMix gets for it. */
    app.post('/api/gfx/from-title', async (req) => {
        const b = z.object({ template: z.string().max(120) }).parse(req.body);
        if (!gtzip)
            throw badRequest('The GTZIP editor is not here.');
        const { meta, doc } = gtzip.template(b.template);
        const graphic = graphicOfTitle(meta.name) ?? graphicOfTitle(meta.originalFilename);
        const pictures = new Map();
        const picture = (src) => {
            if (!pictures.has(src)) {
                let name = '';
                try {
                    const buf = gtzip.image(b.template, src), ext = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'image/svg+xml': '.svg' }[sniffMime(buf)];
                    if (ext)
                        name = store.keepFile(`gt ${path.basename(sourceName(src).replace(/^.*[:/]/, ''), path.extname(src))}${ext}`, buf);
                }
                catch { /* the title has no picture there: it comes with the data */ }
                pictures.set(src, name);
            }
            return pictures.get(src);
        };
        const has = new Set(graphic ? Object.keys(data.title(graphic)) : []);
        const t = store.save('template', fromTitle(doc, { id: store.newId('t'), name: meta.name, graphic: has.size ? graphic : null, has, picture })).json;
        return { template: t, data: t.sources.length ? DEFAULT_GRAPHICS.find((g) => g.id === graphic)?.label ?? '' : '', notes: t.notes ? t.notes.split('\n') : [] };
    });
    app.post('/api/gfx/starters', async () => {
        let n = 0;
        for (const s of starterTemplates())
            if (!store.get('template', s.id)) {
                store.save('template', s);
                n++;
            }
        return { added: n };
    });
    // ---------- files ----------
    app.get('/api/gfx/files', async () => store.files());
    app.post('/api/gfx/files', async (req) => {
        const file = await req.file({ limits: { fileSize: 500 * 1024 * 1024 } });
        if (!file)
            throw badRequest('No file was uploaded.');
        return store.saveFile(file.filename, await file.toBuffer());
    });
    app.delete('/api/gfx/files/:name', async (req) => { store.removeFile(req.params.name); return { ok: true }; });
    const sendFile = (reply, file) => {
        const type = FILE_TYPES[path.extname(file).toLowerCase()];
        if (!type)
            throw notFound('File');
        // a picture opened on its own never runs a script (SVG)
        return reply.type(type).header('Cache-Control', 'no-cache').header('Content-Security-Policy', "script-src 'none'").header('Access-Control-Allow-Origin', '*').send(fs.createReadStream(file));
    };
    app.get('/gfx/files/:name', async (req, reply) => {
        const f = store.filePath(req.params.name);
        if (!f)
            throw notFound('File');
        return sendFile(reply, f);
    });
    app.get('/gfx/asset/*', async (req, reply) => {
        const rel = String(req.params['*'] ?? '').split('/').map((s) => decodeURIComponent(s));
        if (rel.some((s) => !s || s === '..' || s === '.' || /[\\\0]/.test(s)))
            throw notFound('File');
        const base = path.resolve(ctx.assetsDir), f = path.resolve(base, ...rel);
        if (!f.startsWith(base + path.sep) || !fs.existsSync(f) || !/^(image|video)\//.test(FILE_TYPES[path.extname(f).toLowerCase()] ?? ''))
            throw notFound('File');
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
    app.post('/api/gfx/live/take', async (req) => { const b = (req.body ?? {}); await live.take(b.ref ? ref.parse(b.ref) : undefined); return live.status(); });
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
    const act = async (req) => {
        const a = String(req.query.a ?? req.body?.a ?? '').trim();
        if (!a)
            throw badRequest('Add ?a=<action>: take, next, prev, clear, clear:<output>, out:<layer>, out:<layer>:<output>, to:<output>, hide:<output>, show:<output>, only:<output>, toggle:<item>, in:<item>, cue:<item>, playlist:<name>.');
        const [verb, ...rest] = a.split(':'), arg = rest.join(':');
        const pls = store.list('playlist').map((d) => d.json);
        const st = live.status();
        const curPl = pls.find((p) => p.id === st.cue?.playlistId) ?? pls[0];
        const itemOf = (x) => {
            for (const p of [curPl, ...pls].filter(Boolean)) {
                const i = /^\d+$/.test(x) && p === curPl ? p.items[Number(x) - 1] : p.items.find((it) => it.id === x || it.name.toLowerCase() === x.toLowerCase());
                if (i)
                    return { playlistId: p.id, itemId: i.id };
            }
            throw notFound(`Playlist item "${x}"`);
        };
        const output = (id) => { if (!store.config().channels.some((c) => c.id === id && !c.off))
            throw notFound(`Output "${id}"`); return id; };
        switch (verb) {
            case 'take':
                await live.take();
                break;
            case 'next':
                await live.next(1);
                break;
            case 'prev':
                await live.next(-1);
                break;
            case 'clear':
                if (arg && arg !== 'all')
                    output(arg);
                live.clear(arg === 'all' ? { all: true } : { output: arg || undefined });
                break;
            case 'out':
                if (arg)
                    live.out(Number(rest[0]), rest[1] ? output(rest[1]) : undefined);
                else
                    for (const l of st.program)
                        if (l.state === 'in') {
                            live.out(l.layer);
                            break;
                        }
                break;
            case 'to':
                live.sendTo(arg === 'all' || !arg ? null : arg.split(/[+, ]+/).map(output));
                break;
            case 'hide':
                output(arg);
                live.mute([...st.muted, arg]);
                break;
            case 'show':
                if (arg === 'all' || !arg)
                    live.mute([]);
                else {
                    output(arg);
                    live.mute(st.muted.filter((x) => x !== arg));
                }
                break;
            case 'only': {
                const keep = arg.split(/[+, ]+/).map(output);
                live.mute(store.config().channels.filter((c) => !c.off).map((c) => c.id).filter((x) => !keep.includes(x)));
                break;
            }
            case 'toggle': {
                const r = itemOf(arg);
                await live.toggle(r.playlistId, r.itemId);
                break;
            }
            case 'in':
                await live.take(itemOf(arg));
                break;
            case 'cue':
                await live.cue(itemOf(arg));
                break;
            case 'playlist': {
                const p = pls.find((x) => x.id === arg || x.name.toLowerCase() === arg.toLowerCase());
                if (!p?.items.length)
                    throw notFound(`Playlist "${arg}"`);
                await live.cue({ playlistId: p.id, itemId: p.items[0].id });
                break;
            }
            default: throw badRequest(`Unknown action "${verb}".`);
        }
        return { ok: true, action: a };
    };
    /**
     * A text or a picture from outside, as vMix's SetText: /api/gfx/text?graphic=<playlist item or graphic>&field=<name>&value=<text>
     * (&lang=esp for one language). Kept in the playlist, and changed on air at once if it is there.
     */
    const setText = async (req) => {
        const b = z.object({ graphic: z.string().min(1).max(120), field: z.string().min(1).max(80), value: z.string().max(20000).default(''), lang: z.string().max(12).optional() }).parse({ ...req.query, ...(req.body ?? {}) });
        const same = (x, y) => (x ?? '').trim().toLowerCase() === y.trim().toLowerCase();
        const tpls = new Map(store.list('template').map((d) => [d.id, d.json]));
        const mine = (o) => same(o.id ?? '', b.graphic) || same(o.name, b.graphic) || same(o.templateId, b.graphic) || same(tpls.get(o.templateId)?.name, b.graphic);
        const keyIn = (t) => (t?.fields ?? []).find((f) => same(f.key, b.field) || same(f.label, b.field) || titleKey(f.label) === titleKey(b.field))?.key;
        const put = (o, key) => b.lang ? { lang: { ...o.lang, [b.lang]: { ...o.lang?.[b.lang], [key]: b.value } } } : { values: { ...o.values, [key]: b.value } };
        let found = false, kept = 0, onAir = 0;
        for (const p of store.list('playlist').map((d) => d.json)) {
            let hit = false;
            const items = p.items.map((i) => { if (!mine(i))
                return i; found = true; const k = keyIn(tpls.get(i.templateId)); if (!k)
                return i; hit = true; kept++; return { ...i, ...put(i, k) }; });
            if (hit)
                store.save('playlist', { ...p, items });
        }
        for (const l of live.status().program) {
            if (l.state !== 'in' || !mine({ id: l.itemId, name: l.name, templateId: l.template.id }))
                continue;
            found = true;
            const k = keyIn(l.template);
            if (k) {
                const n = put(l, k);
                await live.update({ token: l.token }, n.values ?? {}, n.lang ?? l.lang);
                onAir++;
            }
        }
        if (!found)
            throw notFound(`Graphic "${b.graphic}" in a playlist or on air`);
        if (!kept && !onAir)
            throw notFound(`Field "${b.field}" of "${b.graphic}"`);
        if (kept)
            await live.playlistChanged();
        return { ok: true, playlist: kept, onAir };
    };
    app.get('/api/gfx/text', setText);
    app.post('/api/gfx/text', setText);
    app.get('/api/gfx/do', act);
    app.post('/api/gfx/do', act);
    // ---------- vMix ----------
    app.post('/api/gfx/vmix', async (req) => {
        const b = z.object({ channel: z.string().regex(/^[\w-]{1,30}$/).default('program'), base: z.string().max(300).optional() }).parse(req.body ?? {});
        const base = b.base && /^https?:\/\/[^\s"'<>]+$/.test(b.base) ? b.base.replace(/\/+$/, '') : requestBase(req);
        const url = `${base}/gfx/output?ch=${b.channel}`;
        const vbase = store.config().channels.find((c) => c.id === b.channel)?.vmix || vmixUrl(ctx.db); // a language may be streamed by another vMix
        const call = async (q) => {
            let res;
            try {
                res = await fetcher(`${vbase}/api/${q}`, { signal: AbortSignal.timeout(4000) });
            }
            catch {
                throw badRequest(`vMix does not answer at ${vbase}. Turn on Settings → Web Controller in vMix.`);
            }
            if (!res.ok)
                throw badRequest(`vMix answered ${res.status}.`);
            return res.text();
        };
        const name = b.channel === 'program' ? store.config().vmixInput : `${store.config().vmixInput}_${b.channel}`;
        const before = parseVmixXml(await call(''));
        const have = before.find((x) => x.title.toLowerCase() === name.toLowerCase());
        if (have) {
            await call(`?Function=BrowserNavigate&Input=${encodeURIComponent(have.key)}&Value=${encodeURIComponent(url)}`);
            return { added: false, input: name, url };
        }
        await call(`?Function=AddInput&Value=${encodeURIComponent(`Browser|${url}`)}`);
        const fresh = parseVmixXml(await call('')).find((x) => !before.some((y) => y.key === x.key));
        if (fresh)
            await call(`?Function=SetInputName&Input=${encodeURIComponent(fresh.key)}&Value=${encodeURIComponent(name)}`);
        return { added: true, input: name, url, renamed: !!fresh };
    });
    // ---------- the output page ----------
    const open = new Set();
    const socks = new Set();
    app.addHook('preClose', async () => { for (const r of open)
        r.end(); open.clear(); for (const s of socks)
        s.terminate(); socks.clear(); });
    app.get('/gfx/output', async (_req, reply) => {
        const f = webDist && path.join(webDist, 'gfx-output.html');
        if (!f || !fs.existsSync(f))
            return reply.redirect('/gfx-output.html' + (_req.url.includes('?') ? _req.url.slice(_req.url.indexOf('?')) : ''));
        return reply.type('text/html').header('Cache-Control', 'no-cache').send(fs.createReadStream(f));
    });
    const clean = (ch) => String(ch ?? 'program').replace(/[^\w-]/g, '').slice(0, 30) || 'program';
    const channelOf = (req) => clean(req.query.ch);
    app.get('/gfx/api/view', async (req, reply) => { reply.header('Cache-Control', 'no-store'); return { ...live.view(channelOf(req)), fonts: fonts() }; });
    /** Every new state of an output, as JSON; the first at once. */
    const follow = (ch, write) => {
        let last = '', queued = false;
        const send = () => {
            if (queued)
                return;
            queued = true;
            setImmediate(() => {
                queued = false;
                const v = live.view(ch), body = JSON.stringify({ ...v, now: 0 });
                if (body === last)
                    return; // nothing new for this output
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
        if (url.pathname !== '/gfx/api/ws')
            return; // other upgrade handlers run on their own
        wss.handleUpgrade(req, socket, head, (ws) => {
            socks.add(ws);
            const ch = clean(url.searchParams.get('ch') ?? undefined), gone = isOpen(ch, url.searchParams.has('test'));
            const off = follow(ch, (json) => { if (ws.readyState === ws.OPEN)
                ws.send(json); });
            const ping = setInterval(() => { if (ws.readyState === ws.OPEN)
                ws.send(JSON.stringify({ ping: live.now() })); }, 10_000);
            ws.on('error', () => undefined);
            ws.on('close', () => { off(); gone(); clearInterval(ping); socks.delete(ws); });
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
        const gone = isOpen(ch, 'test' in req.query);
        const off = follow(ch, (json) => res.write(`event: view\ndata: ${json}\n\n`));
        const ping = setInterval(() => res.write(`event: ping\ndata: ${live.now()}\n\n`), 10_000);
        req.raw.on('close', () => { off(); gone(); clearInterval(ping); open.delete(res); });
    });
}
