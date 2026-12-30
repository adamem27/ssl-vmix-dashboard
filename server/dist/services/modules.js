import { z } from 'zod';
import { getSetting, setSetting } from '../db/db.js';
const TRACKING = 'modules.tracking';
const GRAPHICS = 'modules.graphics';
export const trackingOn = (db) => getSetting(db, TRACKING) !== '0'; // on until somebody switches it off
export const graphicsOn = (db) => getSetting(db, GRAPHICS) !== '0';
export function registerModules(app, db, tracking, onGraphics) {
    const now = () => ({ tracking: trackingOn(db), graphics: graphicsOn(db) });
    app.get('/api/modules', async () => now());
    app.put('/api/modules', async (req) => {
        const b = z.object({ tracking: z.boolean(), graphics: z.boolean() }).partial().parse(req.body);
        if (b.tracking !== undefined && b.tracking !== trackingOn(db)) {
            setSetting(db, TRACKING, b.tracking ? '1' : '0');
            for (const p of tracking) {
                if (b.tracking)
                    p.start();
                else
                    p.pause();
            }
        }
        if (b.graphics !== undefined && b.graphics !== graphicsOn(db)) {
            setSetting(db, GRAPHICS, b.graphics ? '1' : '0');
            onGraphics?.(b.graphics);
        }
        return now();
    });
}
