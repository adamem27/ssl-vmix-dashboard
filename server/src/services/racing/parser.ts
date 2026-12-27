// Parser protokołu Queclink @Track (ASCII) dla GL320M/GL320MG i pokrewnych.
// Format: +RESP:GTxxx,<wersja protokołu>,<IMEI>,<nazwa urządzenia>,...,<czas wysłania>,<licznik>$
// Układ pól różni się między modelami i wersjami firmware, więc pozycje szukamy po wzorcu:
// blok GNSS to zawsze <dokładność>,<prędkość km/h>,<kurs>,<wysokość>,<lon>,<lat>,<czas UTC YYYYMMDDHHMMSS>.

export interface Fix {
  time: Date;
  lat: number;
  lon: number;
  speedKmh: number | null;
  course: number | null;
  altitude: number | null;
  hdop: number | null;
}

export interface TrackMessage {
  raw: string;
  kind: 'RESP' | 'BUFF' | 'ACK';
  type: string; // np. GTFRI, GTINF, GTSTT, GTHBD
  protocolVersion: string;
  deviceType: string | null; // np. GL320M (z prefiksu wersji protokołu)
  imei: string;
  deviceName: string;
  fixes: Fix[];
  batteryPercent: number | null;
  /** number of the SIM card, reported in GTINF */
  iccid: string | null;
  /** mobile signal 0–31 (CSQ), reported in GTINF */
  csq: number | null;
  sendTime: Date | null;
  count: string;
  /** ACK of a command: the serial number the command had */
  serial: string | null;
  /** Odpowiedź do odesłania trackerowi (heartbeat / SACK), jeśli wymagana. */
  reply: string | null;
}

const DEVICE_PREFIX: Record<string, string> = { C3: 'GL320M', C2: 'GV600M', '2C': 'GL300W', '1A': 'GL300', '30': 'GL300 (new)' };

const TIME_RE = /^\d{14}$/;
const NUM_RE = /^-?\d+(\.\d+)?$/;

function parseTime(s: string): Date | null {
  if (!TIME_RE.test(s)) return null;
  const d = new Date(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12), +s.slice(12, 14)));
  // month 13 or 25:00 would roll over into another day
  return !isNaN(d.getTime()) && d.toISOString().replace(/\D/g, '').startsWith(s) ? d : null;
}

function num(s: string | undefined): number | null {
  return s !== undefined && NUM_RE.test(s) ? Number(s) : null;
}

/** Dzieli strumień bajtów na pełne wiadomości (zakończone '$'). Zwraca wiadomości i niedokończoną resztę. */
export function splitFrames(buffer: string): { frames: string[]; rest: string } {
  const frames: string[] = [];
  let start = 0;
  for (let i = 0; i < buffer.length; i++) {
    if (buffer[i] === '$') {
      const frame = buffer.slice(start, i + 1).trim();
      if (frame) frames.push(frame);
      start = i + 1;
    }
  }
  return { frames, rest: buffer.slice(start) };
}

export function parseMessage(raw: string): TrackMessage | null {
  // a message cut off by a lost connection (or noise) in front of a whole one: only the last beginning counts
  const begin = Math.max(...['+RESP:', '+BUFF:', '+ACK:'].map((h) => raw.lastIndexOf(h)), 0);
  const m = /^\+(RESP|BUFF|ACK):(GT[A-Z]{3}),(.*?)\$?$/.exec(raw.slice(begin).trim());
  if (!m) return null;
  const kind = m[1] as TrackMessage['kind'];
  const type = m[2];
  const f = m[3].split(',');
  const protocolVersion = f[0] ?? '';
  const imei = f[1] ?? '';
  const count = f[f.length - 1] ?? '';
  const sendTime = parseTime(f[f.length - 2] ?? '');

  // Szukamy bloków GNSS: czas UTC poprzedzony przez lon, lat w poprawnym zakresie.
  // Pomijamy ostatni znacznik czasu (to czas wysłania, nie fix).
  const fixes: Fix[] = [];
  let lastFixIdx = -1;
  const lastIdx = sendTime ? f.length - 2 : f.length;
  for (let i = 6; i < lastIdx; i++) {
    const time = parseTime(f[i]);
    if (!time) continue;
    const lon = num(f[i - 2]);
    const lat = num(f[i - 1]);
    if (lon === null || lat === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    if (lat === 0 && lon === 0) continue; // brak fixa
    lastFixIdx = i;
    fixes.push({
      time,
      lat,
      lon,
      altitude: num(f[i - 3]),
      course: num(f[i - 4]),
      speedKmh: num(f[i - 5]),
      hdop: num(f[i - 6]),
    });
  }

  // Bateria: w GTFRI/GTERI dla GL320M to pole po bloku komórkowym (MCC,MNC,LAC,CellID,reserved).
  let batteryPercent: number | null = null;
  if (fixes.length && (type === 'GTFRI' || type === 'GTERI')) {
    const b = num(f[lastFixIdx + 6]);
    if (b !== null && b >= 0 && b <= 100 && Number.isInteger(b)) batteryPercent = b;
  }

  // GTINF of the GL300 family: state, ICCID, CSQ, BER, …, time of the last fix, battery %.
  let csq: number | null = null, iccid: string | null = null;
  if (type === 'GTINF' && /^(C3|2C|1A)/.test(protocolVersion)) {
    const c = num(f[5]), b = num(f[17]);
    if (c !== null && Number.isInteger(c) && c >= 0 && c <= 31) csq = c;
    if (/^\d{17,21}[\dF]?$/i.test(f[4] ?? '')) iccid = f[4].toUpperCase();
    if (parseTime(f[16] ?? '') && b !== null && Number.isInteger(b) && b >= 0 && b <= 100) batteryPercent = b;
  }

  let reply: string | null = null;
  if (kind === 'ACK' && type === 'GTHBD') reply = `+SACK:GTHBD,${protocolVersion},${count}$`;
  else if (kind !== 'ACK') reply = `+SACK:${count}$`;

  return {
    raw: raw.trim(),
    kind,
    type,
    protocolVersion,
    deviceType: DEVICE_PREFIX[protocolVersion.slice(0, 2)] ?? null,
    imei,
    deviceName: f[2] ?? '',
    fixes,
    batteryPercent,
    csq,
    iccid,
    sendTime,
    count,
    serial: kind === 'ACK' && type !== 'GTHBD' ? f[f.length - 3] || null : null,
    reply,
  };
}
