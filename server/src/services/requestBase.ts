// The dashboard's own address, as Companion has to call it: ?base= when the page gives one, else the address of the request.
import type { FastifyRequest } from 'fastify';

export function requestBase(req: FastifyRequest): string {
  const asked = (req.query as { base?: unknown } | undefined)?.base;
  for (const x of [typeof asked === 'string' ? asked.trim() : '', `${req.protocol}://${req.headers.host}`]) {
    // written into the file as it is: only a web address, without anything that could break the file
    if (/^https?:\/\/[^\s"'\\<>$\u0000-\u001f]+$/i.test(x) && URL.canParse(x)) return x.replace(/\/+$/, '');
  }
  return 'http://localhost:4310';
}
