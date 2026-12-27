// Import of Georacing exports ("Export GPX / XLS" of a race: one GPX + KML + XLS per participant and one
// <race>_elements.gpx with the buoys and committee boats). A whole event folder, a zip of it, or a zip per race.
// This file only reads the files; ../importGeoracing.ts writes them into the dashboard's event.
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { unzipSync } from 'fflate';
import type { RawPt } from '../analytics/kinematics.js';

export interface ExportFile { name: string; data: Uint8Array }
export interface Fix extends RawPt { sogKn?: number | null; cog?: number | null; battery?: number | null; alt?: number | null }
export interface ParsedRace {
  key: string; // folder path inside the export, e.g. "1_32 Finals/Day 1/A1"
  name: string; // "Race 1 - Group A"
  stage: string | null; // "1/32 Finals"
  boats: Map<string, Fix[]>; // actor name -> fixes
  elements: Map<string, Fix[]>;
}

const td = new TextDecoder();
/** "Race 1 - Group A_elements.gpx", also with a browser's download counter: "..._elements (1).gpx" */
const ELEMENTS_RE = /_elements(?:\s*\(\d+\))?\.gpx\s*$/i;

/** Tracks of a GPX file: name -> points. */
export function parseGpx(text: string): Map<string, Fix[]> {
  const out = new Map<string, Fix[]>();
  const trk = /<trk>\s*<name>([^<]*)<\/name>([\s\S]*?)<\/trk>/g;
  for (let m; (m = trk.exec(text)); ) {
    const pts: Fix[] = [];
    const re = /<trkpt lat="([-\d.]+)" lon="([-\d.]+)">(?:\s*<ele>([^<]*)<\/ele>)?\s*<time>([^<]*)<\/time>/g;
    for (let p; (p = re.exec(m[2])); ) pts.push({ lat: Number(p[1]), lon: Number(p[2]), alt: p[3] ? Number(p[3]) : null, t: Date.parse(p[4]) });
    for (let i = pts.length - 1; i >= 0; i--) if (![pts[i].t, pts[i].lat, pts[i].lon].every(Number.isFinite)) pts.splice(i, 1);
    out.set(decodeXml(m[1]), pts);
  }
  return out;
}

/** The XLS export is an HTML table with GPS time, position, speed (m/s), heading and battery per point. */
export function parseXls(text: string): Fix[] {
  const head = /<thead>([\s\S]*?)<\/thead>/.exec(text)?.[1] ?? '';
  const cols = [...head.matchAll(/<th>([^<]*)<\/th>/g)].map((c) => c[1].trim());
  const ix = (n: string) => cols.indexOf(n);
  const iT = ix('time_provider'), iLt = ix('lt'), iLg = ix('lg'), iS = ix('speed (m/s)'), iH = ix('heading'), iB = ix('bat'), iA = ix('al');
  if (iT < 0 || iLt < 0 || iLg < 0) return [];
  const out: Fix[] = [];
  for (const row of text.split('<tr>').slice(2)) {
    const c = row.split('<td>').slice(1).map((x) => x.replace(/<\/td>[\s\S]*$/, '').trim());
    if (c.length <= Math.max(iT, iLt, iLg) || !c[iLt] || !c[iLg]) continue; // cut off, or no position
    const t = Date.parse(c[iT].replace(' ', 'T') + 'Z');
    const lat = Number(c[iLt]), lon = Number(c[iLg]);
    if (!Number.isFinite(t) || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const num = (i: number) => (i >= 0 && c[i] !== '' && Number.isFinite(Number(c[i])) ? Number(c[i]) : null);
    const s = num(iS);
    out.push({ t, lat, lon, sogKn: s != null ? s * 1.943844 : null, cog: num(iH), battery: num(iB), alt: num(iA) });
  }
  return out;
}

const decodeXml = (s: string) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").trim();

/** Expands zips (also zips inside zips) into a flat list of files with their path. */
export function expand(files: ExportFile[], prefix = ''): ExportFile[] {
  const out: ExportFile[] = [];
  for (const f of files) {
    const name = prefix + f.name;
    if (/(^|\/)__MACOSX\//.test(name) || /(^|\/)\._/.test(name)) continue;
    if (/\.zip$/i.test(name)) {
      const inner = unzipSync(f.data);
      out.push(...expand(Object.entries(inner).filter(([n]) => !n.endsWith('/')).map(([n, d]) => ({ name: n, data: d })), name.replace(/\.zip$/i, '') + '/'));
    } else out.push({ name, data: f.data });
  }
  return out;
}

/** Reads a file or a folder from disk (recursively). */
export async function readExport(p: string): Promise<ExportFile[]> {
  const s = await stat(p);
  if (!s.isDirectory()) return expand([{ name: path.basename(p), data: new Uint8Array(await readFile(p)) }]);
  const out: ExportFile[] = [];
  const walk = async (dir: string, rel: string) => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      if (e.isDirectory()) await walk(path.join(dir, e.name), rel + e.name + '/');
      else out.push({ name: rel + e.name, data: new Uint8Array(await readFile(path.join(dir, e.name))) });
    }
  };
  await walk(p, '');
  return expand(out);
}

