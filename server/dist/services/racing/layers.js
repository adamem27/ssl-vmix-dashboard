// What the viewers of a race see: layers the operator can switch off while it runs (Control → What viewers see).
import { badRequest } from '../errors.js';
export const LAYERS = ['ranking', 'splits', 'analysis', 'course', 'marks', 'laylines', 'trails', 'labels', 'wind'];
export const hiddenLayers = (v) => { const set = new Set((v ?? '').split(',')); return LAYERS.filter((l) => set.has(l)); };
export function packLayers(v) {
    if (!Array.isArray(v) || v.some((x) => !LAYERS.includes(x)))
        throw badRequest('Unknown layer.');
    return hiddenLayers(v.join(',')).join(',');
}
