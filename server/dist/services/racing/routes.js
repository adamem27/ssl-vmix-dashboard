import { activeEvent } from '../../db/db.js';
import { badRequest, notFound } from '../errors.js';
import { georacingCompat } from './compat.js';
import { buildCourse, TEMPLATES } from './courses.js';
import { CLASSES } from './formats.js';
import { feedHttp } from './feed3d.js';
import { expand, groupRaces } from './importers/georacingExport.js';
import { importGeoracing } from './importGeoracing.js';
import { raceTitle } from './live.js';
import * as m from './manage.js';
import * as courses from './raceCourses.js';
import * as events from './events.js';
import * as setup from './setup.js';
import * as trackers from './trackerInfo.js';
import { forgetProfile, setProfile } from './profile.js';
import { signals, trackerMessages } from './signals.js';
import { autoResults, resendResults, setAutoResults } from './raceday.js';
import { failoverS, setFailoverS } from './failover.js';
import { timeOr } from './check.js';
import { tile } from './tiles.js';
import { findPlace } from './findPlace.js';
import * as testRace from './testRace.js';
import { networkView } from './network.js';
const id = (v) => { const n = Number(v); if (!Number.isInteger(n) || n <= 0)
    throw badRequest('Bad id.'); return n; };
const ms = timeOr;
export function registerRacingRoutes(app, db, racing) {
    const live = racing.live;
    const changed = (raceId) => live.invalidate(raceId);
    const decided = (raceId) => resendResults(db, live, raceId); // the committee changed a boat's result
    // ---------- overview, trackers, marks ----------
    app.get('/api/racing/overview', async (req) => ({ ...m.overview(db, live, req.query?.event || undefined), receiver: racing.stats, relay: racing.relay.status(), copy: racing.isCopy, autoResults: autoResults(db), failoverS: failoverS(db), simulating: racing.sim.running() }));
    // the addresses other computers open this dashboard with, and the trackers received in the cloud
    app.get('/api/racing/network', async () => networkView(app.server.address()));
    app.get('/api/racing/relay', async () => racing.relay.status());
    app.put('/api/racing/relay', async (req) => racing.relay.set(req.body ?? {}));
    app.get('/api/racing/classes', async () => CLASSES);
    app.get('/api/racing/templates', async () => TEMPLATES);
    app.get('/api/racing/events', async () => events.eventList(db));
    app.post('/api/racing/events', async (req) => ({ id: events.createEvent(db, req.body ?? {}) }));
    app.patch('/api/racing/events/:id', async (req) => { events.updateEvent(db, String(req.params.id), req.body ?? {}); changed(); return { ok: true }; });
    app.post('/api/racing/events/:id/current', async (req) => { events.setCurrentEvent(db, String(req.params.id)); changed(); return { ok: true }; });
    app.delete('/api/racing/events/:id', async (req) => { events.deleteEvent(db, String(req.params.id)); return { ok: true }; });
    app.get('/api/racing/schedule', async (req) => events.schedule(db, live, req.query?.event || undefined));
    app.get('/api/racing/races', async (req) => {
        const o = m.overview(db, live, req.query?.event || undefined);
        return [...o.stages.flatMap((s) => s.groups.flatMap((g) => g.races.map((r) => ({ ...r, name: `${s.name} · ${r.name}` })))), ...o.otherRaces].map((r) => ({ id: r.id, name: r.name, startAt: r.startAt ? new Date(r.startAt).toISOString() : null, state: r.state }));
    });
    app.get('/api/racing/trackers', async (req) => m.listTrackers(db, m.overview(db, live, req.query?.event || undefined).event.id));
    app.post('/api/racing/trackers', async (req) => ({ id: trackers.addTracker(db, req.body ?? {}) }));
    app.get('/api/racing/tracker-details', async () => trackers.trackerDetails(db));
    app.post('/api/racing/trackers/import', async (req) => { const r = trackers.importTrackers(db, req.body?.rows); changed(); return r; });
    app.post('/api/racing/trackers/profile', async (req) => { const r = setProfile(db, req.body ?? {}); return { ...r, sent: racing.sendProfiles(r.set) }; });
    app.delete('/api/racing/trackers/:id/profile', async (req) => { forgetProfile(db, id(req.params.id)); return { ok: true }; });
    app.delete('/api/racing/trackers/:id', async (req) => { trackers.deleteTracker(db, id(req.params.id)); changed(); return { ok: true }; });
    app.patch('/api/racing/trackers/:id', async (req) => { trackers.updateTracker(db, id(req.params.id), req.body ?? {}); changed(); return { ok: true }; });
    app.put('/api/racing/teams/:teamId/trackers/:slot', async (req) => {
        const ev = m.overview(db, live).event.id;
        m.setTeamTracker(db, String(req.query?.event ?? req.body?.eventId ?? ev), String(req.params.teamId), Number(req.params.slot), req.body?.trackerId == null || req.body.trackerId === '' ? null : id(req.body.trackerId));
        return { ok: true };
    });
    app.post('/api/racing/teams/:teamId/main-tracker', async (req) => { m.makeMainTracker(db, m.overview(db, live).event.id, String(req.params.teamId), Number(req.body?.slot)); changed(); return { ok: true }; });
    app.get('/api/racing/signals', async (req) => {
        const raceId = req.query?.race ? id(req.query.race) : undefined;
        return { now: Date.now(), rows: signals(db, raceId ? m.getRace(db, raceId).event_id : activeEvent(db).id, raceId) };
    });
    app.get('/api/racing/trackers/:id/messages', async (req) => trackerMessages(db, id(req.params.id)));
    app.get('/api/racing/marks', async () => m.listMarks(db, m.overview(db, live).event.id));
    app.post('/api/racing/marks', async (req) => { const r = m.saveMark(db, m.overview(db, live, req.query?.event || undefined).event.id, req.body ?? {}); changed(); return { id: r }; });
    app.patch('/api/racing/marks/:id', async (req) => { const k = id(req.params.id); m.saveMark(db, m.markEvent(db, k), { ...(req.body ?? {}), id: k }); changed(); return { ok: true }; });
    app.delete('/api/racing/marks/:id', async (req) => { const k = id(req.params.id); m.deleteMark(db, m.markEvent(db, k), k); changed(); return { ok: true }; });
    // ---------- setup of an event, whichever is current ----------
    const change = (method, url, f) => app[method](`/api/racing/events/:id/${url}`, async (req) => { const r = f(setup.checkEvent(db, String(req.params.id)), req); changed(); return r ?? { ok: true }; });
    change('post', 'participants', (e, req) => setup.addParticipants(db, e, req.body ?? {}));
    change('patch', 'participants/:teamId', (e, req) => setup.updateParticipant(db, e, String(req.params.teamId), req.body ?? {}));
    change('delete', 'participants/:teamId', (e, req) => setup.removeParticipant(db, e, String(req.params.teamId)));
    change('post', 'stages', (e, req) => ({ id: setup.createStage(db, e, req.body ?? {}) }));
    change('post', 'stages/:setId/fill', (e, req) => ({ placed: setup.fillStage(db, e, String(req.params.setId), req.body ?? {}) }));
    change('post', 'trackers/fill', (e) => ({ placed: setup.fillTrackers(db, e) }));
    change('post', 'trackers/clear', (e) => setup.clearTrackers(db, e));
    change('post', 'marks/standard', (e) => ({ added: setup.standardMarks(db, e) }));
    change('put', 'course', (e, req) => ({ races: setup.setEventCourse(db, e, req.body?.course ?? null, req.body?.apply) }));
    change('put', 'test-course', (e, req) => { testRace.saveTestCourse(db, e, req.body); });
    change('post', 'test-race', (e, req) => testRace.startTestRace(db, racing.sim, e, req.body ?? {}));
    change('post', 'copy', (e, req) => setup.copySetup(db, String(req.body?.from ?? ''), e, req.body ?? {}));
    app.get('/api/racing/find-place', async (req) => findPlace(String(req.query?.q ?? '')));
    app.get('/tiles/:style/:z/:x/:y', async (req, reply) => {
        const p = req.params, data = await tile(String(p.style), Number(p.z), Number(p.x), Number(String(p.y).replace(/\.png$/, '')));
        if (!data)
            return reply.status(404).header('cache-control', 'no-store').send();
        return reply.type(data[0] === 0xff ? 'image/jpeg' : 'image/png').header('cache-control', 'public, max-age=604800').send(data);
    });
    // ---------- race day ----------
    app.put('/api/racing/auto-results', async (req) => { setAutoResults(db, !!req.body?.on); return { on: autoResults(db) }; });
    // after how long a silent tracker gives way to the next one: seconds, or auto
    app.put('/api/racing/failover', async (req) => { setFailoverS(db, req.body?.seconds); changed(); return { seconds: failoverS(db) }; });
    app.post('/api/racing/rehearsal', async (req) => ({ id: racing.sim.start({ fleetId: req.body?.fleetId || null, startInS: Number(req.body?.startInS) || 60, laps: Number(req.body?.laps) || 1 }) }));
    // ---------- races ----------
    app.post('/api/racing/races', async (req) => {
        const b = req.body ?? {};
        return { id: m.createRace(db, { fleetId: b.fleetId || null, raceNo: b.raceNo ? Number(b.raceNo) : undefined, name: b.name ?? '', scheduledStart: ms(b.scheduledStart), copyCourseFrom: b.copyCourseFrom ? id(b.copyCourseFrom) : null }) };
    });
    app.post('/api/racing/plan', async (req) => ({ ids: m.planRaces(db, (Array.isArray(req.body?.races) ? req.body.races : []).map((r) => ({ fleetId: String(r?.fleetId ?? ''), scheduledStart: ms(r?.scheduledStart) }))) }));
    app.post('/api/racing/stages/:setId/races', async (req) => ({ ids: m.createStageRaces(db, String(req.params.setId), { firstStart: ms(req.body?.firstStart), everyMin: Number(req.body?.everyMin) || 15 }) }));
    app.get('/api/racing/races/:id', async (req) => {
        const r = m.getRace(db, id(req.params.id));
        const f = r.fleet_id ? db.prepare('SELECT f.name, s.name AS stage, s.id AS setId FROM fleets f JOIN fleet_sets s ON s.id = f.fleet_set_id WHERE f.id = ?').get(r.fleet_id) : null;
        const teams = r.fleet_id ? db.prepare('SELECT t.id, t.code, t.name FROM fleet_slots fs JOIN teams t ON t.id = fs.team_id WHERE fs.fleet_id = ? ORDER BY fs.position').all(r.fleet_id) : [];
        return { ...r, title: raceTitle({ name: r.name, group: f?.name, stage: null, race_no: r.race_no }), group: f?.name ?? null, stage: f?.stage ?? null, setId: f?.setId ?? null, groupTeams: teams, boats: m.raceBoats(db, r.id), course: m.coursePoints(db, r.id), courses: courses.listCourses(db, r.id), marks: m.listMarks(db, r.event_id) };
    });
    app.patch('/api/racing/races/:id', async (req) => { const r = m.updateRace(db, id(req.params.id), req.body ?? {}); changed(r.id); if (req.body?.status === 'finished')
        decided(r.id); return r; });
    app.delete('/api/racing/races/:id', async (req) => { racing.sim.stop(id(req.params.id)); m.deleteRace(db, id(req.params.id)); changed(); return { ok: true }; });
    app.post('/api/racing/races/:id/duplicate', async (req) => ({ id: m.duplicateRace(db, id(req.params.id)) }));
    app.post('/api/racing/races/:id/boats/fill', async (req) => {
        const r = id(req.params.id);
        const added = m.addGroupBoats(db, r), trackers = m.applyTeamTrackers(db, r);
        changed(r);
        return { added, trackers };
    });
    app.put('/api/racing/races/:id/boats/:teamId', async (req) => {
        const r = id(req.params.id);
        const b = req.body ?? {}, team = String(req.params.teamId);
        m.setBoat(db, r, team, { ...b, from: b.from === 'now' ? 'now' : 'start' });
        // a tracker changed on the water stays on that boat for the races ahead
        if (b.ahead)
            for (const slot of [1, 2, 3])
                if (b[`tracker${slot}_id`] !== undefined)
                    m.setTeamTracker(db, m.getRace(db, r).event_id, team, slot, b[`tracker${slot}_id`]);
        if (b.ahead)
            changed();
        decided(r);
        return { ok: true };
    });
    app.delete('/api/racing/races/:id/boats/:teamId', async (req) => { const r = id(req.params.id); m.removeBoat(db, r, String(req.params.teamId)); decided(r); return { ok: true }; });
    app.put('/api/racing/races/:id/course', async (req) => { const r = id(req.params.id); m.setCourse(db, r, Array.isArray(req.body?.points) ? req.body.points : []); changed(r); return m.coursePoints(db, r); });
    app.post('/api/racing/races/:id/course/template', async (req) => { const r = id(req.params.id); m.courseFromTemplate(db, r, req.body ?? {}); changed(r); return m.coursePoints(db, r); });
    app.post('/api/racing/races/:id/course/copy', async (req) => { const r = id(req.params.id); m.copyCourse(db, id(req.body?.from), r); changed(r); return m.coursePoints(db, r); });
    // courses waiting in the wings: made from a template or as a copy, put in use with one press
    app.post('/api/racing/races/:id/courses', async (req) => {
        const r = id(req.params.id), b = req.body ?? {};
        m.getRace(db, r);
        let points;
        if (b.template)
            try {
                points = buildCourse(b).map((p) => ({ ...p, direction: p.kind === 'gate' || p.kind === 'finish_line' ? 'any' : null }));
            }
            catch (e) {
                throw badRequest(e.message);
            }
        return { id: courses.addCourse(db, r, b.name, points ? { points } : { id: Number(b.from) || 0 }) };
    });
    app.patch('/api/racing/races/:id/courses/:courseId', async (req) => { courses.renameCourse(db, id(req.params.id), Number(req.params.courseId), req.body?.name); return { ok: true }; });
    app.delete('/api/racing/races/:id/courses/:courseId', async (req) => { courses.deleteCourse(db, id(req.params.id), id(req.params.courseId)); return { ok: true }; });
    app.post('/api/racing/races/:id/courses/:courseId/use', async (req) => { const r = id(req.params.id); courses.useCourse(db, r, id(req.params.courseId)); changed(r); return { ok: true }; });
    app.post('/api/racing/races/:id/shorten', async (req) => {
        const r = id(req.params.id), c = courses.shortenCourse(db, r, Number(req.body?.at), req.body?.how === 'line' ? 'line' : 'here');
        m.addMessage(db, r, { body: 'Shortened course' });
        changed(r);
        return c;
    });
    app.put('/api/racing/races/:id/hidden', async (req) => { const r = id(req.params.id); m.setHidden(db, r, req.body?.layers, !!req.body?.all); changed(req.body?.all ? undefined : r); return { ok: true }; });
    app.get('/api/racing/races/:id/checks', async (req) => live.checks(id(req.params.id)) ?? Promise.reject(notFound('Race')));
    app.post('/api/racing/races/:id/wind', async (req) => { const r = id(req.params.id); m.addWind(db, r, { direction: Number(req.body?.direction), speedKn: req.body?.speedKn ?? null, gustKn: req.body?.gustKn ?? null, note: req.body?.note ?? '', at: ms(req.body?.at) ?? undefined }); changed(r); return { ok: true }; });
    app.post('/api/racing/races/:id/messages', async (req) => { const r = id(req.params.id); const x = m.addMessage(db, r, req.body ?? {}); changed(r); return { id: x }; });
    app.delete('/api/racing/messages/:id', async (req) => { m.deleteMessage(db, id(req.params.id)); changed(); return { ok: true }; });
    app.put('/api/racing/races/:id/passings', async (req) => { const r = id(req.params.id); m.setPassing(db, r, String(req.body?.teamId), Number(req.body?.waypointNo), ms(req.body?.at)); decided(r); return { ok: true }; });
    app.post('/api/racing/races/:id/boats/:teamId/started-fine', async (req) => { const r = id(req.params.id); m.startedFine(db, r, req.params.teamId); decided(r); return { ok: true }; });
    app.post('/api/racing/races/:id/results', async (req) => m.sendResults(db, live, id(req.params.id)));
    // ---------- live data (player, race office) ----------
    app.get('/api/racing/races/:id/live', async (req) => live.snapshot(id(req.params.id)) ?? Promise.reject(notFound('Race')));
    app.get('/api/racing/races/:id/tracks', async (req) => live.tracks(id(req.params.id), Number(req.query?.since ?? 0)) ?? Promise.reject(notFound('Race')));
    app.get('/api/racing/races/:id/analytics', async (req) => live.analysis(id(req.params.id)) ?? Promise.reject(notFound('Race')));
    app.get('/api/racing/races/:id/feed/:what', async (req) => {
        const what = String(req.params.what);
        if (what !== 'scene' && what !== 'frames')
            throw notFound('Feed');
        return feedHttp(live, id(req.params.id), what, new URLSearchParams(req.query ?? {})) ?? Promise.reject(notFound('Race data'));
    });
    app.get('/api/racing/races/:id/results.csv', async (req, reply) => {
        const snap = live.snapshot(id(req.params.id));
        if (!snap)
            throw notFound('Race');
        const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const lines = [['Rank', 'Code', 'Team', 'Status', 'Finish', 'Elapsed s', 'Penalty s', 'Corrected s'].join(','), ...snap.actors.map((a) => [a.rank ?? '', a.sail, q(a.name), a.committeeStatus ?? a.status, a.finishedAt ?? '', a.elapsedS ?? '', a.penaltyS || '', a.correctedS ?? ''].join(','))];
        reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="race-${snap.race.id}.csv"`);
        return lines.join('\n');
    });
    app.get('/api/racing/races/:id/tracks.gpx', async (req, reply) => {
        const raceId = id(req.params.id);
        const snap = live.snapshot(raceId), tr = live.tracks(raceId, 0);
        if (!snap || !tr)
            throw notFound('Race');
        const x = (s) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);
        const trks = snap.actors.map((a) => `<trk><name>${x(a.sail)} ${x(a.name)}</name><trkseg>${(tr.actors[a.id] ?? []).map((p) => `<trkpt lat="${p[1]}" lon="${p[2]}"><time>${new Date(p[0]).toISOString()}</time></trkpt>`).join('')}</trkseg></trk>`);
        reply.header('content-type', 'application/gpx+xml; charset=utf-8').header('content-disposition', `attachment; filename="race-${raceId}.gpx"`);
        return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="ssl-dashboard" xmlns="http://www.topografix.com/GPX/1/1"><metadata><name>${x(snap.race.name)}</name></metadata>${trks.join('')}</gpx>`;
    });
    // ---------- Georacing-compatible API (other graphics, the recorder) ----------
    app.get('/gr', async (req, reply) => {
        const q = req.query ?? {};
        const [status, body] = georacingCompat(db, live, { event: q.event ?? null, race: q.race ?? null, data: String(q.data ?? ''), raw: q.raw ?? null, start_number: q.start_number ?? null });
        reply.header('access-control-allow-origin', '*');
        return reply.status(status).send(body ?? '');
    });
    app.get('/gr/', async (req, reply) => reply.redirect(`/gr?${req.url.split('?')[1] ?? ''}`));
    // ---------- import of a Georacing export (zip) ----------
    app.post('/api/racing/import', { bodyLimit: 600 * 1024 * 1024 }, async (req) => {
        const body = req.body;
        if (!body?.length)
            throw badRequest('Send the zip file.');
        const name = String(req.query?.name || 'export.zip');
        let files;
        try {
            files = expand([{ name: /\.zip$/i.test(name) ? name : name + '.zip', data: new Uint8Array(body) }]);
        }
        catch {
            throw badRequest('This is not a zip file.');
        }
        const parsed = groupRaces(files);
        if (!parsed.length)
            throw badRequest('No race found: a Georacing export has a "<race>_elements.gpx" file next to the boats\' files.');
        const res = importGeoracing(db, parsed);
        changed();
        return res;
    });
}
