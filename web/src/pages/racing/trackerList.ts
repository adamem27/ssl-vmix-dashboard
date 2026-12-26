// A list of trackers pasted from Excel or typed: which column is what, by its heading or else by how the values look.
export type TrackerState = 'ok' | 'repair' | 'lost';
export interface TrackerFields { key: string; label: string; phone: string; iccid: string; operator: string; pin: string; validUntil: string; serial: string; state: TrackerState; notes: string }
export interface TrackerDetail extends Omit<TrackerFields, 'validUntil'> { id: number; validUntil: string | null; model: string | null; iccidSeen: string | null; heard: boolean; cmdPassword: string;
  /** the wanted profile, how far it got, and what the tracker is seen doing */
  collectS: number | null; sendS: number | null; profileState: '' | 'waiting' | 'set' | 'failed' | 'changed'; profileSentAt: number | null; limits: { minCollect: number } | null; command: string | null; measured: { collectS: number; sendS: number } | null }

type Key = keyof TrackerFields;
/** In this order: “Phone number of the SIM card” is a phone, “Serial number” is not our number. */
const HEAD: [Key, RegExp][] = [
  ['key', /imei/i], ['phone', /phone|telefon|\btel\b|msisdn/i], ['pin', /\bpin\b/i], ['validUntil', /valid|expir|ważn|wazn|until/i], ['serial', /serial|seryjn|s\/n|\bsn\b/i],
  ['operator', /operator|network|sieć|siec|provider/i], ['iccid', /iccid|\bsim\b/i], ['state', /state|status|\bstan\b/i], ['notes', /note|uwag|notat|comment/i], ['label', /number|numer|name|nazwa|\bnr\b|\bid\b|label/i],
];
export const COLUMNS: [Key, string][] = [['label', 'Our number'], ['key', 'IMEI'], ['phone', 'Phone'], ['iccid', 'SIM card (ICCID)'], ['operator', 'Operator'], ['pin', 'PIN'], ['validUntil', 'Valid until'], ['serial', 'Serial number'], ['state', 'State'], ['notes', 'Note']];

const STATE: [TrackerState, RegExp][] = [['repair', /repair|napraw|broken|zepsut/i], ['lost', /lost|zgub/i], ['ok', /ok|work|sprawn|good/i]];
const date = (v: string) => { const m = v.match(/^(\d{1,2})[./-](\d{1,2})[./-](20\d\d)$/); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : v; };
const bare = (v: string) => v.replace(/[\s()-]/g, '');
const guess = (v: string): Key => { const b = bare(v); return /^\d{15}$/.test(b) ? 'key' : /^89\d{15,20}F?$/i.test(b) ? 'iccid' : /^\+?\d{9,14}$/.test(b) ? 'phone' : 'label'; };

export function readTrackers(text: string): Partial<TrackerFields>[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const cut = lines[0].includes('\t') ? '\t' : lines[0].includes(';') ? ';' : lines[0].includes(',') ? ',' : /\s+/, rows = lines.map((l) => l.split(cut).map((c) => c.trim().replace(/^"(.*)"$/, '$1').trim()));
  const names = rows[0].map((c) => HEAD.find(([, re]) => re.test(c))?.[0]), headed = names.includes('key') && !rows[0].some((c) => guess(c) === 'key');
  return (headed ? rows.slice(1) : rows).map((cells) => {
    const out: Partial<TrackerFields> = {};
    cells.forEach((v, i) => {
      if (!v) return;
      let k = headed ? names[i] : guess(v);
      if (!k) return;
      if (!headed && out[k]) k = 'notes';
      if (k === 'state') { const s = STATE.find(([, re]) => re.test(v)); if (s) out.state = s[0]; return; }
      out[k] = k === 'validUntil' ? date(v) : k === 'key' ? bare(v) : k === 'notes' && out.notes ? `${out.notes} ${v}` : v;
    });
    return out;
  });
}

/** Tab-separated with headings: goes into Excel and comes back through readTrackers. */
export const writeTrackers = (l: TrackerDetail[]) => [COLUMNS.map(([, h]) => h), ...l.map((t) => COLUMNS.map(([k]) => String((k === 'iccid' ? t.iccid || t.iccidSeen : t[k]) ?? '').replace(/[\t\r\n]+/g, ' ')))].map((r) => r.join('\t')).join('\n');

/** An IMEI has 15 digits, the last one a check digit: catches most typing mistakes. */
export function imeiProblem(v: string): string | null {
  if (!/^\d{15}$/.test(v)) return 'An IMEI has 15 digits.';
  const sum = [...v].reduce((n, c, i) => { const d = Number(c) * (i % 2 ? 2 : 1); return n + (d > 9 ? d - 9 : d); }, 0);
  return sum % 10 ? 'One of the digits looks wrong.' : null;
}
/** The same card: one of the two numbers may lack the check digit. */
export const sameSim = (a: string, b: string) => { const x = a.replace(/F$/i, ''), y = b.replace(/F$/i, ''); return x.startsWith(y) || y.startsWith(x); };
