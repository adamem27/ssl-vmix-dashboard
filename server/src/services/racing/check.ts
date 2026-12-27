// What the race office types in, checked before it is stored: a wrong value is refused with a sentence, never kept silently.
import { badRequest } from '../errors.js';

/** A number between min and max, or null when empty. */
export function numOr(v: unknown, what: string, min: number, max: number, whole = false): number | null {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.trim().replace(',', '.')) : NaN;
  if (!Number.isFinite(n) || n < min || n > max || (whole && !Number.isInteger(n))) throw badRequest(`${what}: ${whole ? 'a whole number' : 'a number'} from ${min} to ${max}.`);
  return n;
}
/** The same, but it has to be there. */
export function num(v: unknown, what: string, min: number, max: number, whole = false): number {
  const n = numOr(v, what, min, max, whole);
  if (n == null) throw badRequest(`${what}: a number from ${min} to ${max}.`);
  return n;
}
/** A moment as ms or as a date in text; null when empty. */
export function timeOr(v: unknown, what = 'Time'): number | null {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : NaN;
  if (!Number.isFinite(n) || n < 0 || n > 4e12) throw badRequest(`${what}: not a time.`);
  return Math.round(n);
}
export function text(v: unknown, what: string, max = 500): string {
  if (v == null) return '';
  if (typeof v !== 'string' && typeof v !== 'number') throw badRequest(`${what}: a text.`);
  return String(v).slice(0, max);
}
/** The id of something in the database, or null when none is chosen. */
export const idOr = (v: unknown, what: string) => numOr(v, what, 1, Number.MAX_SAFE_INTEGER, true);
