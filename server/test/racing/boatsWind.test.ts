import { expect, it } from 'vitest';
import { BoatsWind } from '../../src/services/racing/boatsWind.js';

const M = 111_194.9, REF = { lat: 39.46, lon: -0.32 }, T0 = Date.UTC(2026, 9, 6, 11), rad = Math.PI / 180;
const ll = (x: number, y: number) => ({ lat: REF.lat + y / M, lon: REF.lon + x / (M * Math.cos(REF.lat * rad)) });
const course = [
  { seq: 1, kind: 'start_line' as const, label: null, a: () => ll(-100, 0), b: () => ll(100, 0) },
  { seq: 2, kind: 'mark' as const, label: null, a: () => ll(0, 2000) },
  { seq: 3, kind: 'finish_line' as const, label: null, a: () => ll(-100, 0), b: () => ll(100, 0) },
];
/** a boat on one heading at 4 m/s, a position a second */
const boat = (heading: number, secs: number) => ({ passed: [{ index: 0, t: T0 }], track: Array.from({ length: secs }, (_, i) => ({ t: T0 + i * 1000, ...ll(Math.sin(heading * rad) * 4 * i, Math.cos(heading * rad) * 4 * i) })) });

it('the wind of the race is read from the boats on both tacks, not from the line start to mark 1', () => {
  const w = new BoatsWind();
  const boats = [boat(10 + 42, 120), boat(10 - 42, 120), boat(10 + 42, 120)]; // the wind is 10° right of the course
  expect(w.update(T0 - 1000, T0, course, boats, { up: 42, down: 35 })).toBeNull();
  const dir = w.update(T0 + 119_000, T0, course, boats, { up: 42, down: 35 })!;
  expect(Math.abs(dir - 10)).toBeLessThan(1.5);
});

it('one tack only says nothing: the wind could be on either side', () => {
  expect(new BoatsWind().update(T0 + 119_000, T0, course, [boat(52, 120), boat(52, 120)], { up: 42, down: 35 })).toBeNull();
});
