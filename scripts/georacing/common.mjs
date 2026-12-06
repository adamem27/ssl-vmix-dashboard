// Shared helpers for the GeoRacing tools (recorder, archive download).
// The token is never written to disk by these tools and is masked in every log line.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Minimal --key value / --flag parser. */
export function parseArgs(argv = process.argv.slice(2)) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) out[key] = true;
    else { out[key] = next; i++; }
  }
  return out;
}

/** Token from --token, GEORACING_TOKEN, or data/georacing-token.txt (data/ is git-ignored). */
export function readToken(args) {
  if (typeof args.token === 'string' && args.token) return args.token.trim();
  if (process.env.GEORACING_TOKEN) return process.env.GEORACING_TOKEN.trim();
  const file = path.join(repoRoot, 'data', 'georacing-token.txt');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  return '';
}

export function makeClient({ token, base = 'https://apiv3.georacing.com/', timeoutMs = 4000 }) {
  const mask = (s) => (token ? String(s).split(token).join('***') : String(s));
  /** GET one resource. Returns { status, text, ms } or { error }. Never throws. */
  async function get(params) {
    const url = new URL(base);
    url.searchParams.set('token', token);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    const t0 = Date.now();
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { 'cache-control': 'no-cache' } });
      const text = await res.text();
      return { status: res.status, text, ms: Date.now() - t0 };
    } catch (e) {
      return { error: mask(e?.cause?.code || e?.name || e?.message || e), ms: Date.now() - t0 };
    }
  }
  return { get, mask };
}

/** GeoRacing sometimes puts raw control characters inside strings (e.g. HTML analysis in races). */
export function parseJson(text) {
  if (!text || !text.trim()) return undefined;
  try { return JSON.parse(text); } catch { /* fall through */ }
  try { return JSON.parse(text.replace(/[\u0000-\u001f]/g, ' ')); } catch { return undefined; }
}

/** A JSON body that means "no data yet" (missing file, empty array, blank). */
export function isEmptyBody(text) {
  const t = (text || '').trim();
  return t === '' || t === '[]' || t === '{}' || t === 'null';
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function log(...parts) {
  const ts = new Date().toISOString().slice(11, 19);
  console.log(`[${ts}]`, ...parts);
}

export function safeName(s) {
  return String(s).replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80) || 'x';
}
