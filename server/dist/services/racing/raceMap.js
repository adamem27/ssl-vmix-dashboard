// The event's own map look for the public player: OpenStreetMap tiles in the colours of the event (blue water, navy
// land, quiet labels). The tiles are 8-bit PNGs with a palette, so only the palette is rewritten: no decoding, no loss.
import zlib from 'node:zlib';
/** the water of the OpenStreetMap tiles */
const OSM_WATER = [170, 211, 223];
const WATER = [16, 72, 158], LAND = [9, 27, 70], INK = [128, 156, 212];
const mix = (a, b, t) => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t));
/** One colour of the original map → the event's map. */
export function raceMapColour(c) {
    const water = Math.max(0, 1 - Math.hypot(c[0] - OSM_WATER[0], c[1] - OSM_WATER[1], c[2] - OSM_WATER[2]) / 60);
    const light = (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
    // light ground stays dark, dark lines and lettering become light: the same map, by night
    return mix(mix(LAND, INK, Math.min(1, Math.max(0, 1 - light) * 0.95)), WATER, water);
}
/** The tile with its palette rewritten; a tile without a palette is returned as it is. */
export function raceMapTile(png) {
    let at = 8;
    while (at + 8 <= png.length) {
        const len = png.readUInt32BE(at), type = png.toString('latin1', at + 4, at + 8);
        if (type === 'IDAT')
            return png;
        if (type === 'PLTE') {
            const out = Buffer.from(png);
            for (let i = at + 8; i + 2 < at + 8 + len; i += 3) {
                const c = raceMapColour([png[i], png[i + 1], png[i + 2]]);
                out[i] = c[0];
                out[i + 1] = c[1];
                out[i + 2] = c[2];
            }
            out.writeUInt32BE(zlib.crc32(out.subarray(at + 4, at + 8 + len)), at + 8 + len);
            return out;
        }
        at += 12 + len;
    }
    return png;
}
