const QUIET_MS = 5000; // they report every second
const all = new Map();
export const reportStation = (key, s, now = Date.now()) => { all.set(key, { ...s, at: now }); };
export const leaveStation = (key) => { all.delete(key); };
export const stations = (now = Date.now()) => [...all.values()].filter((s) => now - s.at < QUIET_MS);
