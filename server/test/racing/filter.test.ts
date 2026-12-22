import { test } from 'vitest';
import assert from 'node:assert/strict';
import { SpikeFilter } from '../../src/services/racing/filter.js';

const at = (s: number, lat: number, lon: number) => ({ t: s * 1000, lat, lon });

test('normal sailing passes', () => {
  const f = new SpikeFilter();
  for (let i = 0; i < 20; i++) assert.equal(f.accept(at(i, 54 + i * 0.00004, 18)), true); // ~4.4 m/s ≈ 8.6 kn
});

test('a one-off spike is dropped and the next good fix is kept', () => {
  const f = new SpikeFilter();
  assert.equal(f.accept(at(0, 54, 18)), true);
  assert.equal(f.accept(at(1, 54.01, 18.01)), false); // ~1.4 km in 1 s
  assert.equal(f.accept(at(2, 54.00004, 18)), true);
});

test('invalid coordinates are rejected', () => {
  const f = new SpikeFilter();
  assert.equal(f.accept(at(0, 0, 0)), false);
  assert.equal(f.accept(at(1, 95, 18)), false);
  assert.equal(f.accept({ ...at(2, 54, 18), speedKn: 400 }), false);
});

test('a real teleport is accepted after consistent fixes', () => {
  const f = new SpikeFilter(70, 3);
  assert.equal(f.accept(at(0, 54, 18)), true);
  assert.equal(f.accept(at(10, 54.5, 18.5)), false);
  assert.equal(f.accept(at(11, 54.5, 18.5), ), false);
  assert.equal(f.accept(at(12, 54.5, 18.5)), true);
  assert.equal(f.accept(at(13, 54.50004, 18.5)), true);
});

test('a long silence allows a long jump', () => {
  const f = new SpikeFilter();
  f.accept(at(0, 54, 18));
  assert.equal(f.accept(at(600, 54.05, 18)), true); // 5.5 km in 10 min ≈ 18 kn
});
