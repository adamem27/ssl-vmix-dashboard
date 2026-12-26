import { test } from 'vitest';
import assert from 'node:assert/strict';
import { applyOfficial } from '../../src/services/racing/live.js';

const boat = (o: any) => ({ rank: null, status: 'racing', committeeStatus: null, penaltyS: 0, elapsedS: null, finishedAt: null, correctedS: null, ...o });

test('penalties reorder finished boats, DSQ leaves the ranking, racing boats follow', () => {
  const a = boat({ id: 'a', rank: 1, finishedAt: '2026-01-01T12:16:40.000Z', elapsedS: 1000 });
  const b = boat({ id: 'b', rank: 2, finishedAt: '2026-01-01T12:16:50.000Z', elapsedS: 1010 });
  const c = boat({ id: 'c', rank: 3, finishedAt: '2026-01-01T12:17:00.000Z', elapsedS: 1020, committeeStatus: 'DSQ' });
  const d = boat({ id: 'd', rank: 4 });
  a.penaltyS = 30;
  applyOfficial([a, b, c, d]);
  assert.deepEqual([a.rank, b.rank, c.rank, d.rank], [2, 1, null, 3]);
  assert.equal(a.correctedS, 1030);
});

test('two boats home in the same second keep the order they crossed the line in', () => {
  const a = boat({ id: 'a', rank: 2, finishedAt: '2026-01-01T12:16:40.400Z', elapsedS: 1000 }), b = boat({ id: 'b', rank: 1, finishedAt: '2026-01-01T12:16:39.600Z', elapsedS: 1000 });
  applyOfficial([a, b]);
  assert.deepEqual([a.rank, b.rank], [2, 1]);
});
