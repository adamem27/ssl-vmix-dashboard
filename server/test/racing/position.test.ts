// Buoy positions typed by hand on the Buoys page.
import { describe, expect, it } from 'vitest';
import { parsePosition } from '../../../web/src/pages/racing/position.js';

describe('a position typed by hand', () => {
  const rio = { lat: -22.9068, lon: -43.1729 };
  it.each(['-22.9068, -43.1729', '-22.9068,-43.1729', '-22.9068 -43.1729', ' -22.9068 ;  -43.1729 ', '-22,9068 -43,1729', '-22,9068, -43,1729', '-22,9068; -43,1729', '-22,9068,-43,1729', '−22.9068, −43.1729', '22.9068 S 43.1729 W', '22.9068S, 43.1729W', 'S22.9068 W43.1729', 'S 22.9068, W 43.1729', '43.1729W 22.9068S', '22.9068°S 43.1729°W', "22°54.408'S 43°10.374'W", '22°54.408’ S, 43°10.374’ W', '22° 54\' 24.48" S 43° 10\' 22.44" W', '22º54′24.48″S 43º10′22.44″W', '-22°54.408\', -43°10.374\''])('%s', (t) => { const p = parsePosition(t); expect(p.lat).toBeCloseTo(rio.lat, 6); expect(p.lon).toBeCloseTo(rio.lon, 6); });
  it.each([['46,5 6,6', 46.5, 6.6], ['46.5 6.6', 46.5, 6.6], ['46, 6', 46, 6], ['46 6', 46, 6], ['0, 0', 0, 0], ["0°30'S 0°15'W", -0.5, -0.25], ['-0.5, 0.25', -0.5, 0.25], ['90, 180', 90, 180]])('%s', (t, lat, lon) => { expect(parsePosition(t as string)).toEqual({ lat, lon }); });
  it.each(['', 'abc', '46.5', '46,5', '46.5,', '46.5 6.6 7.7', '46.5N 6.6N', '46.5E 6.6E', 'N46.5S 6.6E', '-46.5S 6.6E', "46°75'N 6°10'E", '46.5, x', 'NaN NaN', '1e5 3', '46,5,6'])('%j is refused in words', (t) => { expect(() => parsePosition(t)).toThrow(/Type latitude, then longitude/); });
  it.each(['-122.4, 37.8', '95 10', '10 190'])('%s: out of the world, or the wrong way round', (t) => { expect(() => parsePosition(t)).toThrow(/order latitude, longitude/); });
});
