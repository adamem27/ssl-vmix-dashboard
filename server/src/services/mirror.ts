import fs from 'node:fs';
import path from 'node:path';
import { createHmac, timingSafeEqual } from 'node:crypto';

export interface MirrorFile { path: string; size: number; mtime: number }

/** Every file in the assets folder (workbook included), with forward-slash relative paths. */
export function listMirrorFiles(assetsDir: string): MirrorFile[] {
  const out: MirrorFile[] = [];
  const walk = (dir: string, rel: string) => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, r);
      else if (e.isFile() && !e.name.endsWith('.tmp')) {
        const st = fs.statSync(full);
        out.push({ path: r, size: st.size, mtime: Math.floor(st.mtimeMs) });
      }
    }
  };
  walk(assetsDir, '');
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/** Resolves a manifest path inside the assets folder; null when it would escape it. */
export function mirrorFilePath(assetsDir: string, rel: string): string | null {
  const root = path.resolve(assetsDir);
  const full = path.resolve(root, ...rel.split('/'));
  return full.startsWith(root + path.sep) ? full : null;
}

/** Basic auth check; any user name, the password must match. */
export function passwordOk(header: string | undefined, password: string): boolean {
  const m = /^Basic\s+(.+)$/i.exec(header ?? '');
  if (!m) return false;
  const decoded = Buffer.from(m[1], 'base64').toString('utf8');
  const given = Buffer.from(decoded.slice(decoded.indexOf(':') + 1));
  const want = Buffer.from(password);
  return given.length === want.length && timingSafeEqual(given, want);
}

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Login cookie value: derived from the password, so changing the password logs everyone out. */
export const authToken = (password: string) => createHmac('sha256', password).update('ssl-vmix-dashboard login').digest('hex');

export function cookieOk(header: string | undefined, password: string): boolean {
  const m = /(?:^|;\s*)ssl_auth=([0-9a-f]+)/.exec(header ?? '');
  return !!m && safeEqual(m[1], authToken(password));
}

