import { z } from 'zod';
import { getSetting, setSetting } from '../db/db.js';
const TRACKING = 'modules.tracking';
export const trackingOn = (db) => getSetting(db, TRACKING) !== '0'; // on until somebody switches it off
export function registerModules(app, db, tracking) {
    const now = () => ({ tracking: trackingOn(db) });
    app.get('/api/modules', async () => now());
    app.put('/api/modules', async (req) => {
        const { tracking: on } = z.object({ tracking: z.boolean() }).parse(req.body);
        if (on !== trackingOn(db)) {
            setSetting(db, TRACKING, on ? '1' : '0');
            for (const p of tracking) {
                if (on)
                    p.start();
                else
                    p.pause();
            }
        }
        return now();
    });
}
