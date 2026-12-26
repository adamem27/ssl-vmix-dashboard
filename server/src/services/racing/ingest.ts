// Queclink @Track receiver: TCP and UDP on one port. Optionally a "tee": every message is also passed on to the
// tracker's previous server (e.g. Georacing) and that server's answers go back to the tracker.
import net from 'node:net';
import dgram from 'node:dgram';
import { parseMessage, splitFrames, type TrackMessage } from './parser.js';

export interface IngestOptions {
  port: number;
  host?: string;
  log?: (m: string) => void;
  upstream?: { host: string; port: number };
  sendSack: boolean;
  /** why the port cannot be opened, or '' once it is open */
  onError?: (message: string) => void;
  /** what it returns is sent to the tracker (a command waiting for it) */
  onMessage: (msg: TrackMessage | null, raw: string, transport: 'tcp' | 'udp', remote: string) => Promise<string | null | void>;
}

export function startIngest(opts: IngestOptions) {
  const sendOwnSack = opts.sendSack && !opts.upstream;
  const log = opts.log ?? ((m: string) => console.log(m));

  /** open connections by IMEI: a command can go out without waiting for the next message */
  const sockets = new Map<string, net.Socket>();
  const tcp = net.createServer((socket) => {
    const imeis = new Set<string>();
    const remote = `${socket.remoteAddress}:${socket.remotePort}`;
    log(`[tcp] connected ${remote}`);
    socket.setKeepAlive(true, 60_000);
    socket.setTimeout(30 * 60_000, () => socket.destroy());

    let upstream: net.Socket | null = null;
    if (opts.upstream) {
      upstream = net.connect(opts.upstream.port, opts.upstream.host);
      upstream.on('data', (d) => socket.write(d)); // answers and commands of the previous server go back to the tracker
      upstream.on('error', (e) => console.warn(`[upstream] ${e.message}`));
      upstream.on('close', () => (upstream = null));
    }

    let buffer = '';
    let chain: Promise<void> = Promise.resolve(); // frames of one connection are stored strictly in arrival order
    socket.on('data', (chunk) => {
      upstream?.write(chunk);
      buffer += chunk.toString('latin1');
      const { frames, rest } = splitFrames(buffer);
      buffer = rest.length > 4096 ? '' : rest;
      chain = chain.then(async () => {
        for (const raw of frames) {
          try {
            const msg = parseMessage(raw);
            if (sendOwnSack && msg?.reply) socket.write(msg.reply);
            if (msg?.imei) { sockets.set(msg.imei, socket); imeis.add(msg.imei); }
            const command = await opts.onMessage(msg, raw, 'tcp', remote);
            if (command) socket.write(command);
          } catch (e) { log(`[tcp] store: ${(e as Error).message}`); }
        }
      });
    });
    socket.on('error', (e) => console.warn(`[tcp] ${remote} ${e.message}`));
    socket.on('close', () => {
      log(`[tcp] disconnected ${remote}`);
      for (const k of imeis) if (sockets.get(k) === socket) sockets.delete(k);
      upstream?.end();
    });
  });
  let retry: NodeJS.Timeout | null = null, stopped = false;
  const inUse = (e: Error) => ((e as NodeJS.ErrnoException).code === 'EADDRINUSE' ? `Port ${opts.port} is used by another program` : e.message);
  // the port may be taken by another program (an older tracking app): say so and try again until it is free
  const listenTcp = () => { if (!stopped) tcp.listen(opts.port, opts.host); };
  tcp.on('listening', () => { opts.onError?.(''); log(`[tcp] trackers: listening on :${opts.port}`); });
  tcp.on('error', (e) => {
    log(`[tcp] ${e.message}`);
    if (tcp.listening) return;
    opts.onError?.(inUse(e));
    retry = setTimeout(listenTcp, 15_000);
    retry.unref();
  });
  listenTcp();

  let udp = dgram.createSocket('udp4');
  // UDP: one upstream socket per sender, so the answers reach the right tracker.
  const udpUpstreams = new Map<string, dgram.Socket>();
  const onUdp = async (data: Buffer, rinfo: dgram.RemoteInfo) => {
    const remote = `${rinfo.address}:${rinfo.port}`;
    if (opts.upstream) {
      let up = udpUpstreams.get(remote);
      if (!up) {
        up = dgram.createSocket('udp4');
        up.on('message', (resp) => udp.send(resp, rinfo.port, rinfo.address));
        up.on('error', (e) => console.warn(`[upstream] ${e.message}`));
        udpUpstreams.set(remote, up);
      }
      (up as any).lastUse = Date.now();
      up.send(data, opts.upstream.port, opts.upstream.host);
    }
    for (const raw of splitFrames(data.toString('latin1') + (data.includes(0x24) ? '' : '$')).frames) {
      try {
        const msg = parseMessage(raw);
        if (sendOwnSack && msg?.reply) udp.send(msg.reply, rinfo.port, rinfo.address);
        const command = await opts.onMessage(msg, raw, 'udp', remote);
        if (command) udp.send(command, rinfo.port, rinfo.address);
      } catch (e) { log(`[udp] store: ${(e as Error).message}`); }
    }
  };
  let udpRetry: NodeJS.Timeout | null = null;
  const openUdp = () => {
    if (stopped) return;
    udp.on('message', onUdp);
    udp.on('error', (e) => {
      log(`[udp] ${e.message}`);
      try { udp.close(); } catch { /* not open */ }
      udp = dgram.createSocket('udp4');
      udpRetry = setTimeout(openUdp, 15_000);
      udpRetry.unref();
    });
    udp.bind(opts.port, opts.host, () => log(`[udp] trackers: listening on :${opts.port}`));
  };
  // idle upstream sockets of departed senders are closed so the map cannot grow forever
  const timer = setInterval(() => { for (const [k, up] of udpUpstreams) { const t = (up as any).lastUse ?? 0; if (Date.now() - t > 30 * 60_000) { up.close(); udpUpstreams.delete(k); } } }, 5 * 60_000).unref();
  openUdp();
  const timer2 = timer;

  /** The tracker's open connection, if it has one. */
  const connection = (imei: string) => { const s = sockets.get(imei); return s?.writable ? s : null; };

  return { tcp, connection, get udp() { return udp; }, stop() { stopped = true; if (retry) clearTimeout(retry); if (udpRetry) clearTimeout(udpRetry); clearInterval(timer2); if (tcp.listening) tcp.close(); try { udp.close(); } catch { /* never opened */ } } };
}
