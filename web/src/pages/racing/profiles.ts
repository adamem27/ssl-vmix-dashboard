// Profiles of trackers in the usual short form: 1x8 = a position every second, 8 positions in one message.
export interface Rate { collectS: number; sendS: number }
export const MAX_BATCH = 15;
export const PRESETS: { collectS: number; batch: number; use: string }[] = [
  { collectS: 1, batch: 1, use: 'Boats in a race: smoothest map, no delay, uses the most battery and data.' },
  { collectS: 1, batch: 8, use: 'Just as precise, fewer messages. The live map runs up to 8 s behind.' },
  { collectS: 8, batch: 1, use: 'Boats going out or training. Too rough for roundings and close finishes.' },
  { collectS: 30, batch: 1, use: 'Buoys and an anchored committee boat.' },
  { collectS: 60, batch: 1, use: 'Buoys all day, or trackers waiting on shore. With more than 60 s the GPS surely sleeps in between.' },
];
export const short = (r: Rate) => `${r.collectS}x${Math.max(1, Math.round(r.sendS / r.collectS))}`;
const every = (s: number) => (s === 1 ? 'every second' : `every ${s} s`);
export const inWords = (r: Rate) => `A position ${every(r.collectS)}, ${r.sendS <= r.collectS ? 'sent at once' : `sent ${every(r.sendS)}`}`;
/** The measured rate is clearly not the wanted one (messages come a little late or get lost at sea). */
export const differs = (want: Rate, is: Rate) => [[want.collectS, is.collectS], [want.sendS, is.sendS]].some(([a, b]) => b > a * 1.6 + 1 || b < a / 1.6 - 1);

/** Hours on a full battery by the time between messages, measured by Racemap on the GL320 and the GL300. */
const HOURS: [number, number, number][] = [[5, 13, 8], [10, 19, 13], [30, 35, 26], [60, 60, 42], [120, 70, 50]];
export function batteryHours(r: Rate, model: 'GL320' | 'GL300'): string {
  // up to 60 s the GPS stays on (GL320M documentation; Racemap saw it sleep from 60 s on, so 60 s itself is a range)
  const s = r.collectS <= 60 ? Math.min(r.sendS, 59) : r.sendS, k = model === 'GL320' ? 1 : 2;
  const hit = HOURS.find((h) => h[0] === s); if (hit) return `about ${hit[k]} h`;
  const up = HOURS.findIndex((h) => h[0] > s);
  return up === 0 ? `under ${HOURS[0][k]} h` : up < 0 ? `over ${HOURS[HOURS.length - 1][k]} h` : `${HOURS[up - 1][k]} to ${HOURS[up][k]} h`;
}
