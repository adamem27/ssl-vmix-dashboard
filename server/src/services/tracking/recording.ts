/**
 * Replay of a recording made by scripts/georacing/recorder.mjs (data/tracking/rec/<event>/<race>/):
 * stream.ndjson holds every changed API answer with its fetch time; static/ holds race, actors, courses.
 * At a moment T the replay answers with the last body of each resource fetched at or before T, byte for byte.
 */
import fs from 'node:fs';
import path from 'node:path';

export interface RecordedRace {
  dir: string; firstTime: number; lastTime: number;
  /** raw body text at time T for a resource key: live, ranks, live_raw, splittimes, race, actors, courses */
  bodyAt(key: string, time: number): string | null;
}

interface Entry { t: number; body: string }

export function loadRecording(dir: string): RecordedRace {
  const byKey = new Map<string, Entry[]>();
  const add = (key: string, t: number, body: string) => {
    let l = byKey.get(key);
    if (!l) byKey.set(key, (l = []));
    l.push({ t, body });
  };
  const streamFile = path.join(dir, 'stream.ndjson');
  if (fs.existsSync(streamFile)) {
    for (const line of fs.readFileSync(streamFile, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const j = JSON.parse(line);
        const t = Date.parse(j.t);
        if (Number.isFinite(t) && typeof j.data === 'string') add(j.data, t, String(j.body ?? ''));
      } catch { /* a line cut by a crash */ }
    }
  }
  const staticDir = path.join(dir, 'static');
  if (fs.existsSync(staticDir)) {
    for (const f of fs.readdirSync(staticDir)) {
      const m = f.match(/^(\w+)-(\d{8})T(\d{6})\.json$/);
      if (!m) continue;
      const [, key, d, h] = m;
      const t = Date.parse(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}T${h.slice(0, 2)}:${h.slice(2, 4)}:${h.slice(4)}Z`);
      add(key, t, fs.readFileSync(path.join(staticDir, f), 'utf8'));
    }
  }
  for (const l of byKey.values()) l.sort((a, b) => a.t - b.t);
  const times = [...byKey.entries()].filter(([k]) => k === 'live' || k === 'ranks').flatMap(([, l]) => l.map((e) => e.t));
  const all = times.length ? times : [...byKey.values()].flatMap((l) => l.map((e) => e.t));
  return {
    dir,
    firstTime: all.length ? Math.min(...all) : 0,
    lastTime: all.length ? Math.max(...all) : 0,
    bodyAt(key, time) {
      const l = byKey.get(key);
      if (!l?.length) return null;
      let ans: Entry | null = null;
      for (const e of l) { if (e.t <= time) ans = e; else break; }
      // static resources: before the first fetch, the first one is the best guess
      if (!ans && (key === 'race' || key === 'actors' || key === 'courses')) ans = l[0];
      return ans?.body ?? null;
    },
  };
}

export function listRecordings(root: string): { dir: string; event: string; race: string; name: string }[] {
  if (!fs.existsSync(root)) return [];
  const out: { dir: string; event: string; race: string; name: string }[] = [];
  for (const ev of fs.readdirSync(root)) {
    const evDir = path.join(root, ev);
    if (!fs.statSync(evDir).isDirectory()) continue;
    for (const r of fs.readdirSync(evDir)) {
      const dir = path.join(evDir, r);
      if (!fs.existsSync(path.join(dir, 'stream.ndjson'))) continue;
      const m = r.match(/^(\d+)_(.*)$/);
      out.push({ dir, event: ev, race: m?.[1] ?? r, name: (m?.[2] ?? r).replace(/_/g, ' ') });
    }
  }
  return out;
}
