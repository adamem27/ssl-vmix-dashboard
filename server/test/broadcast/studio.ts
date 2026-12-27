// A broadcast day in one call: two groups with crews and results, people, schedule, tickers, a simulated tracked race, and
// a vMix with every title of the registry loaded.
import fs from 'node:fs';
import { setup, seedTeam } from '../helpers.js';
import { setSetting } from '../../src/db/db.js';
import { createFleet, createSet, placeTeam } from '../../src/services/fleets.js';
import { createGraphicSet, ensurePresets } from '../../src/services/graphicSets.js';
import { createPerson, createScheduleItem, setWeather } from '../../src/services/general.js';
import { saveLineup } from '../../src/services/lineups.js';
import { LowerThirds, setLtConfig } from '../../src/services/lowerthirds.js';
import { saveResults } from '../../src/services/results.js';
import { DEFAULT_GRAPHICS, setShowConfig, Show } from '../../src/services/show.js';
import { setVmixUrl } from '../../src/services/vmixResults.js';
import { setCurrentStage } from '../../src/services/workbookSheets.js';
import { todayIn } from '../../src/services/dates.js';
import { setTrackingConfig, TrackingEngine } from '../../src/services/tracking/engine.js';
import { BOARD_FIELDS, FakeInput, TRACK_FIELDS, VMix } from './vmix.js';

export function allTitles(): FakeInput[] {
  const names = new Set<string>();
  for (const g of DEFAULT_GRAPHICS) for (const n of g.inputs) names.add(n.replace('{n}', '4').replace('{crew}', '9'));
  for (const n of [2, 3, 4]) names.add(`ssl_trk_projected_${n}`);
  for (const n of ['lowerthird_photo', 'lowerthird_no_photo']) names.add(n);
  return [{ title: 'Camera 1', type: 'Capture' }, { title: 'Camera 2', type: 'Capture' }, ...[...names].map((title) => ({ title, type: /CBVela|race.?committee/i.test(title) ? 'Video' : 'GT', fields: /^ssl_trk/.test(title) ? TRACK_FIELDS : BOARD_FIELDS }))];
}

export const SLOTS = ['Tactician', 'Helm', 'Main', 'Trimmer1', 'Trimmer', 'Grinder', 'Pit', 'Midbow', 'Bow'];

export function studio(opts: { titles?: FakeInput[] } = {}) {
  const s = setup();
  const codes = [['ESP', 'BRA', 'GBR', 'ITA'], ['FRA', 'POL', 'SUI', 'NED']];
  const crews = codes.map((g) => g.map((c) => seedTeam(s.db, c, SLOTS.map((x, i) => `${x}n${i} ${c}son`))));
  const setId = createSet(s.db, s.eventId, '1/8 Finals');
  const fleets = codes.map((_, i) => createFleet(s.db, setId, `Group ${'AB'[i]}`, 4));
  crews.forEach((g, i) => {
    g.forEach((t, k) => {
      placeTeam(s.db, setId, { teamId: t.teamId, fleetId: fleets[i], position: k + 1 });
      saveLineup(s.ctx, s.eventId, t.teamId, { rows: SLOTS.map((slot, n) => ({ slot, sailorId: t.sailorIds[n], firstName: `${slot}n${n}`, lastName: `${codes[i][k]}son`, number: String(n + 1) })) } as never);
    });
    saveResults(s.db, fleets[i], { rows: g.map((t, k) => ({ teamId: t.teamId, races: [String(4 - k), String(k + 1)] })) } as never);
  });
  setCurrentStage(s.db, s.eventId, setId);
  setSetting(s.db, 'paths.vmixAssetsRoot', 'D:\\SSL');
  const today = todayIn('UTC');
  ['A', 'B'].forEach((g, i) => createScheduleItem(s.db, s.eventId, { date: today, time: `1${2 + i}:00`, race: '1', fleet: `Group ${g}` } as never));
  setWeather(s.db, { windSpeed: '12', windDirection: 'NW', airTemp: '21' });
  const people = [createPerson(s.db, s.eventId, { name: 'Ada', surname: 'Voice', role: 'Host commentator', language: 'English', title: 'Host' }), createPerson(s.db, s.eventId, { name: 'Bo', surname: 'Wind', role: 'Guest commentator', language: 'English', title: 'Guest' })];
  ensurePresets(s.db, s.eventId);
  ['Wind delay', 'Racing now'].forEach((n) => { createGraphicSet(s.db, s.eventId, 'ticker', n, { items: `${n.toUpperCase()}\nSecond line` }); createGraphicSet(s.db, s.eventId, 'tickertop', n, { items: n }); });
  createGraphicSet(s.db, s.eventId, 'announcement', 'Own words', { text: 'BOAT CAPSIZED & SAFE', deck: 'often' });
  setVmixUrl(s.db, 'http://127.0.0.1:8088');
  setLtConfig(s.db, { companionUrl: 'http://127.0.0.1:8000' });
  setShowConfig(s.db, { fleetId: fleets[0], breakOutMs: 0, flagChangeMs: 0 });
  const vmix = new VMix(opts.titles ?? allTitles());
  const log: string[] = [];
  const lt = new LowerThirds(s.ctx, vmix.fetcher, (m) => log.push(m));
  const show = new Show(s.ctx, lt, vmix.fetcher, (m) => log.push(m));
  setTrackingConfig(s.db, { enabled: true, fleetId: fleets[0] });
  const engine = new TrackingEngine(s.ctx, show);
  engine.replay({ kind: 'synthetic', startInS: 0 });
  engine.control({ fromStartS: 300 });
  /** the labels still on their way to Companion first: they read the database */
  const close = async () => { show.stopRotation(); engine.stop(); await show.pushLabels(true); s.db.close(); fs.rmSync(s.dir, { recursive: true, force: true }); };
  return { ...s, crews, setId, fleets, people, vmix, lt, show, engine, log, close };
}
export type Studio = ReturnType<typeof studio>;

/** Every key of both decks and of the pages behind them, once per action. */
export function deckActions(show: Show): { action: string; where: string; text: string }[] {
  const seen = new Map<string, { action: string; where: string; text: string }>();
  for (const p of show.pages()) p.keys.forEach((row, r) => row.forEach((k, c) => { if (k && !seen.has(k.action)) seen.set(k.action, { action: k.action, where: `${p.page}/${r}/${c}`, text: k.text.replace(/\s+/g, ' ') }); }));
  return [...seen.values()];
}
/** A sentence for the operator, not a programming error. */
export const readable = (m: string) => m.length > 8 && !/undefined|NaN|Cannot read|is not a function|\[object|SQLITE|null/.test(m);
