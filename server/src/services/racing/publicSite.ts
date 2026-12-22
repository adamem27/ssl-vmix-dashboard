// The public side: the fans' site (/live) and the 2D player, readable without the dashboard's login once the operator
// switches it on (Tracking → Import & outputs). Read only, and only what is listed here: no trackers, no batteries,
// no rehearsals, no birth dates or weights.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { getSetting, setSetting, type DB } from '../../db/db.js';
import { previewFile, type AssetCtx } from '../assets.js';
import { notFound } from '../errors.js';
import { nationColours, textOn } from '../nationColours.js';
import { listResults } from '../results.js';
import type { LiveRaces, Snapshot } from './live.js';
import { overview, REHEARSAL } from './manage.js';

const ENABLED = 'public.site';
export const publicSiteOn = (db: DB) => getSetting(db, ENABLED) === '1';
export const setPublicSite = (db: DB, on: boolean) => setSetting(db, ENABLED, on ? '1' : '0');

/** The addresses a visitor without the login may read. */
export const isPublicPath = (method: string, path: string) => (method === 'GET' || method === 'HEAD')
  && (/^\/live(\/[\w-]*)*$/.test(path) || path === '/player.html' || /^\/(fan|vendor)\/[\w.-]+$/.test(path)
    || /^\/tiles\/(race|light|dark|sat)\/\d+\/\d+\/\d+(\.png)?$/.test(path) || /^\/api\/public\/[\w/-]+$/.test(path));

/** Set by the login check on a request let in only because the address is public. */
export const VISITOR = Symbol('visitor');
const isVisitor = (req: FastifyRequest) => !!(req as unknown as Record<symbol, unknown>)[VISITOR];

const num = (v: string) => Number(String(v).replace(',', '.')) || 0;
/** A finish this long after the gun is a tracker left on, not a sailing time. */
const MAX_RACE_S = 5 * 3600;
const PUBLIC_IMAGES = new Set(['team:emblem_dark', 'team:emblem_light', 'team:flag_small', 'team:flag_big', 'sailor:photo']);
const IMG = (id: string | undefined) => (id ? `/api/public/img/${id}` : null);

export interface PublicFinish { teamId: string; rank: number | null; timeS: number | null; gapS?: number | null; status: string | null }

export function publicSnapshot(s: Snapshot, look: (id: string) => { flag: string | null; emblem: string | null; emblemOnColour: string | null; colors: string[] }) {
  return {
    ...s,
    actors: s.actors.map(({ trackers: _t, tracker: _n, onBackup: _o, battery: _b, trackerInfo: _i, ...a }) => ({ ...a, ...look(a.id) })),
  };
}

