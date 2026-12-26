import { getResults } from './results.js';
import fs from 'node:fs';
import path from 'node:path';
import { COMPARE_DIR } from './compareImages.js';
import { badRequest } from './errors.js';
import { companionFiles, setShowConfig, showConfigSchema } from './show.js';
import { vmixUrl } from './vmixResults.js';
import { lookPicture, saveLook } from './lbarSwap.js';
import { getSetting } from '../db/db.js';
import { listSets, getSetDetail } from './fleets.js';
import { activeEvent } from '../db/db.js';
import { listGraphicSets } from './graphicSets.js';
import { compareTab, setCompareOverride } from './showData.js';
import { getLtConfig } from './lowerthirds.js';
import { todayIn } from './dates.js';
import { stations } from './racing/stations.js';
/** Show control: one GET per Stream Deck key (/api/show/key/<page>/<row>/<col>, older presets /api/show/do?a=…), the tab's view and the Companion page files. */
import { hasDeeplKey, setDeeplKey, setManualTranslation, setTickerLangsConfig, testDeepl } from './tickerLangs.js';
export function registerShowRoutes(app, ctx, show) {
    const { db } = ctx;
    // a change anywhere in the dashboard (teams, groups, line-ups, General graphics…) shows on the keys at once
    app.addHook('onResponse', async (req) => { if (req.method !== 'GET')
        show.invalidate(); });
    app.get('/api/show', async () => {
        const ev = activeEvent(db).id;
        const fleets = listSets(db, ev).flatMap((s) => getSetDetail(db, s.id).fleets.map((f) => ({ id: f.id, name: `${s.name} · ${f.name}`, size: f.filled })));
        return { ...(await show.view()), fleets, tickers: listGraphicSets(db, ev, 'ticker').map((t) => ({ id: t.id, name: t.name })), breakGroups: show.breakStageFleets(), breakShown: show.breakFleets(), companionUrl: JSON.parse(getSetting(db, 'lt.config') || '{}').companionUrl ?? '', companion: show.companionStatus() };
    });
    app.get('/api/show/tally', async () => ({ ...(await show.tally()), stations: stations().map((s) => ({ from: s.from, behindMs: s.behindMs, replay: s.replay })) }));
    // Ticker languages: the bottom ticker translated (DeepL) onto the streaming PCs
    app.get('/api/ticker-langs', async () => show.langs.view());
    app.put('/api/ticker-langs/config', async (req) => { const c = setTickerLangsConfig(db, req.body); show.langs.resend(); return c; });
    app.put('/api/ticker-langs/key', async (req) => { setDeeplKey(db, String(req.body?.key ?? '')); show.langs.resend(); return { hasKey: hasDeeplKey(db) }; });
    app.put('/api/ticker-langs/translation', async (req) => {
        const b = req.body ?? {};
        if (typeof b.source !== 'string' || typeof b.lang !== 'string')
            throw badRequest('Give source and lang.');
        setManualTranslation(db, b.source, b.lang, String(b.text ?? ''));
        show.langs.resend();
        return { ok: true };
    });
    app.post('/api/ticker-langs/test', async () => { const r = await testDeepl(db); if (r.ok)
        show.langs.resend(); return r; });
    app.post('/api/ticker-langs/send', async () => { show.langs.resend(); await show.langs.tick(); return show.langs.view(); });
    app.put('/api/show/config', async (req) => {
        // only the fields sent: zod 4 fills every left-out field of a partial schema with its default, which put the rest
        // of the settings back to their defaults on any save of a single field (the champions line, a key edit)
        const body = (req.body ?? {});
        const parsed = showConfigSchema.partial().parse(body);
        const c = setShowConfig(db, Object.fromEntries(Object.entries(parsed).filter(([k]) => k in body)));
        void show.pushLabels(); // only the keys that changed (the key editor, colours…)
        return c;
    });
    const act = async (req) => {
        const a = String(req.query?.a ?? req.body?.a ?? '').trim();
        if (!a)
            throw badRequest('Add ?a=<action>, e.g. ?a=show:welcome');
        return show.run(a);
    };
    // General graphics → Team comparison: the current stage's groups, what each shows by itself and what is typed over it
    app.get('/api/compare', async () => {
        const ev = activeEvent(db);
        return compareTab(ctx, ev.id, todayIn(ev.timezone), { emblemSlot: getLtConfig(db).emblemSlot });
    });
    // Results tab: the line between the top two and the bottom two (Rectangle1 of the overall title), now
    app.post('/api/results/:fleetId/line', async (req) => {
        const fleetId = String(req.params.fleetId);
        const g = getResults(db, fleetId);
        return { line: g.line, ...(await show.applyLine(fleetId, g.vmixInput)) };
    });
    app.put('/api/compare/:fleetId', async (req) => {
        const b = (req.body ?? {});
        const n = Number(b.n ?? 0);
        if (!Number.isInteger(n) || n < 0 || n > 4 || !b.field)
            throw badRequest('Send { n: 0–4, field, value }.');
        try {
            setCompareOverride(db, String(req.params.fleetId), n, b.field, String(b.value ?? ''));
        }
        catch (e) {
            throw badRequest(e.message);
        }
        void show.syncData().catch(() => undefined);
        return { ok: true };
    });
    // a picture typed over a team's comparison value (captain photo, flag, emblem, panel): PNG or JPG, kept in the assets folder
    app.post('/api/compare/upload', async (req) => {
        const file = await req.file();
        if (!file)
            throw badRequest('No file was uploaded.');
        const buf = await file.toBuffer();
        const ext = buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47 ? 'png' : buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 ? 'jpg' : '';
        if (!ext)
            throw badRequest('The picture must be a PNG or JPG.');
        const base = path.basename(String(file.filename || 'picture')).replace(/\.[^.]+$/, '').replace(/[^\w() -]+/g, '_').slice(0, 80) || 'picture';
        const rel = `${COMPARE_DIR}/uploads/${base}.${ext}`;
        fs.mkdirSync(path.join(ctx.assetsDir, COMPARE_DIR, 'uploads'), { recursive: true });
        fs.writeFileSync(path.join(ctx.assetsDir, ...rel.split('/')), buf);
        return { path: rel };
    });
    // L-bar switch: the two looks of the L-bar (whole-frame PNGs); the dashboard makes the pictures for vMix from them
    app.post('/api/show/lbar-look/:n', async (req) => {
        const n = Number(req.params.n);
        if (n !== 1 && n !== 2)
            throw badRequest('Use /api/show/lbar-look/1 or /2.');
        const file = await req.file();
        if (!file)
            throw badRequest('No file was uploaded.');
        return saveLook(ctx, n, await file.toBuffer());
    });
    app.get('/api/show/lbar-look/:n', async (req, reply) => {
        const n = Number(req.params.n);
        const buf = n === 1 || n === 2 ? lookPicture(ctx, n) : null;
        if (!buf)
            return reply.code(404).send();
        return reply.header('Cache-Control', 'no-store').type('image/png').send(buf);
    });
    app.get('/api/show/do', act);
    app.post('/api/show/do', act);
    // a Companion key by its place (the preset's keys call these): the action that place has now, edits included
    const key = async (req) => {
        const [page, row, col] = ['page', 'row', 'col'].map((x) => Number(req.params[x]));
        if (![page, row, col].every((n) => Number.isInteger(n) && n >= 0) || page < 1)
            throw badRequest('Use /api/show/key/<page>/<row>/<column>, e.g. /api/show/key/1/0/0');
        return show.runKey(page, row, col);
    };
    app.get('/api/show/key/:page/:row/:col', key);
    app.post('/api/show/key/:page/:row/:col', key);
    // key texts and colours into Companion: POST pushes every key now (force), GET is the last push
    app.post('/api/show/labels', async () => show.pushLabels(true));
    app.get('/api/show/labels', async () => show.companionStatus());
    app.post('/api/show/placeholders', async () => show.addPlaceholders());
    // ?base= is the dashboard address Companion should call, ?vmix= the vMix address for the fallback page
    // the whole preset: every page of both decks, a page per team, the fallback page (Companion: Import → full config)
    app.get('/api/show/preset.companionconfig', async (req, reply) => {
        const cfg = show.config;
        const base = String(req.query?.base ?? '') || `${req.protocol}://${req.headers.host}`;
        const vmix = String(req.query?.vmix ?? '') || cfg.vmixForCompanion || vmixUrl(db);
        const file = await show.companionPreset(base, vmix);
        reply.header('Content-Disposition', 'attachment; filename="ssl-show-preset.companionconfig"');
        reply.type('application/json');
        return JSON.stringify(file, null, 2);
    });
    app.get('/api/show/companion/:name', async (req, reply) => {
        const cfg = show.config;
        const base = String(req.query?.base ?? '') || `${req.protocol}://${req.headers.host}`;
        const vmix = String(req.query?.vmix ?? '') || cfg.vmixForCompanion || vmixUrl(db);
        const files = companionFiles(cfg, base, vmix, show.graphics());
        const f = files.find((x) => x.name === String(req.params.name).replace(/\.companionconfig$/, ''));
        if (!f)
            throw badRequest(`Files: ${files.map((x) => x.name).join(', ')}`);
        reply.header('Content-Disposition', `attachment; filename="ssl-page${f.page}-${f.name}.companionconfig"`);
        reply.type('application/json');
        return JSON.stringify(f.file, null, 2);
    });
    app.get('/api/show/companion', async () => companionFiles(show.config, '', '', show.graphics()).map((f) => ({ name: f.name, page: f.page })));
}
