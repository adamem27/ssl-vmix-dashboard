// "Gdynia" → where it is, for the maps of the event setup. OpenStreetMap's own search, asked only when somebody presses Enter
// (its rules: no search while typing, one question a second, answers kept).
import { badRequest } from '../errors.js';

export interface Found { name: string; lat: number; lon: number; /** w, s, e, n */ box: [number, number, number, number] }
const kept = new Map<string, Found[]>();
let turn: Promise<unknown> = Promise.resolve();
export async function findPlace(q: string, get: typeof fetch = fetch, gap = 1100): Promise<Found[]> {
  q = q.trim().replace(/\s+/g, ' ').slice(0, 120); if (q.length < 2) throw badRequest('Type the name of a place.');
  const key = q.toLowerCase(), hit = kept.get(key); if (hit) return hit;
  const ask = turn.then(async () => {
    const r = await get(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&accept-language=en&q=${encodeURIComponent(q)}`, { headers: { 'user-agent': 'ssl-vmix-dashboard/1.0' }, signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error(`${r.status}`);
    return ((await r.json()) as { display_name?: string; lat?: string; lon?: string; boundingbox?: string[] }[]).map((x) => ({ name: String(x.display_name ?? ''), lat: Number(x.lat), lon: Number(x.lon), b: (x.boundingbox ?? []).map(Number) }))
      .filter((x) => x.name && Number.isFinite(x.lat) && Number.isFinite(x.lon)).map(({ b, ...x }) => ({ ...x, box: (b.length === 4 && b.every(Number.isFinite) ? [b[2], b[0], b[3], b[1]] : [x.lon - 0.03, x.lat - 0.02, x.lon + 0.03, x.lat + 0.02]) as Found['box'] }));
  });
  turn = ask.catch(() => {}).then(() => new Promise((ok) => setTimeout(ok, gap)));
  const list = await ask.catch(() => { throw badRequest('The map search does not answer. Move the map by hand.'); });
  kept.set(key, list); if (kept.size > 300) kept.delete(kept.keys().next().value!);
  return list;
}
