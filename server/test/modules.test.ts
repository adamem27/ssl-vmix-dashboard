import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { trackingOn } from '../src/services/modules.js';
import { Racing } from '../src/services/racing/service.js';
import { setup } from './helpers.js';

const undo: (() => unknown)[] = [];
afterEach(async () => { for (const f of undo.splice(0).reverse()) await f(); });
const freePort = () => new Promise<number>((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as net.AddressInfo; s.close(() => ok(port)); }); });
const opens = (port: number) => new Promise<boolean>((ok) => { const s = net.connect(port, '127.0.0.1'); s.on('connect', () => { s.destroy(); ok(true); }); s.on('error', () => ok(false)); });
const soon = async (want: boolean, f: () => Promise<boolean>) => { for (let i = 0; i < 40 && (await f()) !== want; i++) await new Promise((r) => setTimeout(r, 50)); return f(); };

describe('modules', () => {
  it('tracking is on until switched off, frees the tracker port and takes it back', async () => {
    const { db, ctx, sync } = setup(), port = await freePort();
    const racing = new Racing(db, { trackPort: port, trackHost: '127.0.0.1', log: () => {} }); racing.start();
    const app = await buildApp({ db, assetsDir: ctx.assetsDir, sync, racing }); undo.push(() => racing.stop(), () => app.close());
    const put = (tracking: unknown) => app.inject({ method: 'PUT', url: '/api/modules', payload: { tracking } });
    expect((await app.inject('/api/meta')).json().modules).toEqual({ tracking: true, graphics: true });
    expect(await soon(true, () => opens(port))).toBe(true);

    expect((await put(false)).json()).toEqual({ tracking: false, graphics: true });
    expect(trackingOn(db)).toBe(false);
    expect(await soon(false, () => opens(port))).toBe(false);
    expect((await app.inject('/api/racing/overview')).json().receiver.port).toBeNull();
    expect((await app.inject('/api/teams')).statusCode).toBe(200); // the rest of the dashboard goes on

    await put(false); await put(true); await put(true);
    expect(await soon(true, () => opens(port))).toBe(true);
    expect((await app.inject('/api/racing/overview')).json().receiver.port).toBe(port);
    expect((await put('no')).statusCode).toBe(400);
  });
});
