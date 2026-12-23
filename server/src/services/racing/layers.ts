// What the viewers of a race see: layers the operator can switch off while it runs (Control → What viewers see).
import { badRequest } from '../errors.js';

export const LAYERS = ['ranking', 'splits', 'analysis', 'course', 'marks', 'laylines', 'trails', 'labels', 'wind'] as const;
export type Layer = (typeof LAYERS)[number];

export const hiddenLayers = (v: string | null | undefined): Layer[] => { const set = new Set((v ?? '').split(',')); return LAYERS.filter((l) => set.has(l)); };
export function packLayers(v: unknown): string {
  if (!Array.isArray(v) || v.some((x) => !LAYERS.includes(x))) throw badRequest('Unknown layer.');
  return hiddenLayers(v.join(',')).join(',');
}
