/**
 * A place typed by hand, as people copy it from maps, plotters and messages: "-22.9068, -43.1729", "-22,9068 -43,1729"
 * (decimal commas), "22.9068 S 43.1729 W", "22°54.408'S 43°10.374'W", "22° 54' 24.5" S, 43° 10' 22.4" W".
 * Throws a sentence when it can be read in two ways or in none: a buoy must never land silently somewhere else.
 */
export function parsePosition(text: string): { lat: number; lon: number } {
  const wrong = () => new Error('Type latitude, then longitude, for example -22.9068, -43.1729 or 22°54.408\'S 43°10.374\'W.');
  let t = text.trim().toUpperCase().replace(/[−–]/g, '-').replace(/[’′´`]/g, "'").replace(/[”″]|''/g, '"').replace(/[º˚]/g, '°');
  // 22,9068: a comma between digits is a decimal one when there are no points and enough commas for both numbers
  if (!t.includes('.') && (t.match(/\d,\d/g) ?? []).length >= 2) t = t.replace(/(\d),(\d)/g, '$1.$2');
  else if (/^[+-]?\d+,\d+$/.test(t)) throw wrong(); // "46,5" is half a position, not 46 and 5
  const num = `([+-]?\\d+(?:\\.\\d+)?)\\s*°?\\s*(?:(\\d+(?:\\.\\d+)?)\\s*'\\s*(?:(\\d+(?:\\.\\d+)?)\\s*"?)?)?`, gap = `(?:\\s*[,;/]\\s*|\\s+|(?<=[NSEW°'"]))`;
  const before = `([NSEW])\\s*${num}`, after = `${num}\\s*([NSEW])?`; // the letter in front of both, or behind both or none
  const x = new RegExp(`^${before}${gap}${before}$`).exec(t), y = x ? null : new RegExp(`^${after}${gap}${after}$`).exec(t);
  if (!x && !y) throw wrong();
  const [, ...p] = (x ?? y)!;
  const read = (n: 0 | 1) => {
    const q = p.slice(n * 4, n * 4 + 4), side = x ? q[0] : q[3], [d, m = '0', s = '0'] = x ? q.slice(1) : q, min = Number(m), sec = Number(s);
    if (min >= 60 || sec >= 60 || (side && /[+-]/.test(d))) throw wrong();
    const v = Math.abs(Number(d)) + min / 60 + sec / 3600, minus = d.startsWith('-') || side === 'S' || side === 'W';
    return { v: v === 0 ? 0 : Math.round((minus ? -v : v) * 1e7) / 1e7, axis: side ? (/[NS]/.test(side) ? 'lat' : 'lon') : null };
  };
  let a = read(0), b = read(1);
  if (a.axis === 'lon' && b.axis === 'lat') [a, b] = [b, a]; // the letters say which is which
  else if (a.axis === 'lon' || b.axis === 'lat') throw wrong();
  if (Math.abs(a.v) > 90 || Math.abs(b.v) > 180) throw new Error('Latitude goes to 90 and longitude to 180. Is the order latitude, longitude?');
  return { lat: a.v, lon: b.v };
}