/** Groups export files into races. A race = the files next to one "<race>_elements.gpx". */
export function groupRaces(files: ExportFile[]): ParsedRace[] {
  const races: ParsedRace[] = [];
  for (const el of files.filter((f) => ELEMENTS_RE.test(f.name))) {
    const dir = el.name.includes('/') ? el.name.slice(0, el.name.lastIndexOf('/') + 1) : '';
    const raceName = el.name.slice(dir.length).replace(ELEMENTS_RE, '').trim();
    const elements = parseGpx(td.decode(el.data));
    const boats = new Map<string, Fix[]>();
    const siblings = files.filter((f) => f.name.startsWith(dir) && !f.name.slice(dir.length).includes('/') && f !== el);
    const actorOf = (n: string) => n.slice(dir.length).trim().replace(/\.(gpx|xls|kml)$/i, '').replace(raceName, '').replace(/^\s*-\s*/, '').trim();
    for (const f of siblings.filter((f) => /\.xls\s*$/i.test(f.name))) {
      const fx = parseXls(td.decode(f.data));
      if (fx.length) boats.set(actorOf(f.name), fx);
    }
    for (const f of siblings.filter((f) => /\.gpx\s*$/i.test(f.name))) {
      const a = actorOf(f.name);
      if (boats.has(a)) continue; // the XLS has speed, heading and battery: preferred
      const tr = [...parseGpx(td.decode(f.data)).values()][0];
      if (tr?.length) boats.set(a, tr);
    }
    const key = dir.replace(/\/$/, '');
    races.push({ key, name: raceName, stage: stageOf(key), boats, elements });
  }
  races.sort((a, b) => firstT(a) - firstT(b));
  // the same race exported twice (two folders) is kept once; two different races with one name get the folder as a suffix
  const out: ParsedRace[] = [];
  for (const r of races) {
    const same = out.find((o) => o.stage === r.stage && o.name === r.name);
    if (same && Math.abs(firstT(same) - firstT(r)) < 60_000) continue;
    if (same) r.name = `${r.name} (${r.key.split('/').pop()})`;
    out.push(r);
  }
  return out;
}

const firstT = (r: ParsedRace) => Math.min(...[...r.boats.values()].map((x) => x[0]?.t ?? Infinity));

/** "SSL Gold Cup Rio 2026/1_32 Finals/Day 1/A1" -> "1/32 Finals"; "Final day/Grand Final" -> "Final day" */
export function stageOf(key: string): string | null {
  const parts = key.split('/');
  const st = parts.find((p) => /final|round|stage|qualif|series/i.test(p) && !/\.zip$/i.test(p));
  return st ? st.replace(/(\d)_(\d)/g, '$1/$2') : null;
}

