import fs from 'node:fs';
import path from 'node:path';
import { badRequest } from '../errors.js';
import { saveSponsorLogo, sponsorBarPath, sponsorLogoFile } from './sponsors.js';
import { setTrackingConfig, setTrackingToken, trackingConfigSchema } from './engine.js';
/** TRACKING GFX: status and preview, settings, token, replay (synthetic race, archive, recording). */
export function registerTrackingRoutes(app, ctx, engine) {
    const { db } = ctx;
    app.get('/api/tracking', async () => engine.view());
    app.put('/api/tracking/config', async (req) => {
        const body = (req.body ?? {});
        const patch = trackingConfigSchema.partial().safeParse(body);
        if (!patch.success)
            throw badRequest(patch.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
        const before = engine.config;
        // only the fields sent: zod 4 fills every left-out field of a partial schema with its default, so one click (an
        // overlay, the delay) put all the other settings back to their defaults (overlays 7/8/2, LIVE off, texts…)
        const c = setTrackingConfig(db, Object.fromEntries(Object.entries(patch.data).filter(([k]) => k in body)));
        if ((c.base !== before.base || c.event !== before.event) && !engine.view().replay)
            engine.useLive();
        return c;
    });
    // the token is write-only: never sent back, only whether one is set
    app.put('/api/tracking/token', async (req) => {
        setTrackingToken(db, String(req.body?.token ?? ''));
        if (!engine.view().replay)
            engine.useLive();
        return { hasToken: !!String(req.body?.token ?? '').trim() };
    });
    app.get('/api/tracking/replays', async () => engine.replays());
    app.post('/api/tracking/replay', async (req) => {
        const b = req.body ?? {};
        if (b.kind === 'live') {
            engine.useLive();
            return engine.view();
        }
        if (!['synthetic', 'archive', 'recording'].includes(b.kind))
            throw badRequest('kind: live, synthetic, archive or recording');
        try {
            engine.replay(b);
        }
        catch (e) {
            throw badRequest(String(e?.message ?? e));
        }
        return engine.view();
    });
    app.post('/api/tracking/replay/control', async (req) => {
        const st = engine.control(req.body ?? {});
        if (!st)
            throw badRequest('No replay running.');
        return st;
    });
    // the long sponsor bar: logos uploaded one by one (appended), the order and removal through the config (sponsors)
    app.post('/api/tracking/sponsors', async (req) => {
        const file = await req.file();
        if (!file)
            throw badRequest('No file was uploaded.');
        const name = saveSponsorLogo(ctx, await file.toBuffer());
        const list = engine.config.sponsors;
        return setTrackingConfig(db, { sponsors: list.includes(name) ? list : [...list, name] });
    });
    app.get('/api/tracking/sponsors/:name', async (req, reply) => {
        const file = sponsorLogoFile(ctx, String(req.params.name));
        if (!fs.existsSync(file))
            return reply.code(404).send();
        return reply.type('image/png').header('Cache-Control', 'private, max-age=3600').send(fs.createReadStream(file));
    });
    // the bar as vMix gets it (preview in the tab)
    app.get('/api/tracking/sponsor-bar', async (req, reply) => {
        const kind = req.query?.kind === 'narrow' ? 'narrow' : req.query?.kind === 'full' ? 'full' : 'wide';
        const p = sponsorBarPath(ctx, kind, engine.config.sponsors, engine.config.sponsorScale);
        const abs = p && path.join(ctx.assetsDir, 'Tracking', 'sponsors', path.basename(p.replace(/\\/g, '/')));
        if (!abs || !fs.existsSync(abs))
            return reply.code(404).send();
        return reply.type('image/png').header('Cache-Control', 'no-store').send(fs.createReadStream(abs));
    });
    // boats out of the race (DNF, RET, OCS…): the race's boats and their status, and one change
    // the 2D map (map.ts): ?tail= seconds of track behind each boat (default 30 min)
    app.get('/api/tracking/map', async (req) => {
        const t = Number(req.query?.tail);
        return engine.mapView(Number.isFinite(t) && t > 0 ? Math.min(t, 3 * 3600) : undefined);
    });
    app.get('/api/tracking/status', async () => engine.statusView());
    app.post('/api/tracking/status', async (req) => {
        const b = req.body ?? {};
        const boat = String(b.boat ?? ''), status = String(b.status ?? '');
        if (!boat)
            throw badRequest('boat is required.');
        try {
            return engine.setStatus(boat, status);
        }
        catch (e) {
            throw badRequest(String(e?.message ?? e));
        }
    });
    // points off a boat in the race now (late declaration −1…): counted in the projections once the race is under way
    app.post('/api/tracking/penalty', async (req) => {
        const b = req.body ?? {};
        const boat = String(b.boat ?? ''), points = Number(b.points ?? 0);
        if (!boat)
            throw badRequest('boat is required.');
        try {
            return engine.setPenalty(boat, points);
        }
        catch (e) {
            throw badRequest(String(e?.message ?? e));
        }
    });
    // split and finish times put right by hand (corrections.ts): what the card shows, and one click on it
    app.get('/api/tracking/corrections', async () => engine.correctionsView());
    app.post('/api/tracking/corrections', async (req) => {
        const b = req.body ?? {};
        const mark = String(b.mark ?? ''), boat = String(b.boat ?? '');
        if (!mark)
            throw badRequest('mark is required.');
        const action = b.action;
        if (!['manual', 'auto', 'nudge', 'up', 'down', 'set', 'clear'].includes(action))
            throw badRequest('action: manual, auto, nudge, up, down, set or clear');
        if (action !== 'manual' && action !== 'auto' && !boat)
            throw badRequest('boat is required.');
        const seconds = Number(b.seconds);
        if (action === 'nudge' && !(Number.isFinite(seconds) && Math.abs(seconds) <= 600))
            throw badRequest('seconds: a number up to 600.');
        const how = String(b.how ?? '');
        if (action === 'set' && !['now', 'first', 'last', 'time'].includes(how))
            throw badRequest('how: now, first, last or time');
        if (action === 'set' && how === 'time' && !(Number.isFinite(seconds) && seconds >= 0 && seconds <= 6 * 3600))
            throw badRequest('seconds: the race time, 0 to 6 hours.');
        try {
            return engine.correct({ action, mark, boat, seconds, how });
        }
        catch (e) {
            throw badRequest(String(e?.message ?? e));
        }
    });
    app.post('/api/tracking/tick', async () => { await engine.tick(); return engine.view(); });
    // "refresh now" in the tab: the race list (start times) read again at once
    app.post('/api/tracking/refresh', async () => { engine.feed.refreshRaces = true; await engine.tick({ push: false }); return engine.view(); });
}
