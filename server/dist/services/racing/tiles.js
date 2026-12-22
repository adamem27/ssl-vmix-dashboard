// Map tiles for the 2D player, fetched here and kept for a while: the player needs only this server, and a room full
// of players asks the tile servers once.
import { raceMapTile } from './raceMap.js';
const KEEP = 1500;
const cache = new Map();
const pending = new Map();
const upstream = (style, z, x, y) => (style === 'dark'
    ? `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/${z}/${y}/${x}`
    : style === 'sat' ? `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`
        : `https://tile.openstreetmap.org/${z}/${x}/${y}.png`);
export const TILE_STYLES = ['light', 'dark', 'sat', 'race'];
/** The tile, or null when there is none (or no internet). */
export function tile(style, z, x, y, get = fetch) {
    const n = 2 ** z;
    if (!TILE_STYLES.includes(style) || ![z, x, y].every(Number.isInteger) || z < 0 || z > 19 || x < 0 || y < 0 || x >= n || y >= n)
        return Promise.resolve(null);
    const key = `${style}/${z}/${x}/${y}`;
    const hit = cache.get(key);
    if (hit) {
        cache.delete(key);
        cache.set(key, hit);
        return Promise.resolve(hit);
    }
    const busy = pending.get(key);
    if (busy)
        return busy;
    const p = (async () => {
        try {
            const r = await get(upstream(style, z, x, y), { headers: { 'user-agent': 'ssl-vmix-dashboard/1.0' }, signal: AbortSignal.timeout(10_000) });
            if (!r.ok)
                return null;
            const raw = Buffer.from(await r.arrayBuffer());
            const data = style === 'race' ? raceMapTile(raw) : raw;
            cache.set(key, data);
            if (cache.size > KEEP)
                cache.delete(cache.keys().next().value);
            return data;
        }
        catch {
            return null;
        }
        finally {
            pending.delete(key);
        }
    })();
    pending.set(key, p);
    return p;
}
