import { PNG } from 'pngjs';
import { decode } from './logo.js';
/**
 * Flags are never square on air: every file in a team's flag slot gets rounded, transparent corners, as in the
 * SSL26 designs (corner ≈ 18 % of the flag height: 6 px on the 48×32 results flag, 14 px on the 120×80 lower third).
 */
export const FLAG_SLOTS = ['flag_small', 'flag_big'];
export const FLAG_RADIUS = 0.18;
const alphaAt = (d, w, x, y) => d[(y * w + x) * 4 + 3];
/** True when the corners are already cut (transparent corner, opaque middle of the edges). */
export function isRounded(buf) { return rounded(decode(buf)); }
function rounded({ width: w, height: h, data }) {
    if (w < 4 || h < 4)
        return false;
    const corners = [alphaAt(data, w, 0, 0), alphaAt(data, w, w - 1, 0), alphaAt(data, w, 0, h - 1), alphaAt(data, w, w - 1, h - 1)];
    return corners.every((a) => a < 16) && alphaAt(data, w, w >> 1, 0) > 200 && alphaAt(data, w, 0, h >> 1) > 200;
}
/**
 * A thin light ring around every flag (#d8e1ef), so it stands off the coloured gradient behind it: 2 px on an 80 px
 * high flag (the lower third's), in proportion on other sizes, never under 1 px.
 */
export const FLAG_RING = { colour: [0xd8, 0xe1, 0xef], ratio: 0.025 };
const ringWidth = (h) => Math.max(1, FLAG_RING.ratio * h);
/** True when the flag already has the ring (the middle of its top edge is the ring's colour). */
export function hasRing(buf) { return ringed(decode(buf)); }
function ringed({ width: w, height: h, data }) {
    if (w < 4 || h < 4)
        return false;
    const o = (0 * w + (w >> 1)) * 4;
    return data[o + 3] > 200 && FLAG_RING.colour.every((c, i) => Math.abs(data[o + i] - c) <= 6);
}
/** The ring drawn just inside the flag's rounded edge (anti-aliased), the flag's shape and transparency kept. */
export function ringFlag(buf, ratio = FLAG_RADIUS) {
    if (hasRing(buf))
        return buf;
    const { width: w, height: h, data } = decode(buf);
    const r = Math.max(1, ratio * h);
    const sw = ringWidth(h);
    const out = new PNG({ width: w, height: h });
    out.data.set(data.subarray(0, w * h * 4));
    const hx = w / 2, hy = h / 2;
    // how deep a point lies inside the rounded rectangle (negative: outside)
    const depth = (px, py) => {
        const qx = Math.abs(px - hx) - (hx - r), qy = Math.abs(py - hy) - (hy - r);
        const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
        return -outside;
    };
    const S = 4;
    const band = Math.ceil(sw) + 1;
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            // only near the edge (the corners reach further in)
            const near = x < band + r || x >= w - band - r || y < band || y >= h - band;
            if (!near || (x >= band && x < w - band && y >= band && y < h - band && depth(x + 0.5, y + 0.5) > sw + 1))
                continue;
            let n = 0;
            for (let i = 0; i < S; i++)
                for (let j = 0; j < S; j++) {
                    const d = depth(x + (i + 0.5) / S, y + (j + 0.5) / S);
                    if (d >= 0 && d <= sw)
                        n++;
                }
            if (!n)
                continue;
            const c = n / (S * S), o = (y * w + x) * 4;
            for (let k = 0; k < 3; k++)
                out.data[o + k] = Math.round(FLAG_RING.colour[k] * c + out.data[o + k] * (1 - c));
        }
    }
    return PNG.sync.write(out, { colorType: 6 });
}
/** A flag as it goes on air: rounded corners, then the thin light ring. */
export function shapeFlag(buf) { return isShaped(buf) ? buf : ringFlag(roundFlag(buf)); }
/** Rounded and ringed already (one decode). */
export function isShaped(buf) { const d = decode(buf); return rounded(d) && ringed(d); }
/** PNG of the flag with rounded, anti-aliased corners. A flag that is already rounded comes back unchanged. */
export function roundFlag(buf, ratio = FLAG_RADIUS) {
    if (isRounded(buf))
        return buf;
    const { width: w, height: h, data } = decode(buf);
    const r = Math.max(1, ratio * h);
    const out = new PNG({ width: w, height: h });
    out.data.set(data.subarray(0, w * h * 4));
    const S = 4; // 4×4 samples per edge pixel
    const cover = (x, y) => {
        // distance test against the nearest corner circle; pixels away from the corners are fully covered
        const cx = x < r ? r : x > w - 1 - r ? w - r : -1;
        const cy = y < r ? r : y > h - 1 - r ? h - r : -1;
        if (cx < 0 || cy < 0)
            return 1;
        let n = 0;
        for (let i = 0; i < S; i++)
            for (let j = 0; j < S; j++) {
                const px = x + (i + 0.5) / S, py = y + (j + 0.5) / S;
                const dx = px - cx, dy = py - cy;
                if ((x < r ? px > cx : px < cx) || (y < r ? py > cy : py < cy) || dx * dx + dy * dy <= r * r)
                    n++;
            }
        return n / (S * S);
    };
    const R = Math.ceil(r) + 1;
    for (let y = 0; y < h; y++) {
        if (y >= R && y < h - R)
            continue;
        for (let x = 0; x < w; x++) {
            if (x >= R && x < w - R)
                continue;
            const c = cover(x, y);
            if (c < 1) {
                const o = (y * w + x) * 4 + 3;
                out.data[o] = Math.round(out.data[o] * c);
            }
        }
    }
    return PNG.sync.write(out, { colorType: 6 });
}
