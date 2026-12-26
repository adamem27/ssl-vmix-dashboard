// The addresses this dashboard answers at in the local network: what to type on the 3D computer and in Companion.
import os from 'node:os';
import type { AddressInfo } from 'node:net';

export function networkView(at: AddressInfo | string | null, nets = os.networkInterfaces()) {
  const port = at && typeof at === 'object' ? at.port : null, host = at && typeof at === 'object' ? at.address : '';
  const open = host === '0.0.0.0' || host === '::';
  const own = Object.values(nets).flatMap((n) => n ?? []).filter((n) => n.family === 'IPv4' && !n.internal && !n.address.startsWith('169.254.')).map((n) => n.address);
  // the usual home and studio networks first; virtual adapters mostly live in 172.16–31
  const rank = (a: string) => (a.startsWith('192.168.') ? 0 : a.startsWith('10.') ? 1 : 2);
  const ips = open ? own.sort((a, b) => rank(a) - rank(b)) : own.filter((a) => a === host);
  return { open: open || ips.length > 0, port, addresses: port ? ips.map((a) => `http://${a}:${port}`) : [] };
}
