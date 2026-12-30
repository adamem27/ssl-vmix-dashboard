// Walks through every route of the dashboard with nonsense in the address and in the body. Nobody types this on purpose, but
// a half-filled form, an old browser tab or a script does it: the answer has to be a sentence, never a crash, and what was
// stored must still open afterwards. Split into parts so that they run side by side.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { fieldNames, fullWorld, routesOf } from './world.js';

type World = Awaited<ReturnType<typeof fullWorld>>;
const VALUES: unknown[] = [null, '', -1, 1e308, 0.5, {}, [null], ['x'], [{}], 'x', true, 'a'.repeat(5000), '../../etc', '\u0000'];
/** What the panel, the public page and the 3D ask for all the time: must work after anything that was sent. */
const ALIVE = ['/api/racing/overview', '/api/teams', '/api/schedule', '/api/show', '/api/racing/live/RACE', '/api/racing/races/RACE/feed/scene', '/api/racing/races/RACE/feed/frames', '/api/racing/races/RACE/results.csv', '/json/teams.json', '/json/live_leaderboard.json'];

/** The address with things that exist in it. */
function good(url: string, ids: Record<string, string>) {
  const OF: [RegExp, string][] = [[/races\/$/, 'race'], [/marks\/$/, 'mark'], [/trackers\/$/, 'tracker'], [/messages\/$/, 'message'], [/sailors\/$/, 'sailor'], [/teams\/$/, 'team'], [/events\/$/, 'event'], [/fleet-sets\/$/, 'set'], [/fleets\/$/, 'fleet']];
  const BY: Record<string, string> = { teamId: ids.team, fleetId: ids.fleet, setId: ids.set, kind: 'teams' };
  return url.replace(/:(\w+)/g, (_, p, at) => BY[p] ?? (p === 'id' ? ids[OF.find(([re]) => re.test(url.slice(0, at)))?.[1] ?? ''] : null) ?? '1');
}

export async function sweep(part: number, parts: number) {
  vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
  // the graphics stream stays open for good (its own test reads it in gfx.test.ts)
  const w0 = await fullWorld(), all = routesOf(w0.app).filter(([, u]) => !/restart|shutdown|\/gfx\/api\/stream/.test(u));
  await w0.close();
  const mine = all.filter((_, i) => i % parts === part), names = fieldNames();
  const ask = async (w: World, method: string, url: string, body?: unknown) => {
    const r = await w.app.inject({ method: method as never, url, ...(body === undefined ? {} : typeof body === 'string' ? { payload: body, headers: { 'content-type': 'application/json' } } : { payload: body as object }) });
    return r.statusCode >= 500 ? `${method} ${url.slice(0, 120)} ${JSON.stringify(body)?.slice(0, 60) ?? ''} → ${r.statusCode} ${r.body.slice(0, 120)}` : null;
  };
  const wrong = (url: string) => ['x', '999999', '-1', '%00', '..%2f..%2fetc%2fpasswd'].map((v) => url.replace(/:(\w+)/g, v)).filter((u) => u !== url);

  describe('asking for anything', () => {
    let w: World;
    beforeAll(async () => { w = await fullWorld(); });
    afterAll(async () => { await w.close(); });
    it.each(mine.filter(([m]) => m === 'GET'))('%s %s', async (method, url) => {
      const bad: (string | null)[] = [], right = good(url, w.ids);
      const queries = ['', ...['', '-1', '1e308', '0.5', 'x', 'true', '../../etc', '%00'].map((v) => '?' + names.map((n) => `${n}=${v}`).join('&'))];
      for (const q of queries) bad.push(await ask(w, method, right + q));
      for (const u of wrong(url)) bad.push(await ask(w, method, u));
      expect(bad.filter(Boolean)).toEqual([]);
    }, 60_000);
  });

  describe('sending anything', () => {
    it.each(mine.filter(([m]) => m !== 'GET'))('%s %s', async (method, url) => {
      const w = await fullWorld(), bad: (string | null)[] = [], right = good(url, w.ids);
      try {
        for (const u of wrong(url)) bad.push(await ask(w, method, u, {}));
        for (const b of [undefined, [], '"x"', '5', 'null', '{broken', {}, ...VALUES.map((v) => Object.fromEntries(names.map((n) => [n, v])))]) bad.push(await ask(w, method, right, b));
        for (const u of ALIVE) bad.push(await ask(w, 'GET', u.replace('RACE', w.ids.race)));
      } finally { await w.close(); }
      expect(bad.filter(Boolean)).toEqual([]);
    }, 60_000);
  });
}
