import { test } from 'vitest';
import assert from 'node:assert/strict';
import { Failover } from '../../src/services/racing/failover.js';

test('primary wins while alive, backup takes over after the stale window', () => {
  const f = new Failover(['a', 'b', 'c'], 10_000);
  assert.equal(f.accept('a', 1000), true);
  assert.equal(f.accept('b', 1500), false); // primary heard 0.5 s ago
  assert.equal(f.accept('a', 2000), true);
  assert.equal(f.accept('b', 8000), false); // primary 6 s ago
  assert.equal(f.accept('b', 13_000), true); // primary silent for 11 s
  assert.equal(f.active(13_500), 1);
  assert.equal(f.accept('a', 14_000), true); // primary is back and takes over again
  assert.equal(f.accept('b', 14_500), false);
  assert.equal(f.active(15_000), 0);
});

test('only a lower-priority tracker present: always used', () => {
  const f = new Failover(['a', 'b']);
  assert.equal(f.accept('b', 5000), true);
  assert.equal(f.active(6000), 1);
  assert.equal(f.accept('x', 5000), false);
});

test('nothing heard: no active tracker', () => {
  assert.equal(new Failover(['a']).active(1), -1);
});
