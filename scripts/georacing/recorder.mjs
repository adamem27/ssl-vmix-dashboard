#!/usr/bin/env node
// GeoRacing live recorder.
//
// Saves what the GeoRacing API returns during a race, second by second, so that the TRACKING GFX module
// can later be tested by replaying a real race. Standalone: it does not touch the dashboard or its database.
//
//   node scripts/georacing/recorder.mjs --event 102239
//   node scripts/georacing/recorder.mjs --event 102239 --race 103592,103594   (only these races)
//   node scripts/georacing/recorder.mjs --event 102239 --race 103592 --force  (record even outside the live window)
//
// Token: --token, env GEORACING_TOKEN, or the file data/georacing-token.txt (data/ is git-ignored).
// Output: data/tracking/rec/<event>/<raceId>_<race name>/
//   stream.ndjson   one line per CHANGED response: {"t": fetch time, "data": resource, "status", "ms", "body": raw text}
//   static/*.json   race, actors, courses, races snapshots (a new file each time one changes)
//   polls.ndjson    one line per minute with request counts, errors and latency (to see how often data really changes)
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, readToken, makeClient, parseJson, isEmptyBody, sleep, log, safeName, repoRoot } from './common.mjs';

const args = parseArgs();
const token = readToken(args);
const eventId = String(args.event || '');
if (!token || !eventId) {
  console.error('Usage: node scripts/georacing/recorder.mjs --event <EVENT_ID> [--race id,id] [--force] [--out dir] [--base url]');
  console.error('Token: --token, env GEORACING_TOKEN, or data/georacing-token.txt');
  process.exit(1);
}
const onlyRaces = typeof args.race === 'string' ? new Set(args.race.split(',').map((s) => s.trim()).filter(Boolean)) : null;
const force = Boolean(args.force);
const outRoot = path.resolve(typeof args.out === 'string' ? args.out : path.join(repoRoot, 'data', 'tracking', 'rec'), safeName(eventId));
const { get, mask } = makeClient({ token, base: typeof args.base === 'string' ? args.base : undefined });

const PRE_WINDOW_MS = 15 * 60_000; // start a bit before available_time
const AFTER_FINISH_MS = 10 * 60_000; // keep recording this long after every boat finished
const SCHEDULE = [
  { data: 'live', every: 1 },
  { data: 'ranks', every: 1 },
  { data: 'live', raw: 1, every: 1, key: 'live_raw' },
  { data: 'splittimes', every: 3 },
  { data: 'race', every: 60, static: true },
  { data: 'actors', every: 60, static: true },
  { data: 'courses', every: 60, static: true },
];

/** @type {Map<string, any>} */
const recs = new Map();
/** Races already recorded to the end in this run (so a finished race is not reopened). */
const done = new Set();
let races = [];
let lastRacesText = '';

function raceDir(r) {
  return path.join(outRoot, `${r.id}_${safeName(r.name)}`);
}

function openRec(r) {
  const dir = raceDir(r);
  fs.mkdirSync(path.join(dir, 'static'), { recursive: true });
  const rec = {
    race: r,
    dir,
    stream: fs.createWriteStream(path.join(dir, 'stream.ndjson'), { flags: 'a' }),
    polls: fs.createWriteStream(path.join(dir, 'polls.ndjson'), { flags: 'a' }),
    last: new Map(), // key -> last body text
    tick: 0,
    busy: false,
    finishedAt: 0,
    stats: { req: 0, changed: 0, empty: 0, err: 0, ms: 0, byKey: {} },
  };
  log(`REC start race ${r.id} "${r.name}" -> ${dir}`);
  return rec;
}

function closeRec(rec, why) {
  writePollStats([rec]);
  rec.stream.end();
  rec.polls.end();
  recs.delete(String(rec.race.id));
  log(`REC stop race ${rec.race.id} "${rec.race.name}" (${why})`);
}

function inWindow(r, now) {
  const a = Date.parse(r.available_time);
  const e = Date.parse(r.end_time);
  if (Number.isNaN(a) || Number.isNaN(e)) return false;
  return now >= a - PRE_WINDOW_MS && now <= e;
}

async function refreshRaces() {
  const res = await get({ event: eventId, data: 'races' });
  if (res.error || res.status !== 200) {
    log(`races: ${res.error || 'HTTP ' + res.status}`);
    return;
  }
  const list = parseJson(res.text);
  if (!Array.isArray(list)) return;
  races = list;
  if (res.text !== lastRacesText) {
    lastRacesText = res.text;
    fs.mkdirSync(outRoot, { recursive: true });
    fs.writeFileSync(path.join(outRoot, `races-${stamp()}.json`), res.text);
    log(`races: ${list.map((r) => `${r.id} "${r.name}" start ${r.start_time}`).join(' | ')}`);
  }
}

