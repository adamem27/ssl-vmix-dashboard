import fs from 'node:fs';
import { getSetting, setSetting } from '../db/db.js';
import { listAssets, saveUpload } from './assets.js';
import { FLAG_SLOTS, hasRing, isRounded } from './flagShape.js';
const ROUNDED_VERSION = 'ringed-1';
/** Once per ROUNDED_VERSION: rounds and rings the flags already uploaded (bundled or the operator's own), keeping the pictures. */
export function roundStoredFlagsOnStart(ctx) {
    if (getSetting(ctx.db, 'flags.rounded') === ROUNDED_VERSION)
        return 0;
    const teams = ctx.db.prepare('SELECT id, code FROM teams').all();
    let n = 0;
    for (const t of teams) {
        const assets = listAssets(ctx, 'team', t.id);
        for (const slot of FLAG_SLOTS) {
            const a = assets[slot];
            if (!a || a.storageKind !== 'upload' || !a.storedPath || !fs.existsSync(a.storedPath))
                continue;
            try {
                const buf = fs.readFileSync(a.storedPath);
                if (isRounded(buf) && hasRing(buf))
                    continue;
                saveUpload(ctx, 'team', t.id, slot, buf, `${t.code}_${slot}.png`); // saveUpload rounds and rings flag slots (a new file name: vMix reloads it)
                n++;
            }
            catch { /* unreadable file: left as it is */ }
        }
    }
    setSetting(ctx.db, 'flags.rounded', ROUNDED_VERSION);
    return n;
}
