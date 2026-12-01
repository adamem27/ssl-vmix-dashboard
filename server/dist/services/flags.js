import fs from 'node:fs';
import { getSetting, setSetting } from '../db/db.js';
import { listAssets, saveUpload } from './assets.js';
import { FLAG_SLOTS, isShaped, ringRatioFor, ringWiderThan, thinRingFlag } from './flagShape.js';
const ROUNDED_VERSION = 'ringed-2';
/** Slots whose ring width changed in this version: their flags get the ring drawn again. */
const RERING = new Set(['flag_big']);
/** Once per ROUNDED_VERSION: rounds and rings (or rings again, thinner) the flags already uploaded (bundled or the operator's own), keeping the pictures. */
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
                // saveUpload rounds and rings flag slots (a new file name: vMix reloads it)
                if (!isShaped(buf))
                    saveUpload(ctx, 'team', t.id, slot, buf, `${t.code}_${slot}.png`);
                else if (RERING.has(slot) && ringWiderThan(buf, ringRatioFor(slot)))
                    saveUpload(ctx, 'team', t.id, slot, thinRingFlag(buf, ringRatioFor(slot)), `${t.code}_${slot}.png`, { flagRounded: true });
                else
                    continue;
                n++;
            }
            catch { /* unreadable file: left as it is */ }
        }
    }
    setSetting(ctx.db, 'flags.rounded', ROUNDED_VERSION);
    return n;
}
