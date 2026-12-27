// A vMix that behaves: its inputs, eight overlay channels, the values set in the titles, and refusals for what a real one
// refuses (an unknown input or function). Behind it a Companion that takes the key labels.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const SRC = path.join(import.meta.dirname, '../../src/services');
/** Every title field the source writes to: `NAME ${n}.Text` stands for NAME 1 … NAME 9. */
function fieldsIn(files: string[]): string[] {
  const out = new Set<string>();
  for (const f of files) {
    for (const m of fs.readFileSync(path.join(SRC, f), 'utf8').matchAll(/['`]([A-Za-z][^'`\n]{0,40}?\.(?:Text|Source))['`]/g)) {
      const parts = m[1].split(/\$\{[^}]*\}/);
      if (parts.length === 1) out.add(m[1]);
      else if (parts.length === 2) for (let n = 1; n <= 9; n++) out.add(parts.join(String(n)));
    }
  }
  return [...out].filter((x) => !/[${}|()[\]\\*]/.test(x));
}
export const BOARD_FIELDS = ['Top text.Text', 'Bottom text.Text', ...fieldsIn(['showData.ts', 'vmixResults.ts', 'lowerthirds.ts', 'show.ts', 'matchboard/matchboard.ts'].filter((f) => fs.existsSync(path.join(SRC, f))))];
export const TRACK_FIELDS = fieldsIn(['tracking/fields.ts', 'tracking/engine.ts', 'tracking/images.ts']);

export interface FakeInput { title: string; type?: string; fields?: string[] }
const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export class VMix {
  up = true;
  /** the functions it answers 500 to */
  broken: RegExp | null = null;
  overlays: Record<number, string> = {};
  active = '1';
  calls: string[] = [];
  /** what a real vMix would have ignored or refused: must stay empty */
  refused: string[] = [];
  values = new Map<string, string>();
  companion = { up: true, status: 200, labels: new Map<string, string>(), posts: [] as string[] };
  constructor(public inputs: FakeInput[]) {}

  private find(ref: string) {
    const at = this.inputs.findIndex((x, i) => ref === `k${i + 1}` || ref === String(i + 1) || x.title.toLowerCase() === ref.toLowerCase());
    return at < 0 ? null : at;
  }
  onAir() { return Object.entries(this.overlays).filter(([, v]) => v).map(([n, v]) => `${n}:${this.inputs[Number(v) - 1].title}`); }
  value(title: string, field: string) { return this.values.get(`${this.inputs.findIndex((x) => x.title === title)}|${field}`); }
  xml() {
    const inputs = this.inputs.map((x, i) => {
      const f = (x.fields ?? []).map((n, k) => { const tag = n.endsWith('.Source') ? 'image' : 'text'; return `<${tag} index="${k}" name="${esc(n)}">${esc(this.values.get(`${i}|${n}`) ?? '')}</${tag}>`; }).join('');
      return `<input key="k${i + 1}" number="${i + 1}" type="${x.type ?? 'GT'}" title="${esc(x.title)}" state="Paused" position="0" duration="0">${f}</input>`;
    }).join('');
    const ov = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => (this.overlays[n] ? `<overlay number="${n}">${this.overlays[n]}</overlay>` : `<overlay number="${n}" />`)).join('');
    return `<vmix><version>28.0.0.39</version><edition>4K</edition><inputs>${inputs}</inputs><overlays>${ov}</overlays><preview>2</preview><active>${this.active}</active></vmix>`;
  }
  /** The same vMix on a real port. */
  async listen(): Promise<{ url: string; close(): Promise<void> }> {
    const srv = http.createServer(async (req, res) => { const r = await this.fetcher(`http://127.0.0.1${req.url}`); res.statusCode = r.status; res.end(await r.text()); });
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
    return { url: `http://127.0.0.1:${(srv.address() as { port: number }).port}`, close: () => new Promise((ok) => { srv.closeAllConnections(); srv.close(() => ok()); }) };
  }
  fetcher = async (url: any, init: any = {}): Promise<any> => {
    const u = new URL(String(url));
    const answer = (status: number, body = '') => ({ ok: status < 400, status, text: async () => body, json: async () => JSON.parse(body || '{}'), arrayBuffer: async () => new ArrayBuffer(0) });
    const loc = /^\/api\/location\/(.+)\/style$/.exec(u.pathname);
    if (loc) {
      if (!this.companion.up) throw new Error('connect ECONNREFUSED');
      this.companion.posts.push(loc[1]);
      if (this.companion.status < 300) this.companion.labels.set(loc[1], u.searchParams.get('text') ?? '');
      return answer(this.companion.status);
    }
    if (!this.up) throw new Error('connect ECONNREFUSED');
    if (!/^\/api\/?$/.test(u.pathname)) return answer(404);
    const fn = u.searchParams.get('Function');
    if (!fn) return answer(200, this.xml());
    this.calls.push(decodeURIComponent(u.search.slice(1)));
    if (this.broken?.test(fn)) return answer(500, 'Function did not complete successfully.');
    const no = () => { this.refused.push(decodeURIComponent(u.search)); return answer(500, 'Function did not complete successfully.'); };
    const ref = u.searchParams.get('Input');
    const at = ref === null ? null : this.find(ref);
    if (ref !== null && at === null) return no();
    const over = /^OverlayInput([1-8])(In|Out|Off|Zoom)?$/.exec(fn);
    if (/^SetText$|^SetImage$/.test(fn)) {
      const name = u.searchParams.get('SelectedName') ?? '';
      if (at === null || !(this.inputs[at].fields ?? []).includes(name)) return no();
      const v = u.searchParams.get('Value') ?? '';
      if (/undefined|NaN|\[object|null/.test(v)) this.refused.push(`${name}=${v}`);
      this.values.set(`${at}|${name}`, v);
    } else if (over) {
      const n = Number(over[1]);
      if (over[2] === 'In') { if (at === null) return no(); this.overlays[n] = String(at + 1); }
      else if (over[2] === 'Out' || over[2] === 'Off') this.overlays[n] = '';
      else if (at !== null) this.overlays[n] = this.overlays[n] === String(at + 1) ? '' : String(at + 1);
    } else if (fn === 'OverlayInputAllOff') this.overlays = {};
    else if (fn === 'AddInput') { const [type, file] = (u.searchParams.get('Value') ?? '').split('|'); this.inputs = [...this.inputs, { title: file.split(/[\\/]/).pop() ?? file, type, fields: [] }]; }
    else if (fn === 'SetInputName' && at !== null) this.inputs = this.inputs.map((x, i) => (i === at ? { ...x, title: u.searchParams.get('Value') ?? '' } : x));
    return answer(200, 'Function completed successfully.');
  };
}
