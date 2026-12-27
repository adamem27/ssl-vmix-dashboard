// The official draw: any order of keys, any size of the pool, and the groups always stay right.
import { afterEach, describe, expect, it } from 'vitest';
import { setup } from '../helpers.js';
import { createTeam, deleteTeam } from '../../src/services/teams.js';
import { Draw, DRAW_GROUPS, type DrawState } from '../../src/services/draw.js';
import { readable } from '../broadcast/studio.js';

const rnd = (seed: number) => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const open: { db: { close(): void } }[] = [];
afterEach(() => { for (const s of open.splice(0)) s.db.close(); });
function world(n: number, cfg = {}) {
  const s = setup(); open.push(s);
  const ids = Array.from({ length: n }, (_, i) => createTeam(s.db, { name: `Team ${i + 1}`, code: `T${String(i + 1).padStart(2, '0')}` }));
  const draw = new Draw(s.ctx); draw.setConfig({ pool: ids, ...cfg });
  return { ...s, ids, draw };
}
/** What must hold after any key. */
function right(draw: Draw, st: DrawState) {
  const board = draw.board(), seen = new Set<string>(), at = new Set<string>();
  for (const p of st.picks) {
    expect(seen.has(p.teamId), 'a team twice').toBe(false); seen.add(p.teamId);
    const k = `${p.group}${p.place}`; expect(at.has(k), `two teams on ${k}`).toBe(false); at.add(k);
    expect(board.find((g) => g.letter === p.group)!.slots[p.place - 1]?.draw, `${k} is no place of the draw`).toBe(true);
  }
  for (const g of DRAW_GROUPS) { const places = st.picks.filter((p) => p.group === g).map((p) => p.place).sort((a, b) => a - b); const free = board.find((x) => x.letter === g)!.slots.flatMap((x, i) => (x.draw ? [i + 1] : [])); expect(places, `a hole in group ${g}`).toEqual(free.slice(0, places.length)); }
  if (st.current) expect(seen.has(st.current.teamId)).toBe(true);
  if (st.flag) expect(st.current).not.toBeNull();
}
const KEYS = [...Array.from({ length: 18 }, (_, i) => `team:${i}`), 'team:T03', 'team:xx', 'team:', 'group:A', 'group:B', 'group:C', 'group:d', 'group:E', 'undo', 'undo', 'focus', 'focus:off', 'focus:B', 'focus:next', 'focus:Z', 'show:A', 'show:C', 'show:', 'reveal', 'reveal', 'back', 'clear', 'overview', 'overview:on', 'overview:off', 'lock', 'unlock', 'unlock', 'nonsense', ''];

describe('any order of keys', () => {
  it.each(Array.from({ length: 24 }, (_, i) => [i + 1, [1, 4, 7, 12, 16][i % 5], i % 2 === 0] as const))('run %i: %i teams, automatic steps %s', (seed, n, autoSteps) => {
    const { draw } = world(n, { autoSteps }), r = rnd(seed * 7919);
    for (let i = 0; i < 120; i++) {
      const k = KEYS[Math.floor(r() * KEYS.length)], before = JSON.stringify(draw.state);
      const may = draw.allowed(k);
      try { draw.run(k); } catch (e) { expect(readable((e as Error).message), (e as Error).message).toBe(true); expect(JSON.stringify(draw.state)).toBe(before); }
      if (!may) expect(JSON.stringify(draw.state), `${k} was locked`).toBe(before);
      if (i % 6) continue;
      right(draw, draw.state);
      expect(draw.output().picks.length).toBe(draw.state.picks.length); draw.view(); draw.matchboardState();
    }
  });
});

describe('the locked draw, step by step', () => {
  it.each([[1], [3], [8], [15], [16]])('%i teams: focus, team, reveal, back, to the end, with nothing else possible', (n) => {
    const { draw } = world(n, { autoSteps: false });
    for (let i = 1; i <= n; i++) {
      expect(draw.step()).toBe('focus'); expect(() => draw.run(`team:${i}`)).toThrow(/Locked/); draw.run('focus');
      expect(draw.step()).toBe('team'); expect(() => draw.run('back')).toThrow(/Locked/); draw.run(`team:${i}`);
      expect(draw.step()).toBe('reveal'); expect(() => draw.run('undo')).toThrow(/Locked/); draw.run('reveal');
      expect(draw.step()).toBe('back'); draw.run('back'); right(draw, draw.state);
    }
    expect(draw.step()).toBeNull(); expect(draw.state.picks.length).toBe(n);
    const counts = DRAW_GROUPS.map((g) => draw.state.picks.filter((p) => p.group === g).length);
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
    draw.run('overview'); expect(draw.state.overview).toBe(true);
  });
});

describe('changes in the middle of the draw', () => {
  it('a team taken out of the pool leaves its group and the ones below move up', () => { const { draw, ids } = world(16); draw.run('unlock'); for (let i = 1; i <= 9; i++) draw.run(`team:${i}`); draw.setConfig({ pool: ids.filter((_, i) => i !== 0 && i !== 8) }); right(draw, draw.state); expect(draw.state.picks.length).toBe(7); expect(draw.state.current).toBeNull(); });
  it('a team deleted from the event: the draw goes on', () => { const s = world(8); s.draw.run('unlock'); for (let i = 1; i <= 5; i++) s.draw.run(`team:${i}`); deleteTeam(s.ctx, s.ids[4]); s.draw.view(); s.draw.output(); s.draw.run('undo'); s.draw.run('team:6'); right(s.draw, s.draw.state); });
  it('the pool emptied', () => { const { draw } = world(4); draw.run('unlock'); draw.run('team:1'); draw.setConfig({ pool: [] }); expect(draw.state.picks).toEqual([]); expect(() => draw.run('team:1')).toThrow(/No team/); draw.output(); });
  it('a team given twice or unknown in the pool counts once or not at all', () => { const { draw, ids } = world(4); draw.setConfig({ pool: [ids[0], ids[0], 'nobody', ids[1]] }); expect(draw.config.pool).toEqual([ids[0], ids[1]]); });
  it.each(['not json', '[]', '{"picks":5}', 'null', '{"picks":[{"teamId":"gone","group":"A","place":1}]}'])('a damaged saved state (%s) does not stop the tab', (raw) => { const s = world(4); s.db.prepare("INSERT INTO settings (key, value) VALUES ('draw.state', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(raw); expect(() => { s.draw.view(); s.draw.output(); }).not.toThrow(); });
});