/** The VANTO logo of the login page (web/src/components/Brand.tsx has the same drawing for the dashboard). */
const LOGO = '<svg viewBox="0 0 1000 290.6" role="img" aria-label="Vanto"><path fill="#E3EE4C" fill-rule="evenodd" d="M0 0L9.4 1.7L18.8 3.4L28 5L37.1 6.7L46.1 8.3L55 10L63.8 11.6L72.5 13.2L81.1 14.8L89.5 16.4L95.3 34.7L101 52.7L106.6 70.4L112.2 87.8L117.8 104.9L123.3 121.7L128.8 138.2L134.2 154.5L139.6 170.5L144.9 186.2L150.2 170.1L155.4 154.3L160.6 138.7L165.7 123.4L170.8 108.4L175.9 93.7L180.9 79.2L185.8 65L190.7 51.1L195.6 37.4L202.6 38.9L209.6 40.3L216.4 41.8L223.2 43.2L229.9 44.6L236.4 46L242.9 47.4L249.3 48.8L255.6 50.1L261.8 51.5L255 69.5L248 88.1L241 107.4L233.8 127.2L226.5 147.6L219.2 168.7L211.7 190.4L204 212.7L196.3 235.7L188.5 259.3L180 261L171.4 262.8L162.7 264.5L153.9 266.3L144.9 268.1L135.8 269.9L126.5 271.7L117.1 273.5L107.6 275.4L97.9 277.2L88.7 252.7L79.3 227.5L69.9 201.6L60.3 175L50.5 147.6L40.7 119.6L30.7 90.8L20.6 61.3L10.4 31Z M271.8 53.6L278.8 55.2L285.7 56.7L292.5 58.2L299.2 59.7L305.7 61.1L312.2 62.6L318.5 64L324.7 65.4L330.9 66.7L336.9 68.1L342.5 85L348 101.4L353.4 117.3L358.7 132.7L363.9 147.6L369.1 162.1L374.2 176.1L379.2 189.8L384.1 203L388.9 215.8L384.5 216.7L380.1 217.6L375.5 218.6L370.9 219.6L366.3 220.6L361.6 221.7L356.8 222.7L351.9 223.8L347 224.9L342 226L338.5 216.4L335 206.5L331.5 196.4L327.9 186.1L324.3 175.6L320.6 164.9L317 154L313.3 142.9L309.5 131.5L305.7 120L301.9 131.2L298 142.7L294.1 154.4L290.2 166.3L286.2 178.5L282.2 190.9L278.1 203.6L274.1 216.5L269.9 229.6L265.7 243L259.6 244.3L253.3 245.6L247 247L240.5 248.4L234 249.8L227.4 251.2L220.7 252.6L213.9 254L207 255.5L200.1 256.9L207.7 233.8L215.3 211.3L222.7 189.4L230.1 168.2L237.3 147.6L244.4 127.6L251.4 108.3L258.3 89.5L265.1 71.3Z M396.5 81L400.5 81.8L404.5 82.6L408.4 83.4L412.3 84.1L416.1 84.8L419.9 85.4L423.7 86L427.4 86.5L431.1 87L434.7 87.4L438.7 94.3L442.6 100.8L446.5 107.3L450.5 113.8L454.5 120.4L458.5 127.1L462.6 134L466.7 141L470.9 148.2L475.2 155.5L475.2 148.2L475.2 140.8L475.2 133.4L475.2 126.1L475.2 118.7L475.2 111.4L475.2 104L475.2 96.7L475.2 89.3L475.2 81.9L479.2 81.1L483.2 80.3L487.3 79.5L491.5 78.6L495.7 77.7L500 76.8L504.3 75.9L508.7 74.9L513.1 73.9L517.6 72.9L517.6 87.9L517.6 102.8L517.6 117.7L517.6 132.7L517.6 147.6L517.6 162.6L517.6 177.5L517.6 192.5L517.6 207.4L517.6 222.3L513.1 221.3L508.7 220.4L504.3 219.4L500 218.5L495.7 217.6L491.5 216.7L487.3 215.8L483.2 214.9L479.2 214.1L475.2 213.3L470.9 205.2L466.7 197.4L462.6 189.7L458.5 182.2L454.5 174.9L450.5 167.8L446.5 160.8L442.6 153.9L438.7 147.2L434.7 140.4L434.7 147.2L434.7 153.9L434.7 160.6L434.7 167.4L434.7 174.1L434.7 180.9L434.7 187.6L434.7 194.4L434.7 201.1L434.7 207.9L431.1 208.3L427.4 208.7L423.7 209.3L419.9 209.9L416.1 210.5L412.3 211.2L408.4 211.9L404.5 212.6L400.5 213.4L396.5 214.2L396.5 200.9L396.5 187.6L396.5 174.3L396.5 160.9L396.5 147.6L396.5 134.3L396.5 121L396.5 107.7L396.5 94.4Z M526.1 71L540 67.9L554.4 64.7L569.5 61.3L585.1 57.9L601.3 54.3L618.2 50.6L635.8 46.8L654 43L673 39L692.6 35L692.6 41.3L692.6 47.6L692.6 53.9L692.6 60.2L692.6 66.5L692.6 72.8L692.6 79.1L692.6 85.4L692.6 91.7L692.6 98.1L686.1 98.6L679.6 99.2L673.2 99.8L666.9 100.4L660.6 101L654.5 101.5L648.4 102.1L642.4 102.7L636.4 103.2L630.6 103.8L630.6 118.1L630.6 132.5L630.6 146.8L630.6 161.2L630.6 175.5L630.6 189.9L630.6 204.2L630.6 218.6L630.6 233L630.6 247.3L624.6 246L618.7 244.7L612.8 243.5L607 242.2L601.3 241L595.7 239.7L590.2 238.5L584.7 237.3L579.3 236.1L574 234.9L574 222.4L574 209.8L574 197.2L574 184.6L574 172.1L574 159.5L574 146.9L574 134.4L574 121.8L574 109.2L568.9 109.7L563.9 110.2L559 110.7L554.1 111.2L549.3 111.7L544.5 112.1L539.8 112.6L535.2 113L530.6 113.5L526.1 113.9L526.1 109.6L526.1 105.4L526.1 101.1L526.1 96.8L526.1 92.5L526.1 88.2L526.1 83.9L526.1 79.6L526.1 75.3Z M1000 147.6L999.6 158.7L998.5 169.6L996.6 180.5L993.9 191.1L990.5 201.4L986.5 211.4L981.7 221L976.3 230.1L970.3 238.7L963.7 246.7L956.5 254.2L948.9 261L940.8 267.1L932.3 272.5L923.5 277.3L914.3 281.3L904.9 284.6L895.3 287.2L885.6 289L875.7 290.2L865.8 290.6L855.9 290.4L846 289.5L836.2 288L826.5 286L817 283.3L807.6 280.2L798.6 276.5L789.8 272.4L781.2 267.9L773.1 263L765.2 257.7L757.8 252.1L750.7 246.2L744.1 240.1L737.9 233.7L732.1 227.2L726.9 220.4L722 213.5L717.7 206.5L713.9 199.4L710.5 192.1L707.7 184.8L705.4 177.5L703.5 170L702.3 162.6L701.5 155.1L701.2 147.6L701.5 140.1L702.3 132.7L703.5 125.2L705.4 117.8L707.7 110.4L710.5 103.1L713.9 95.9L717.7 88.8L722 81.7L726.9 74.8L732.1 68.1L737.9 61.5L744.1 55.2L750.7 49L757.8 43.2L765.2 37.6L773.1 32.3L781.2 27.4L789.8 22.8L798.6 18.7L807.6 15.1L817 11.9L826.5 9.3L836.2 7.2L846 5.7L855.9 4.9L865.8 4.7L875.7 5.1L885.6 6.3L895.3 8.1L904.9 10.7L914.3 14L923.5 18L932.3 22.7L940.8 28.2L948.9 34.3L956.5 41.1L963.7 48.5L970.3 56.6L976.3 65.2L981.7 74.3L986.5 83.9L990.5 93.9L993.9 104.2L996.6 114.8L998.5 125.6L999.6 136.6ZM902.5 143.2L902.1 138.9L901.4 134.6L900.3 130.3L899 126.2L897.4 122.1L895.6 118.2L893.5 114.5L891.1 110.9L888.5 107.5L885.7 104.3L882.6 101.3L879.4 98.6L876 96.1L872.5 93.9L868.8 91.9L864.9 90.2L861 88.7L857 87.6L852.9 86.7L848.7 86.1L844.5 85.7L840.3 85.6L836.2 85.9L832 86.3L827.9 87L823.8 88L819.8 89.2L815.9 90.7L812.1 92.4L808.4 94.2L804.9 96.3L801.5 98.6L798.3 101.1L795.2 103.7L792.3 106.5L789.6 109.4L787.2 112.5L784.9 115.6L782.8 118.9L781 122.3L779.4 125.8L778.1 129.3L776.9 132.9L776.1 136.5L775.4 140.2L775.1 143.9L774.9 147.6L775.1 151.3L775.4 155L776.1 158.7L776.9 162.4L778.1 166L779.4 169.5L781 173L782.8 176.3L784.9 179.6L787.2 182.8L789.6 185.9L792.3 188.8L795.2 191.6L798.3 194.2L801.5 196.7L804.9 198.9L808.4 201L812.1 202.9L815.9 204.6L819.8 206L823.8 207.2L827.9 208.2L832 208.9L836.2 209.4L840.3 209.6L844.5 209.6L848.7 209.2L852.9 208.6L857 207.7L861 206.5L864.9 205.1L868.8 203.4L872.5 201.4L876 199.2L879.4 196.7L882.6 193.9L885.7 191L888.5 187.8L891.1 184.4L893.5 180.8L895.6 177L897.4 173.1L899 169.1L900.3 164.9L901.4 160.7L902.1 156.4L902.5 152L902.7 147.6Z"/><circle cx="822.2" cy="140" r="31.9" fill="#FF6B3D"/></svg>';

export const loginPage = (failed: boolean) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Vanto · login</title><link rel="icon" href="/vanto.svg">
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0e2c;color:#f6f4e8;font:15px system-ui,sans-serif}form{display:flex;flex-direction:column;gap:12px;width:280px}
svg{width:190px;margin:0 auto 26px}input,button{font:inherit;padding:10px 12px;border-radius:6px;border:1px solid #39428c;background:#1a2160;color:inherit}button{background:#e3ee4c;border-color:#e3ee4c;color:#1a2160;font-weight:700;cursor:pointer}p{margin:0;color:#ff9a7a;font-size:13px}</style></head>
<body><form method="post" action="/login">${LOGO}<input type="password" name="password" placeholder="Password" aria-label="Password" autofocus required>${failed ? '<p role="alert">Wrong password.</p>' : ''}<button>Log in</button></form></body></html>`;
