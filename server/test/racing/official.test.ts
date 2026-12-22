import { test } from 'vitest';
import assert from 'node:assert/strict';
import { applyOfficial } from '../../src/services/racing/live.js';

const boat = (o: any) => ({ rank: null, status: 'racing', committeeStatus: null, penaltyS: 0, elapsedS: null, finishedAt: null, correctedS: null, ...o });

test('penalties reorder finished boats, DSQ leaves the ranking, racing boats follow', () => {
  const a = boat({ id: 'a', rank: 1, finishedAt: 'x', elapsedS: 1000 });
  const b = boat({ id: 'b', rank: 2, finishedAt: 'x', elapsedS: 1010 });
  const c = boat({ id: 'c', rank: 3, finishedAt: 'x', elapsedS: 1020, committeeStatus: 'DSQ' });
  const d = boat({ id: 'd', rank: 4 });
  a.penaltyS = 30;
  applyOfficial([a, b, c, d]);
  assert.deepEqual([a.rank, b.rank, c.rank, d.rank], [2, 1, null, 3]);
  assert.equal(a.correctedS, 1030);
});
