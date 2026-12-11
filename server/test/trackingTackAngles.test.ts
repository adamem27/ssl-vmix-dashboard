import { describe, expect, it } from 'vitest';
import { sailingDistance, TACK_ANGLE } from '../src/services/tracking/calc.js';

describe('the boats\' angles to the wind, set in the tab (Adam, 11 Dec)', () => {
  // a mark 1000 m dead upwind (wind from the north)
  const from = { lat: 0, lng: 0 }, to = { lat: 1000 / 111_195, lng: 0 };
  it('42° by default: 1 / cos 42° × the straight line on a beat', () => {
    expect(sailingDistance(from, to, 0)).toBeCloseTo(sailingDistance(from, to, 0, TACK_ANGLE));
    expect(sailingDistance(from, to, 0) / 1000).toBeCloseTo(1 / Math.cos((42 * Math.PI) / 180), 2);
  });
  it('a larger angle opens the laylines: more distance; a smaller one less', () => {
    const at = (up: number) => sailingDistance(from, to, 0, { up, down: 35 });
    expect(at(45)).toBeGreaterThan(at(42));
    expect(at(38)).toBeLessThan(at(42));
    // a mark 40° off the wind: inside a 42° cone (on the tacks), outside a 38° one (laid straight)
    const b = { lat: (1000 * Math.cos((40 * Math.PI) / 180)) / 111_195, lng: (1000 * Math.sin((40 * Math.PI) / 180)) / 111_195 };
    expect(sailingDistance(from, b, 0, { up: 42, down: 35 })).toBeGreaterThan(1001);
    expect(sailingDistance(from, b, 0, { up: 38, down: 35 })).toBeCloseTo(1000, -1);
  });
});
