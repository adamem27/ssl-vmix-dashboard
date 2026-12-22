import { test } from 'vitest';
import assert from 'node:assert/strict';
import { buildCourse, TEMPLATES } from '../../src/services/racing/courses.js';

const els = { start: [1, 2] as [number, number], finish: [1, 2] as [number, number], m1: 3, m2: 4, m3: 5, gate: [6, 7] as [number, number], leeward: 8 };
const labels = (o: Parameters<typeof buildCourse>[0]) => buildCourse(o).map((p) => p.label);

test('windward-leeward: the usual Start, M1, Gate, M1, Finish', () => {
  assert.deepEqual(labels({ template: 'windward_leeward', laps: 2, elements: els }), ['Start', 'Mark 1', 'Gate', 'Mark 1 (2)', 'Finish']);
});

test('windward-leeward with a gate before the finish and three laps', () => {
  assert.deepEqual(labels({ template: 'windward_leeward', laps: 3, finishAfterGate: true, elements: els }),
    ['Start', 'Mark 1', 'Gate', 'Mark 1 (2)', 'Gate (2)', 'Mark 1 (3)', 'Gate (3)', 'Finish']);
});

test('single leeward mark, marks are left on the chosen side, gates and lines have no rounding', () => {
  const rows = buildCourse({ template: 'windward_leeward_single', laps: 2, rounding: 'port', elements: els });
  assert.deepEqual(rows.map((r) => r.label), ['Start', 'Mark 1', 'Leeward mark', 'Mark 1 (2)', 'Finish']);
  assert.deepEqual(rows.map((r) => r.rounding), [null, 'port', 'port', 'port', null]);
  assert.equal(rows[0].mark_b_id, 2);
});

test('trapezoid and triangle', () => {
  assert.deepEqual(labels({ template: 'trapezoid', laps: 2, elements: els }), ['Start', 'Mark 1', 'Mark 2', 'Mark 3', 'Gate', 'Mark 1 (2)', 'Finish']);
  assert.deepEqual(labels({ template: 'triangle', laps: 2, elements: els }), ['Start', 'Mark 1', 'Mark 2', 'Mark 3', 'Mark 1 (2)', 'Mark 2 (2)', 'Mark 3 (2)', 'Finish']);
});

test('missing elements are reported', () => {
  assert.throws(() => buildCourse({ template: 'triangle', laps: 1, elements: { start: [1, 2], finish: [1, 2] } }), /choose an element/);
  assert.throws(() => buildCourse({ template: 'nope', laps: 1, elements: {} }), /Unknown template/);
  assert.ok(TEMPLATES.every((t) => t.roles.length >= 3));
});
