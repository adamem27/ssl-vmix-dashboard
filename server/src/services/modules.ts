// The parts of the program that can be switched off. Tracking off: no tracker is received, no race runs by itself, no
// tracking title is written to vMix; what was recorded stays and can be played back. The plain graphics never need it.
// HTML graphics off: its output pages show nothing and its keys do nothing; the graphics and playlists stay.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getSetting, setSetting, type DB } from '../db/db.js';

const TRACKING = 'modules.tracking';
const GRAPHICS = 'modules.graphics';
export const trackingOn = (db: DB) => getSetting(db, TRACKING) !== '0'; // on until somebody switches it off
export const graphicsOn = (db: DB) => getSetting(db, GRAPHICS) !== '0';

interface Part { start(): void; pause(): void }
export function registerModules(app: FastifyInstance, db: DB, tracking: Part[], onGraphics?: (on: boolean) => void) {
  const now = () => ({ tracking: trackingOn(db), graphics: graphicsOn(db) });
  app.get('/api/modules', async () => now());
  app.put('/api/modules', async (req) => {
    const b = z.object({ tracking: z.boolean(), graphics: z.boolean() }).partial().parse(req.body);
    if (b.tracking !== undefined && b.tracking !== trackingOn(db)) {
      setSetting(db, TRACKING, b.tracking ? '1' : '0');
      for (const p of tracking) { if (b.tracking) p.start(); else p.pause(); }
    }
    if (b.graphics !== undefined && b.graphics !== graphicsOn(db)) {
      setSetting(db, GRAPHICS, b.graphics ? '1' : '0');
      onGraphics?.(b.graphics);
    }
    return now();
  });
}
