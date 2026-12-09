/**
 * Two local mock APIs with deliberate differences, for trying UATP without real services.
 *   A (old): http://127.0.0.1:4001/k8s      B (new): http://127.0.0.1:4002/kjs
 * Requires ALLOWED_HOSTS=127.0.0.1,localhost and ALLOW_PRIVATE_NETWORK=true.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

type Variant = 'A' | 'B';

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

function handler(variant: Variant, prefix: string) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://mock');
    if (!url.pathname.startsWith(prefix)) return send(res, 404, { error: 'not found' });
    const path = url.pathname.slice(prefix.length) || '/';
    const meta = { timestamp: new Date().toISOString(), requestId: crypto.randomUUID() };

    if (req.method === 'GET' && path === '/v1/health') return send(res, 200, { status: 'UP', ...meta });

    if (req.method === 'GET' && path === '/v1/customer/details') {
      const id = url.searchParams.get('customerId') ?? 'C-1001';
      const customer: Record<string, unknown> = {
        id,
        name: 'Asha Verma',
        pan: 'ABCPV1234K',
        mobile: '9876543210',
        status: variant === 'A' ? 'ACTIVE' : 'INACTIVE',
        creditLimit: variant === 'A' ? 50000 : '50000',
        addresses: variant === 'A' ? [{ city: 'Pune' }, { city: 'Mumbai' }] : [{ city: 'Pune' }],
      };
      if (variant === 'A') customer['segment'] = 'GOLD';
      else customer['riskBand'] = null;
      return send(res, 200, { success: true, data: { customer }, ...meta });
    }

    if (req.method === 'GET' && path === '/v1/slow') {
      await new Promise((r) => setTimeout(r, variant === 'B' ? 3000 : 50));
      return send(res, 200, { ok: true });
    }

    if (req.method === 'GET' && path === '/v1/legacy') {
      return variant === 'A' ? send(res, 200, { ok: true }) : send(res, 404, { error: 'endpoint removed' });
    }

    if (req.method === 'POST' && path === '/v1/customer/search') {
      const body = await readBody(req);
      return send(res, 200, { received: body ? JSON.parse(body) : null, results: [] });
    }

    send(res, 404, { error: 'not found', path });
  };
}

const servers = [
  { variant: 'A' as const, port: 4001, prefix: '/k8s' },
  { variant: 'B' as const, port: 4002, prefix: '/kjs' },
];
for (const s of servers) {
  createServer((req, res) => void handler(s.variant, s.prefix)(req, res)).listen(s.port, '127.0.0.1', () => {
    console.log(`mock ${s.variant} listening on http://127.0.0.1:${s.port}${s.prefix}`);
  });
}
