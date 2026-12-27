// The parts of the program that can be switched off. Tracking off: no tracker is received, no race runs by itself, no
// tracking title is written to vMix; what was recorded stays and can be played back. The plain graphics never need it.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getSetting, setSetting, type DB } from '../db/db.js';

const TRACKING = 'modules.tracking';
export const trackingOn = (db: DB) => getSetting(db, TRACKING) !== '0'; // on until somebody switches it off

interface Part { start(): void; pause(): void }
export function registerModules(app: FastifyInstance, db: DB, tracking: Part[]) {
  const now = () => ({ tracking: trackingOn(db) });
  app.get('/api/modules', async () => now());
  app.put('/api/modules', async (req) => {
    const { tracking: on } = z.object({ tracking: z.boolean() }).parse(req.body);
    if (on !== trackingOn(db)) {
      setSetting(db, TRACKING, on ? '1' : '0');
      for (const p of tracking) { if (on) p.start(); else p.pause(); }
    }
    return now();
  });
}
