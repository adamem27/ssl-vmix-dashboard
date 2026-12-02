import fs from 'node:fs';
import path from 'node:path';
import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { activeEvent, getSetting, setSetting } from '../db/db.js';
import { AssetCtx } from './assets.js';
import * as gs from './graphicSets.js';
import { currentGroup, stageGroups, tickerAuto } from './groups.js';
import * as lu from './lineups.js';
import * as rs from './results.js';
import { setShowConfig } from './show.js';
import { badRequest } from './errors.js';
import * as wb from './workbookSheets.js';
import { DAY_SETTING, dayOverrideNow, realTodayIn, setDayOverride, todayIn } from './dates.js';
import { getScheduleOptions, getWeather, listPeople, listSchedule } from './general.js';
import { listSets } from './fleets.js';
import { listTeams } from './teams.js';
import { listGradients } from './generator/generator.js';
import * as vx from './vmixResults.js';
import * as cm from './commentatorMessages.js';

/** General graphics versions, team line-ups (Declarations and line-ups) and group results (Results tab). */
export function registerBroadcastRoutes(app: FastifyInstance, ctx: AssetCtx) {
  const { db } = ctx;
  const ev = () => activeEvent(db);
  const s = (max: number) => z.string().max(max);

  // ---------- general graphics versions ----------
  app.get('/api/graphic-sets', async () => { gs.seedGraphicSets(db, ev().id); return { kinds: gs.GRAPHIC_KINDS, sets: gs.listGraphicSets(db, ev().id), auto: tickerAuto(db, ev()) }; });
  app.post('/api/graphic-sets', async (req) => {
    const b = z.object({ kind: s(40), name: s(80).optional(), copyFrom: s(64).optional() }).parse(req.body);
    return { id: gs.createGraphicSet(db, ev().id, b.kind, b.name ?? '', {}, b.copyFrom) };
  });
  app.patch<{ Params: { id: string } }>('/api/graphic-sets/:id', async (req) =>
    gs.updateGraphicSet(db, req.params.id, z.object({ name: s(80), data: z.record(z.string(), s(4000)) }).partial().parse(req.body)));
  app.post<{ Params: { id: string } }>('/api/graphic-sets/:id/move', async (req) => { gs.moveGraphicSet(db, req.params.id, z.object({ dir: z.union([z.literal(-1), z.literal(1)]) }).parse(req.body).dir); return { ok: true }; });
  app.delete<{ Params: { id: string } }>('/api/graphic-sets/:id', async (req) => { gs.deleteGraphicSet(db, req.params.id); return { ok: true }; });
  // the versions of a graphic in the order moved by hand (Announcements, Tickers…)
  app.post('/api/graphic-sets/order', async (req) => {
    const b = z.object({ kind: s(40), ids: z.array(s(64)).max(1000) }).parse(req.body);
    gs.setGraphicSetOrder(db, ev().id, b.kind, b.ids);
    return { ok: true };
  });

  // icons of the announcements (PNG): kept in the assets folder under icons/, so vMix reads them from there
  app.post('/api/graphic-sets/icon', async (req) => {
    const file = await req.file();
    if (!file) throw badRequest('No file was uploaded.');
    const buf = await file.toBuffer();
    if (buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47) throw badRequest('The icon must be a PNG.');
    const base = path.basename(file.filename || 'icon').replace(/\.[^.]+$/, '').replace(/[^\w() -]+/g, '_').slice(0, 80) || 'icon';
    const dir = path.join(ctx.assetsDir, 'icons');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${base}.png`), buf);
    return { icon: `icons/${base}.png` };
  });
  // the PNGs an icon can be: race flags and uploaded icons
  app.get('/api/graphic-sets/icons', async () => {
    const out: string[] = [];
    for (const d of ['race-flags', 'icons']) {
      try { for (const f of fs.readdirSync(path.join(ctx.assetsDir, d)).sort()) if (/\.png$/i.test(f)) out.push(`${d}/${f}`); } catch { /* none yet */ }
    }
    return out;
  });

  // ---------- line-ups ----------
  const row = z.object({ slot: s(20), sailorId: s(64).nullable(), firstName: s(80), lastName: s(80), number: s(10), position: s(40), captain: z.boolean() }).partial().required({ slot: true });
  app.get('/api/lineups', async () => lu.lineupStatus(db, ev().id));
  app.get<{ Params: { teamId: string } }>('/api/lineups/:teamId', async (req) => lu.getLineup(ctx, ev().id, req.params.teamId));
  app.put<{ Params: { teamId: string } }>('/api/lineups/:teamId', async (req) =>
    lu.saveLineup(ctx, ev().id, req.params.teamId, z.object({ title: s(60), teamName: s(80), photoSide: z.enum(['left', 'right']), extra: z.number().int().min(0).max(lu.MAX_EXTRA), rows: z.array(row).max(20), order: z.array(s(20)).max(20) }).partial().parse(req.body)));
  app.delete<{ Params: { teamId: string } }>('/api/lineups/:teamId', async (req) => lu.clearLineup(ctx, ev().id, req.params.teamId));
  const date = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });
  app.post<{ Params: { teamId: string } }>('/api/lineups/:teamId/sync', async (req) => {
    const r = lu.syncLineupFromDeclaration(ctx, ev().id, req.params.teamId, date.parse(req.body).date);
    return { ...r, lineup: lu.getLineup(ctx, ev().id, req.params.teamId) };
  });
  app.post('/api/lineups/sync-all', async (req) => lu.syncAllLineups(ctx, ev().id, date.parse(req.body).date, wb.stageTeamIds(db, ev().id)));

  // ---------- results ----------
  app.get<{ Params: { setId: string } }>('/api/results/set/:setId', async (req) => rs.listResults(db, req.params.setId));
  app.put<{ Params: { fleetId: string } }>('/api/results/:fleetId', async (req) => rs.saveResults(db, req.params.fleetId, z.object({
    title: s(120), subtitle: s(120), vmixInput: s(120), line: z.boolean(), races: z.number().int().min(1).max(rs.MAX_RACES),
    rows: z.array(z.object({ teamId: s(64), races: z.array(s(12)).max(rs.MAX_RACES).optional(), points: s(12).optional() })).max(32),
    order: z.array(s(64)).max(32),
  }).partial().parse(req.body)));
  app.post<{ Params: { fleetId: string } }>('/api/results/:fleetId/sort', async (req) => rs.sortResults(db, req.params.fleetId));
  app.delete<{ Params: { fleetId: string } }>('/api/results/:fleetId', async (req) => rs.clearResults(db, req.params.fleetId));
  // straight into the vMix title through the vMix Web API (no Data Source mapping)
  app.post<{ Params: { fleetId: string } }>('/api/results/:fleetId/vmix', async (req) => {
    const b = z.object({ input: s(120) }).partial().parse(req.body ?? {});
    if (b.input !== undefined) rs.saveResults(db, req.params.fleetId, { vmixInput: b.input });
    return vx.pushResults(ctx, req.params.fleetId, rs.getResults(db, req.params.fleetId).vmixInput);
  });
  // the line between the top two and the bottom two (Rectangle1 of the overall title): straight to the group's input
  app.post<{ Params: { fleetId: string } }>('/api/results/:fleetId/line', async (req) => {
    const g = rs.getResults(db, req.params.fleetId);
    return { line: g.line, sent: g.vmixInput ? await vx.pushLine(ctx, req.params.fleetId, g.vmixInput) : 0 };
  });
  app.get('/api/settings/vmix', async () => ({ apiUrl: vx.vmixUrl(db), default: vx.DEFAULT_VMIX_URL }));
  app.put('/api/settings/vmix', async (req) => vx.setVmixUrl(db, z.object({ apiUrl: s(200) }).parse(req.body).apiUrl));

  // ---------- current stage (decides which teams and groups go to the workbook) ----------
  // the group racing now goes with it: one of the stage's groups (Show control keys, tickers, results boards follow it)
  setDayOverride(getSetting(db, DAY_SETTING));
  const stageInfo = () => {
    const current = wb.currentStage(db, ev().id);
    return {
      day: dayOverrideNow(), today: realTodayIn(ev().timezone),
      current, teamIds: wb.stageTeamIds(db, ev().id), stages: db.prepare('SELECT id, name FROM fleet_sets WHERE event_id = ? ORDER BY sort, created_at').all(ev().id),
      groups: current ? stageGroups(db, current.id) : [], group: currentGroup(db),
    };
  };
  app.get('/api/stage', async () => stageInfo());
  // the day the whole dashboard works on ('' = today): line-ups, schedule, Welcome, tickers, the Excel file…
  app.put('/api/stage/day', async (req) => {
    const day = z.object({ day: z.string().max(10) }).parse(req.body).day;
    if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw badRequest('Pick a date as YYYY-MM-DD.');
    setSetting(db, DAY_SETTING, day);
    setDayOverride(day);
    return stageInfo();
  });
  app.put('/api/stage', async (req) => {
    const stage = wb.setCurrentStage(db, ev().id, z.object({ setId: z.string().max(64).nullable() }).parse(req.body).setId);
    // a group of another stage is no longer racing: the stage's first group takes its place
    const g = currentGroup(db);
    if (stage && (!g || g.setId !== stage.id)) setShowConfig(db, { fleetId: stageGroups(db, stage.id)[0]?.id ?? '' });
    return stageInfo();
  });
  app.put('/api/stage/group', async (req) => {
    const fleetId = z.object({ fleetId: z.string().max(64) }).parse(req.body).fleetId;
    if (fleetId && !db.prepare('SELECT 1 FROM fleets WHERE id = ?').get(fleetId)) throw badRequest('Unknown group.');
    setShowConfig(db, { fleetId });
    // picking a group of another stage moves the stage along
    const g = currentGroup(db);
    if (g && wb.currentStage(db, ev().id)?.id !== g.setId) wb.setCurrentStage(db, ev().id, g.setId);
    return stageInfo();
  });

  // ---------- notes for the commentators (shown on the commentator screen) ----------
  const msgBody = z.object({ text: z.string().trim().min(1, 'Type the note.').max(1000), fleetId: z.string().max(64), teamId: z.string().max(64), important: z.boolean() });
  app.get('/api/commentator/messages', async () => cm.listMessages(db, ev().id));
  app.post('/api/commentator/messages', async (req) => cm.addMessage(db, ev().id, msgBody.partial({ fleetId: true, teamId: true, important: true }).parse(req.body)));
  app.patch<{ Params: { id: string } }>('/api/commentator/messages/:id', async (req) => cm.updateMessage(db, ev().id, req.params.id, msgBody.partial().parse(req.body)));
  app.delete<{ Params: { id: string } }>('/api/commentator/messages/:id', async (req) => { cm.deleteMessage(db, ev().id, req.params.id); return { ok: true }; });

  app.get('/api/commentator/tracking', async () => ({ url: cm.trackingUrl(db) }));
  app.put('/api/commentator/tracking', async (req) => ({ url: cm.setTrackingUrl(db, z.object({ url: z.string().max(4000) }).parse(req.body).url) }));

  // ---------- commentator: everything around one fleet set in one call ----------
  app.get<{ Querystring: { set?: string; date?: string } }>('/api/commentator', async (req) => {
    const e = ev();
    const date = req.query.date && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : todayIn(e.timezone);
    const setId = req.query.set ? String(req.query.set) : wb.currentStage(db, e.id)?.id ?? null;
    const results = setId ? rs.listResults(db, setId) : [];
    const teamIds = new Set(results.flatMap((g) => g.rows.map((r) => r.teamId)));
    const colours: Record<string, unknown> = {};
    for (const g of listGradients(db)) if (teamIds.has(g.teamId)) colours[g.teamId] = g.gradients[1] ?? null;
    const lineups: Record<string, { label: string; number: string; firstName: string; lastName: string; position: string; captain: boolean; sailorId: string | null }[]> = {};
    for (const id of teamIds) {
      const l = lu.loadLineup(db, e.id, id);
      if (!l.exists) continue;
      const defs = lu.slotDefs(l.data.extra);
      lineups[id] = l.data.rows.filter((r) => r.firstName || r.lastName).map((r) => ({
        label: defs.find((d) => d.key === r.slot)?.label ?? r.slot, number: r.number, firstName: r.firstName, lastName: r.lastName,
        position: r.position, captain: r.captain, sailorId: r.sailorId,
      }));
    }
    const first = (kind: string): Record<string, string> => gs.listGraphicSets(db, e.id, kind)[0]?.data ?? {};
    // the officials as typed on Race officials: each role with its names
    const officials = () => {
      const x = first('officials');
      return gs.OFFICIAL_ROLES.map((r, i) => ({ role: (x[`role_${i + 1}`] ?? r.role).trim(), names: r.names.map((n) => (x[`name_${n.i}`] ?? n.name).trim()).filter(Boolean) }))
        .filter((r) => r.role && r.names.length);
    };
    // each team's places in the other stages (rank in its group, points)
    const history: Record<string, { stage: string; group: string; rank: number; of: number; total: string }[]> = {};
    for (const st of listSets(db, e.id) as { id: string; name: string }[]) {
      if (st.id === setId) continue;
      for (const g of rs.listResults(db, st.id)) {
        if (!g.rows.some((r) => r.total !== '')) continue;
        g.rows.forEach((r, i) => { if (teamIds.has(r.teamId)) (history[r.teamId] ??= []).push({ stage: st.name, group: g.title || g.fleetName, rank: i + 1, of: g.rows.length, total: r.total }); });
      }
    }
    return {
      event: { name: (db.prepare('SELECT name FROM events WHERE id = ?').get(e.id) as { name: string } | undefined)?.name ?? '', timezone: e.timezone },
      stage: wb.currentStage(db, e.id), setId, date,
      weather: getWeather(db), schedule: listSchedule(db, e.id, date),
      results: results.map((g) => ({ fleetId: g.fleetId, fleetName: g.fleetName, title: g.title, subtitle: g.subtitle, races: g.races, rows: g.rows.map((r) => ({ teamId: r.teamId, races: r.races, total: r.total })) })),
      colours, lineups,
      // what else the dashboard knows and a commentator can use
      welcome: { stage: (first('welcome').stage ?? '').trim(), day: (first('welcome').day ?? '').trim() },
      nextRace: getScheduleOptions(db).next[date] ?? null,
      // the team's notes, without the line an import leaves (From the … matchboard / workbook)
      notes: Object.fromEntries(listTeams(ctx).filter((t) => teamIds.has(t.id)).map((t) => [t.id, (t.notes ?? '').split(/\r?\n/).filter((l: string) => !/^\s*(imported )?from the .*(matchboard|workbook|import|sheet)\.?\s*$/i.test(l)).join('\n').trim()]).filter(([, n]) => n)),
      history,
      // notes typed for the commentators: general ones and those about this stage's groups
      // the Tracking tab's page ('' = no tab)
      tracking: cm.trackingUrl(db),
      messages: cm.listMessages(db, e.id).filter((m) => !m.fleetId || results.some((g) => g.fleetId === m.fleetId)),
      officials: officials(),
      people: listPeople(ctx, e.id).map((p) => ({ name: [p.name, p.surname].filter(Boolean).join(' '), role: p.role })).filter((p) => p.name),
      socials: (() => { const x = first('socials'); return { website: x.website ?? '', hashtag: x.hashtag ?? '', handles: [x.instagram, x.facebook, x.youtube, x.tiktok, x.x].map((v) => (v ?? '').trim()).filter((v, i, a) => v && a.indexOf(v) === i) }; })(),
    };
  });

  // ---------- JSON for vMix ----------
  app.get<{ Params: { key: string } }>('/json/sheet/:key', async (req) => wb.sheetRows(ctx, ev().id, todayIn(ev().timezone), req.params.key));
  app.get<{ Params: { kind: string } }>('/json/graphics-sets/:kind', async (req) => gs.graphicSheetRows(db, ev().id, req.params.kind, tickerAuto(db, ev()), ctx.assetsDir));
  // both follow the current stage like the workbook does
  app.get('/json/lineups', async () => {
    const ids = wb.stageTeamIds(db, ev().id);
    const codes = ids && new Set(ids.map((id) => (db.prepare('SELECT code FROM teams WHERE id = ?').get(id) as { code: string } | undefined)?.code));
    return lu.lineupSheetRows(ctx, ev().id).filter((r) => !codes || codes.has(r.code));
  });
  app.get('/json/results', async () => {
    const stage = wb.currentStage(db, ev().id);
    return rs.resultSheetRows(ctx, ev().id).filter((r) => !stage || r.set === stage.name);
  });
}