function stamp(d = new Date()) {
  return d.toISOString().replace(/[-:]/g, '').replace(/\..*/, '');
}

/** All boats (type 1) in a calculated live frame have a finish time. */
function everyoneFinished(liveText) {
  const j = parseJson(liveText);
  const frame = Array.isArray(j) ? j[0] : null;
  const boats = (frame?.positions || []).filter((p) => p.type === 1 || p.type === '1');
  return boats.length > 0 && boats.every((p) => p.ftime && String(p.ftime).trim() !== '');
}

async function pollRace(rec) {
  if (rec.busy) return; // previous second still running: skip, never pile up
  rec.busy = true;
  const tick = rec.tick++;
  const due = SCHEDULE.filter((s) => tick % s.every === 0);
  try {
    await Promise.all(due.map(async (s) => {
      const key = s.key || s.data;
      const res = await get({ event: eventId, race: rec.race.id, data: s.data, raw: s.raw });
      const st = rec.stats;
      st.req++;
      st.ms += res.ms;
      st.byKey[key] ??= { req: 0, changed: 0 };
      st.byKey[key].req++;
      if (res.error) { st.err++; return; }
      if (isEmptyBody(res.text)) st.empty++;
      if (rec.last.get(key) === res.text) return;
      rec.last.set(key, res.text);
      st.changed++;
      st.byKey[key].changed++;
      const t = new Date().toISOString();
      if (s.static) {
        fs.writeFileSync(path.join(rec.dir, 'static', `${key}-${stamp()}.json`), res.text);
      } else {
        rec.stream.write(JSON.stringify({ t, data: key, status: res.status, ms: res.ms, body: res.text }) + '\n');
      }
      if (key === 'live' && !rec.finishedAt && everyoneFinished(res.text) && Date.now() > Date.parse(rec.race.start_time)) {
        rec.finishedAt = Date.now();
        log(`race ${rec.race.id}: every boat has a finish time, recording ${AFTER_FINISH_MS / 60000} more minutes`);
      }
    }));
  } finally {
    rec.busy = false;
  }
}

function writePollStats(list = [...recs.values()]) {
  for (const rec of list) {
    const st = rec.stats;
    const line = { t: new Date().toISOString(), ...st, avgMs: st.req ? Math.round(st.ms / st.req) : 0 };
    delete line.ms;
    rec.polls.write(JSON.stringify(line) + '\n');
    log(`race ${rec.race.id}: ${st.req} req, ${st.changed} changed, ${st.empty} empty, ${st.err} errors, avg ${line.avgMs} ms`);
    rec.stats = { req: 0, changed: 0, empty: 0, err: 0, ms: 0, byKey: {} };
  }
}

async function main() {
  log(`GeoRacing recorder, event ${eventId}${onlyRaces ? `, races ${[...onlyRaces].join(',')}` : ''}${force ? ', forced' : ''}`);
  log(`output: ${outRoot}`);
  let second = 0;
  let stopping = false;
  const stop = () => {
    if (stopping) process.exit(0);
    stopping = true;
    for (const rec of [...recs.values()]) closeRec(rec, 'stopped by user');
    setTimeout(() => process.exit(0), 300);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  while (!stopping) {
    const started = Date.now();
    if (second % 60 === 0) {
      await refreshRaces();
      if (!recs.size) {
        const next = races
          .filter((r) => !onlyRaces || onlyRaces.has(String(r.id)))
          .map((r) => ({ r, a: Date.parse(r.available_time) - PRE_WINDOW_MS }))
          .filter((x) => x.a > Date.now())
          .sort((x, y) => x.a - y.a)[0];
        if (next) log(`waiting: next race "${next.r.name}" starts recording at ${new Date(next.a).toISOString()}`);
      }
    }
    const now = Date.now();
    for (const r of races) {
      const id = String(r.id);
      if (onlyRaces && !onlyRaces.has(id)) continue;
      const rec = recs.get(id);
      const want = force || (!done.has(id) && inWindow(r, now));
      if (want && !rec) recs.set(id, openRec(r));
      else if (!want && rec) closeRec(rec, 'live window ended');
      if (rec) rec.race = r; // start_time / end_time may move during the day
    }
    for (const rec of [...recs.values()]) {
      if (rec.finishedAt && now - rec.finishedAt > AFTER_FINISH_MS && !force) {
        done.add(String(rec.race.id));
        closeRec(rec, 'race finished');
        continue;
      }
      pollRace(rec).catch((e) => log(`race ${rec.race.id}: ${mask(e?.message || e)}`));
    }
    if (second > 0 && second % 60 === 0) writePollStats();
    second++;
    await sleep(Math.max(0, 1000 - (Date.now() - started)));
  }
}

main().catch((e) => {
  console.error(mask(e?.stack || e));
  process.exit(1);
});