export function registerPublicSite(app: FastifyInstance, ctx: AssetCtx, live: LiveRaces, webDist?: string) {
  const db = ctx.db;

  // ---------- answers are kept for a moment, so a thousand visitors cost as much as one ----------
  const kept = new Map<string, { at: number; body: Buffer; gz: Buffer | null }>();
  const send = (req: FastifyRequest, reply: FastifyReply, key: string, keepMs: number, make: () => unknown) => {
    let k = kept.get(key);
    if (!k || Date.now() - k.at > keepMs) {
      const body = Buffer.from(JSON.stringify(make()));
      k = { at: Date.now(), body, gz: null };
      kept.delete(key); kept.set(key, k);
      if (kept.size > 60) kept.delete(kept.keys().next().value!);
    }
    reply.type('application/json; charset=utf-8').header('cache-control', isVisitor(req) ? `public, max-age=${Math.max(1, Math.floor(keepMs / 1000))}` : 'no-store').header('vary', 'accept-encoding');
    if (!/\bgzip\b/.test(String(req.headers['accept-encoding'] ?? '')) || k.body.length < 1500) return reply.send(k.body);
    k.gz ??= zlib.gzipSync(k.body, { level: 5 });
    return reply.header('content-encoding', 'gzip').send(k.gz);
  };

  // ---------- teams ----------
  const slotIds = () => {
    const m = new Map<string, string>();
    for (const r of db.prepare(`SELECT id, owner_type, owner_id, slot FROM assets WHERE owner_type IN ('team', 'sailor')`).all() as { id: string; owner_type: string; owner_id: string; slot: string }[]) {
      if (PUBLIC_IMAGES.has(`${r.owner_type}:${r.slot}`)) m.set(`${r.owner_id}:${r.slot}`, r.id);
    }
    return m;
  };
  const teamLook = (id: string, code: string, slots: Map<string, string>) => ({
    flag: IMG(slots.get(`${id}:flag_small`) ?? slots.get(`${id}:flag_big`)),
    emblem: IMG(slots.get(`${id}:emblem_light`) ?? slots.get(`${id}:emblem_dark`)), // on white
    emblemOnColour: IMG(slots.get(`${id}:emblem_dark`) ?? slots.get(`${id}:emblem_light`)), // on the team's colours
    colors: nationColours(db, code),
  });
  let looks = { at: 0, m: new Map<string, ReturnType<typeof teamLook>>() };
  const lookOf = (id: string) => {
    if (Date.now() - looks.at > 30_000) {
      const slots = slotIds();
      looks = { at: Date.now(), m: new Map((db.prepare('SELECT id, code FROM teams').all() as { id: string; code: string }[]).map((t) => [t.id, teamLook(t.id, t.code, slots)])) };
    }
    return looks.m.get(id) ?? { flag: null, emblem: null, emblemOnColour: null, colors: [] };
  };

  // ---------- the finishing order of each race, worked out once per change ----------
  const orders = new Map<number, { key: string; rows: PublicFinish[] }>();
  const orderOf = (s: Snapshot, gaps = false): PublicFinish[] => s.actors.map((a) => {
    const t = a.correctedS ?? a.elapsedS;
    return { teamId: a.id, rank: a.committeeStatus ? null : a.rank, timeS: a.status === 'finished' && t != null && t > 0 && t < MAX_RACE_S ? t : null, status: a.committeeStatus ?? null, ...(gaps ? { gapS: a.gapS } : {}) };
  });
  const raceKey = (id: number) => {
    const r = db.prepare('SELECT updated_at FROM trk_races WHERE id = ?').get(id) as { updated_at: string } | undefined;
    const b = db.prepare(`SELECT group_concat(team_id || ':' || COALESCE(committee_status, '') || ':' || COALESCE(penalty_s, 0), ',') AS b FROM trk_race_boats WHERE race_id = ?`).get(id) as { b: string | null };
    const o = db.prepare('SELECT COUNT(*) AS n, SUM(at) AS m FROM trk_passing_overrides WHERE race_id = ?').get(id) as { n: number; m: number | null };
    return `${r?.updated_at}|${b.b}|${o.n}|${o.m}`;
  };
  let budget = 0;
  const order = (id: number, state: string): PublicFinish[] | null => {
    if (state === 'live') { const s = live.snapshot(id); return s ? orderOf(s, true) : null; }
    if (state !== 'replay') return null;
    const key = raceKey(id), had = orders.get(id);
    if (had?.key === key) return had.rows;
    // a whole championship of replays takes a few seconds to read: a few races per answer, the rest on the next ones
    if (Date.now() > budget) return had?.rows ?? null;
    const s = live.snapshot(id);
    const rows = s ? orderOf(s) : [];
    orders.set(id, { key, rows });
    return rows;
  };

  const site = () => {
    budget = Date.now() + 250;
    const o = overview(db, live);
    const slots = slotIds();
    const info = new Map((db.prepare('SELECT id, nickname, COALESCE(ranking_ovr, ranking_src) AS ranking FROM teams').all() as { id: string; nickname: string | null; ranking: string | null }[]).map((t) => [t.id, t]));
    let pending = 0;
    const race = (r: (typeof o.otherRaces)[number]) => {
      const rows = order(r.id, r.state);
      if (r.state === 'replay' && !rows) pending++;
      return { id: r.id, no: r.raceNo, name: r.name, state: r.state, status: r.status, startAt: r.startAt, order: rows ?? [] };
    };
    const standings = new Map<string, { teamId: string; points: string }[]>();
    for (const s of o.stages) for (const g of listResults(db, s.id)) if (g.rows.some((x) => x.total !== '')) standings.set(g.fleetId, [...g.rows].sort((a, b) => num(b.total) - num(a.total)).map((x) => ({ teamId: x.teamId, points: x.total })));
    return {
      event: { name: o.event.name, timezone: o.event.timezone }, now: Date.now(),
      stages: o.stages.map((s) => ({ id: s.id, name: s.name, groups: s.groups.map((g) => ({ id: g.id, name: g.name, teams: g.teams.map((t) => t.id), standings: standings.get(g.id) ?? null, races: g.races.map(race) })) })),
      otherRaces: o.otherRaces.filter((r) => !r.rehearsal).map(race),
      teams: o.teams.map((t) => { const look = teamLook(t.id, t.code, slots); return { id: t.id, code: t.code, name: t.name, nickname: info.get(t.id)?.nickname ?? '', ranking: info.get(t.id)?.ranking ?? null, ink: textOn(look.colors[0] ?? '#0a2254'), ...look }; }),
      pending,
    };
  };

  app.get('/api/public/site', async (req, reply) => send(req, reply, 'site', 4000, site));

  app.get<{ Params: { code: string } }>('/api/public/teams/:code', async (req, reply) => {
    const code = req.params.code.toUpperCase();
    const t = db.prepare('SELECT id, code, name FROM teams WHERE upper(code) = ?').get(code) as { id: string; code: string; name: string } | undefined;
    if (!t) throw notFound('Team');
    return send(req, reply, `team:${code}`, 30_000, () => {
      const slots = slotIds();
      const crew = db.prepare(`SELECT id, first_name, last_name, default_position, default_number, is_captain FROM sailors WHERE team_id = ?
        ORDER BY CAST(NULLIF(default_number, '') AS INTEGER) IS NULL, CAST(default_number AS INTEGER), last_name`).all(t.id) as { id: string; first_name: string; last_name: string; default_position: string; default_number: string; is_captain: number }[];
      return { id: t.id, code: t.code, name: t.name, crew: crew.map((c) => ({ first: c.first_name, last: c.last_name, position: c.default_position, number: c.default_number, captain: !!c.is_captain, photo: IMG(slots.get(`${c.id}:photo`)) })) };
    });
  });

  // ---------- one race, for the player ----------
  const raceId = (req: FastifyRequest) => {
    const id = Number((req.params as { id: string }).id);
    const r = Number.isInteger(id) && id > 0 ? (db.prepare('SELECT notes FROM trk_races WHERE id = ?').get(id) as { notes: string | null } | undefined) : undefined;
    if (!r || (isVisitor(req) && r.notes === REHEARSAL)) throw notFound('Race');
    return id;
  };
  app.get('/api/public/races/:id/live', async (req, reply) => {
    const id = raceId(req);
    return send(req, reply, `live:${id}`, 900, () => publicSnapshot(live.snapshot(id) ?? (() => { throw notFound('Race'); })(), lookOf));
  });
  app.get('/api/public/races/:id/tracks', async (req, reply) => {
    const id = raceId(req);
    // rounded to the second, so visitors who follow the same race share the answer
    const since = Math.max(0, Math.floor(Number((req.query as { since?: string })?.since ?? 0) / 1000) * 1000 || 0);
    return send(req, reply, `tracks:${id}:${since}`, 2000, () => live.tracks(id, since) ?? (() => { throw notFound('Race'); })());
  });
  app.get('/api/public/races/:id/analytics', async (req, reply) => {
    const id = raceId(req);
    return send(req, reply, `an:${id}`, 10_000, () => live.analysis(id) ?? (() => { throw notFound('Race'); })());
  });

  // ---------- pictures: flags, emblems and sailor photos only, in the few sizes the pages use ----------
  const pics = new Map<string, Buffer>();
  app.get<{ Params: { id: string }; Querystring: { w?: string } }>('/api/public/img/:id', async (req, reply) => {
    const a = db.prepare('SELECT owner_type, slot, updated_at FROM assets WHERE id = ?').get(req.params.id) as { owner_type: string; slot: string; updated_at: string } | undefined;
    if (!a || !PUBLIC_IMAGES.has(`${a.owner_type}:${a.slot}`)) throw notFound('Picture');
    const w = [96, 240, 480].find((x) => x >= Number(req.query.w ?? 240)) ?? 480;
    const key = `${req.params.id}:${a.updated_at}:${w}`;
    let pic = pics.get(key);
    if (!pic) {
      const f = previewFile(ctx, req.params.id);
      if (!f) throw notFound('Picture');
      const img = await loadImage(await fs.promises.readFile(f.path));
      const k = Math.min(1, w / img.width);
      const c = createCanvas(Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k)));
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, c.width, c.height);
      pic = await c.encode('webp', 88);
      pics.set(key, pic);
      if (pics.size > 600) pics.delete(pics.keys().next().value!);
    }
    return reply.type('image/webp').header('cache-control', 'public, max-age=3600').send(pic);
  });

  // ---------- the switch and the pages ----------
  app.get('/api/racing/public-site', async () => ({ on: publicSiteOn(db) }));
  app.put<{ Body: { on?: boolean } }>('/api/racing/public-site', async (req) => { setPublicSite(db, !!req.body?.on); return { on: publicSiteOn(db) }; });
  const page = async (_req: FastifyRequest, reply: FastifyReply) => {
    const file = webDist ? `${webDist}/live.html` : '';
    if (!file || !fs.existsSync(file)) throw notFound('Page');
    return reply.type('text/html').header('cache-control', 'no-cache').send(fs.createReadStream(file));
  };
  app.get('/live', page);
  app.get('/live/*', page);
}
