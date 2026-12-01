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
 * A thin light ring around every flag (#d8e1ef), so it stands off the coloured gradient behind it, as a share of the
 * flag's height: the big flag 1 px as the lower third shows it (80 px high); the small one (results, 32 px) 0.8 px.
 * Never under 1 px in the file.
 */
export const FLAG_RING = { colour: [0xd8, 0xe1, 0xef], ratio: { flag_big: 1 / 80, flag_small: 0.025 } };
/** The widest ring a stored flag may carry (the first version's), painted over when a ring is drawn again. */
const WIDEST_RING = 0.025;
export const ringRatioFor = (slot) => FLAG_RING.ratio[slot] ?? WIDEST_RING;
/** True when the flag already has the ring (the middle of its top edge is the ring's colour). */
export function hasRing(buf) { return ringed(decode(buf)); }
function ringed({ width: w, height: h, data }) {
    if (w < 4 || h < 4)
        return false;
    const o = (0 * w + (w >> 1)) * 4;
    return data[o + 3] > 200 && FLAG_RING.colour.every((c, i) => Math.abs(data[o + i] - c) <= 6);
}
/** How deep a point lies inside the w×h rectangle with corners of radius r (negative: outside). */
const depthIn = (w, h, r) => (px, py) => {
    const qx = Math.abs(px - w / 2) - (w / 2 - r), qy = Math.abs(py - h / 2) - (h / 2 - r);
    return -(Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r);
};
/** The ring sw wide drawn into out (anti-aliased), just inside the rounded edge. */
function drawRing(out, r, sw) {
    const { width: w, height: h } = out;
    const depth = depthIn(w, h, r);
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
}
/** The ring drawn just inside the flag's rounded edge (anti-aliased), the flag's shape and transparency kept. */
export function ringFlag(buf, ringRatio = WIDEST_RING, ratio = FLAG_RADIUS) {
    if (hasRing(buf))
        return buf;
    const { width: w, height: h, data } = decode(buf);
    const out = new PNG({ width: w, height: h });
    out.data.set(data.subarray(0, w * h * 4));
    drawRing(out, Math.max(1, ratio * h), Math.max(1, ringRatio * h));
    return PNG.sync.write(out, { colorType: 6 });
}
/**
 * The flag with its ring drawn again `ringRatio` of its height wide (the big flags' own files, Team comparison, Team
 * line-up): the stored ring is painted over with the flag's own colours from just inside it, then the new one drawn.
 */
export function thinRingFlag(buf, ringRatio, ratio = FLAG_RADIUS) {
    const d = decode(buf);
    const { width: w, height: h, data } = d;
    if (w < 8 || h < 8)
        return buf;
    const r = Math.max(1, ratio * h);
    const out = new PNG({ width: w, height: h });
    out.data.set(data.subarray(0, w * h * 4));
    if (ringed(d)) {
        const old = Math.max(1, WIDEST_RING * h);
        const inset = old + 2;
        const depth = depthIn(w, h, r);
        const hx = w / 2, hy = h / 2;
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const px = x + 0.5, py = y + 0.5;
                if (depth(px, py) > inset)
                    continue;
                // the point straight inwards at the inset: towards the corner circle's centre, or across from the edge
                const qx = Math.abs(px - hx) - (hx - r), qy = Math.abs(py - hy) - (hy - r);
                let sx, sy;
                if (qx > 0 && qy > 0) {
                    const cx = px < hx ? r : w - r, cy = py < hy ? r : h - r;
                    const dx = px - cx, dy = py - cy, len = Math.hypot(dx, dy) || 1, k = Math.max(0, r - inset) / len;
                    sx = cx + dx * k;
                    sy = cy + dy * k;
                }
                else {
                    sx = Math.min(Math.max(px, inset), w - inset);
                    sy = Math.min(Math.max(py, inset), h - inset);
                }
                const si = (Math.min(h - 1, Math.max(0, Math.floor(sy))) * w + Math.min(w - 1, Math.max(0, Math.floor(sx)))) * 4, o = (y * w + x) * 4;
                for (let k = 0; k < 3; k++)
                    out.data[o + k] = data[si + k];
            }
        }
    }
    drawRing(out, r, Math.max(1, ringRatio * h));
    return PNG.sync.write(out, { colorType: 6 });
}
/** A flag as it goes on air: rounded corners, then the thin light ring. */
export function shapeFlag(buf, ringRatio = WIDEST_RING) { return isShaped(buf) ? buf : ringFlag(roundFlag(buf), ringRatio); }
/** True when the flag's ring is wider than `ringRatio` of its height (a stored ring of the first, wider version). */
export function ringWiderThan(buf, ringRatio) {
    const d = decode(buf);
    if (!ringed(d))
        return false;
    const y = Math.ceil(Math.max(1, ringRatio * d.height)) + 2;
    if (y >= d.height / 2)
        return false;
    const o = (y * d.width + (d.width >> 1)) * 4;
    return FLAG_RING.colour.every((c, i) => Math.abs(d.data[o + i] - c) <= 6);
}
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
