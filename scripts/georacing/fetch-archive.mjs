#!/usr/bin/env node
// Downloads everything GeoRacing still serves for finished races: static resources, the last live/ranks frame
// and the per-minute raw GPS archives (positions/YYYY_MM_DD__HH_MM__positions). These files are the input
// of the TRACKING GFX replay (a real race played back second by second).
//
//   node scripts/georacing/fetch-archive.mjs --event 102236              (every race of the event)
//   node scripts/georacing/fetch-archive.mjs --event 102236 --race 103588
//
// Token: --token, env GEORACING_TOKEN, or data/georacing-token.txt. Files already downloaded are skipped.
// Output: data/tracking/archive/<event>/<raceId>_<race name>/
//   race.json actors.json courses.json splittimes.json live.json ranks.json
//   positions/<YYYY_MM_DD__HH_MM>.json   raw GPS, one file per minute
//   summary.json                         what was downloaded
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, readToken, makeClient, parseJson, isEmptyBody, sleep, log, safeName, repoRoot } from './common.mjs';

const args = parseArgs();
const token = readToken(args);
const eventId = String(args.event || '');
if (!token || !eventId) {
  console.error('Usage: node scripts/georacing/fetch-archive.mjs --event <EVENT_ID> [--race id,id] [--out dir] [--base url]');
  process.exit(1);
}
const onlyRaces = typeof args.race === 'string' ? new Set(args.race.split(',').map((s) => s.trim()).filter(Boolean)) : null;
const outRoot = path.resolve(typeof args.out === 'string' ? args.out : path.join(repoRoot, 'data', 'tracking', 'archive'), safeName(eventId));
const { get } = makeClient({ token, base: typeof args.base === 'string' ? args.base : undefined, timeoutMs: 20000 });

const MAX_EMPTY_AFTER_DATA = 3; // stop after this many empty minutes once data was seen
const MAX_MINUTES = 6 * 60; // safety cap per race

async function getRetry(params, tries = 3) {
  for (let i = 0; i < tries; i++) {
    const res = await get(params);
    if (!res.error && res.status === 200) return res;
    log(`  ${params.data}: ${res.error || 'HTTP ' + res.status}${i < tries - 1 ? ', retrying' : ''}`);
    await sleep(1000 * (i + 1));
  }
  return null;
}

const minuteName = (d) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}_${p(d.getUTCMonth() + 1)}_${p(d.getUTCDate())}__${p(d.getUTCHours())}_${p(d.getUTCMinutes())}`;
};

/** Latest finish time in the final live frame, if every boat finished. */
function lastFinish(liveText) {
  const j = parseJson(liveText);
  const boats = ((Array.isArray(j) ? j[0] : null)?.positions || []).filter((p) => Number(p.type) === 1);
  const times = boats.map((p) => Date.parse(p.ftime)).filter((n) => !Number.isNaN(n));
  return times.length && times.length === boats.length ? Math.max(...times) : NaN;
}

async function fetchRace(r) {
  const dir = path.join(outRoot, `${r.id}_${safeName(r.name)}`);
  fs.mkdirSync(path.join(dir, 'positions'), { recursive: true });
  log(`race ${r.id} "${r.name}" ${r.start_time} -> ${dir}`);
  const files = {};
  for (const data of ['race', 'actors', 'courses', 'splittimes', 'live', 'ranks']) {
    const res = await getRetry({ event: eventId, race: r.id, data });
    if (!res) continue;
    fs.writeFileSync(path.join(dir, `${data}.json`), res.text);
    files[data] = res.text.length;
  }

  // Minute range: from available_time (or 15 min before start) until the last finish + 5 min, else end_time / now.
  const start = Math.min(Date.parse(r.available_time) || Infinity, (Date.parse(r.start_time) || Infinity) - 15 * 60_000);
  const liveText = fs.existsSync(path.join(dir, 'live.json')) ? fs.readFileSync(path.join(dir, 'live.json'), 'utf8') : '';
  const finish = lastFinish(liveText);
  const end = Math.min(Number.isNaN(finish) ? Infinity : finish + 5 * 60_000, Date.parse(r.end_time) || Infinity, Date.now());
  let seen = false;
  let emptyRun = 0;
  let minutes = 0;
  let bytes = 0;
  let points = 0;
  for (let t = Math.floor(start / 60_000) * 60_000; t <= end && minutes < MAX_MINUTES; t += 60_000) {
    minutes++;
    const name = minuteName(new Date(t));
    const file = path.join(dir, 'positions', `${name}.json`);
    let text;
    if (fs.existsSync(file)) {
      text = fs.readFileSync(file, 'utf8');
    } else {
      const res = await getRetry({ event: eventId, race: r.id, raw: 1, data: `positions/${name}__positions` });
      if (!res) continue;
      text = res.text;
      if (!isEmptyBody(text)) fs.writeFileSync(file, text);
      await sleep(150);
    }
    if (isEmptyBody(text)) {
      if (seen && ++emptyRun >= MAX_EMPTY_AFTER_DATA) break;
      continue;
    }
    seen = true;
    emptyRun = 0;
    bytes += text.length;
    const j = parseJson(text);
    if (Array.isArray(j)) points += j.reduce((n, e) => n + (e.positions?.length || 0), 0);
  }
  const summary = { event: eventId, race: r.id, name: r.name, start_time: r.start_time, files, minutesTried: minutes, positionsBytes: bytes, positionsPoints: points, downloadedAt: new Date().toISOString() };
  fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify(summary, null, 2));
  log(`  done: ${points} GPS points, ${(bytes / 1e6).toFixed(1)} MB of positions`);
}

async function main() {
  const res = await getRetry({ event: eventId, data: 'races' });
  if (!res) process.exit(1);
  const list = parseJson(res.text) || [];
  fs.mkdirSync(outRoot, { recursive: true });
  fs.writeFileSync(path.join(outRoot, 'races.json'), res.text);
  const ev = await getRetry({ event: eventId, data: 'event' });
  if (ev) fs.writeFileSync(path.join(outRoot, 'event.json'), ev.text);
  const todo = list
    .filter((r) => !onlyRaces || onlyRaces.has(String(r.id)))
    .filter((r) => Date.parse(r.start_time) < Date.now())
    .sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time));
  log(`event ${eventId}: ${list.length} races, downloading ${todo.length} that already started`);
  for (const r of todo) await fetchRace(r);
  log('all done');
}

main().catch((e) => {
  console.error(e?.stack || e);
  process.exit(1);
});
