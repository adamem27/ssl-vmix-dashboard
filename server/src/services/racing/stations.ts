// The 3D stations on the live feed: what moment of the race each one shows. TRACKING GFX puts it beside its own delay,
// so the picture and the graphics are seen to be at the same moment, or how far apart they are.
export interface Station {
  /** the computer it runs on */
  from: string;
  raceId: number;
  /** how far behind real time its picture is, ms */
  behindMs: number;
  /** it plays an earlier moment on purpose (an instant replay, or paused) */
  replay: boolean;
  /** the least delay at which it can show the boats moving smoothly, ms (it follows how often the trackers send) */
  needMs: number;
  at: number;
}
const QUIET_MS = 5000; // they report every second
const all = new Map<object, Station>();

export const reportStation = (key: object, s: Omit<Station, 'at'>, now = Date.now()) => { all.set(key, { ...s, at: now }); };
export const leaveStation = (key: object) => { all.delete(key); };
export const stations = (now = Date.now()) => [...all.values()].filter((s) => now - s.at < QUIET_MS);
