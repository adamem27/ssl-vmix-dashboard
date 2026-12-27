// A dashboard with something of everything in it, for the tests that walk through all its routes.
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { setup, seedTeam } from '../helpers.js';
import { buildApp } from '../../src/app.js';
import * as fleets from '../../src/services/fleets.js';
import * as m from '../../src/services/racing/manage.js';
import { Racing } from '../../src/services/racing/service.js';

const M = 1 / 111_195;
export const T0 = Date.now() - 10 * 60_000;

/** Everything the app answers, as registered: [method, url]. */
export function routesOf(app: FastifyInstance): [string, string][] {
  const out: [string, string][] = [], path: string[] = [];
  for (const line of app.printRoutes({ commonPrefix: false }).split('\n')) {
    const x = /^((?:│   |    )*)(?:├── |└── )(.*?)(?: \(([A-Z, ]+)\))?$/.exec(line);
    if (!x) continue;
    const depth = x[1].length / 4;
    path.length = depth; path[depth] = x[2];
    if (x[3]) for (const k of x[3].split(', ')) if (k !== 'HEAD' && k !== 'OPTIONS') out.push([k, path.join('')]);
  }
  return out;
}

export async function fullWorld() {
  const s = setup(async () => { throw new Error('no network in the tests'); });
  const crews = ['ESP', 'FRA', 'CAN', 'LTU'].map((c) => seedTeam(s.db, c, [`Ann ${c}`, `Bob ${c}`, `Cid ${c}`]));
  const teams = crews.map((c) => c.teamId);
  const setId = fleets.createSet(s.db, s.eventId, '1/32 Finals'), fleetId = fleets.createFleet(s.db, setId, 'R1 A');
  teams.forEach((t, i) => fleets.placeTeam(s.db, setId, { teamId: t, fleetId, position: i + 1 }));
  const trackers = teams.map((_, i) => m.ensureTracker(s.db, `86000000000000${i}`, { label: `T${i + 1}` }));
  teams.forEach((t, i) => m.setTeamTracker(s.db, s.eventId, t, 1, trackers[i]));
  const mark = (name: string, x: number, y: number, role = 'mark') => m.saveMark(s.db, s.eventId, { name, role, lat: y * M, lon: x * M }) as number;
  const pin = mark('Pin', -100, 0, 'pin'), boat = mark('Boat', 100, 0, 'committee'), m1 = mark('M1', 0, 500);
  const race = m.createRace(s.db, { fleetId, scheduledStart: T0 }), empty = m.createRace(s.db, { name: 'Nothing in it' });
  m.setCourse(s.db, race, [{ kind: 'start_line', mark_a_id: pin, mark_b_id: boat, label: 'Start' }, { kind: 'mark', mark_a_id: m1, label: 'M1' }, { kind: 'finish_line', mark_a_id: pin, mark_b_id: boat, label: 'Finish' }]);
  trackers.forEach((k, i) => m.insertFixes(s.db, k, Array.from({ length: 300 }, (_, n) => ({ t: T0 - 20_000 + n * 1000, lat: (n < 125 ? -20 + 4.5 * n : 540 - 4.5 * (n - 125)) * M, lon: (i * 8 - 12) * M, sogKn: 9, cog: 0, battery: 80 - i }))));
  const message = m.addMessage(s.db, race, { body: 'Welcome' });
  m.addWind(s.db, race, { direction: 0, speedKn: 12 } as never);
  const racing = new Racing(s.db, { trackPort: null, assetsDir: s.ctx.assetsDir } as never);
  const app = await buildApp({ db: s.db, assetsDir: s.ctx.assetsDir, sync: s.sync, racing } as never);
  await app.ready();
  const ids: Record<string, string> = { team: teams[0], sailor: crews[0].sailorIds[0], event: s.eventId, set: setId, fleet: fleetId, race: String(race), empty: String(empty), mark: String(m1), tracker: String(trackers[0]), message: String(message) };
  const close = async () => { racing.stop(); await app.close(); s.db.close(); fs.rmSync(s.dir, { recursive: true, force: true }); };
  return { ...s, app, racing, teams, crews, setId, fleetId, trackers, marks: { pin, boat, m1 }, race, empty, ids, close };
}

/** Every field name the routes read from a body or a query, from the source itself, so that a new one is covered too. */
export function fieldNames(): string[] {
  const names = new Set<string>(), walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  for (const f of walk(path.join(import.meta.dirname, '../../src')).filter((x) => /app\.ts|[rR]outes\.ts|manage|setup|events|copy|trackerInfo|profile/.test(x))) {
    const t = fs.readFileSync(f, 'utf8');
    for (const x of t.matchAll(/(?:\bb|\bp|body|query|input|patch|row)\)?\??\.([a-zA-Z_]\w*)/g)) names.add(x[1]);
    for (const x of t.matchAll(/\b([a-zA-Z_]\w*): (?:z\.|str\(|id\b)/g)) names.add(x[1]);
  }
  return [...names].filter((n) => !['parse', 'map', 'filter', 'length', 'slice', 'push'].includes(n));
}
