import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HttpExecutor, type PreparedRequest } from '@uatp/request-engine';
import { json, startMockServer, type MockServer } from '../helpers/mock-server.ts';

let server: MockServer;
let executor: HttpExecutor;
const opts = { timeoutMs: 500, maxRedirects: 0 };

const prepared = (path: string, patch: Partial<PreparedRequest> = {}): PreparedRequest => ({
  method: 'GET',
  url: new URL(`${server.url}/base${path}`),
  baseUrl: `${server.url}/base`,
  headers: { accept: 'application/json' },
  body: null,
  ...patch,
});

beforeAll(async () => {
  server = await startMockServer(async (req, res, body) => {
    const path = req.url ?? '';
    if (path.startsWith('/base/ok')) return json(res, 200, { hello: 'world' }, { 'x-id': '1' });
    if (path === '/base/echo') return json(res, 201, { method: req.method, body: JSON.parse(body) });
    if (path === '/base/slow') return void setTimeout(() => json(res, 200, {}), 2000);
    if (path === '/base/huge') return json(res, 200, { data: 'x'.repeat(5000) });
    if (path === '/base/gzip') {
      res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' });
      return res.end(gzipSync(JSON.stringify({ zipped: true })));
    }
    if (path === '/base/text') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      return res.end('plain text');
    }
    if (path === '/base/redirect-in') return res.writeHead(302, { location: '/base/ok?redirected=1' }).end();
    if (path === '/base/redirect-out') return res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data' }).end();
    if (path === '/base/redirect-up') return res.writeHead(302, { location: '/admin' }).end();
    if (path === '/base/drop') return req.socket.destroy();
    json(res, 404, { error: 'nf' });
  });
  executor = new HttpExecutor({ policy: { allowedHosts: ['127.0.0.1'], allowPrivateNetwork: true }, maxResponseBytes: 2048 });
});
afterAll(async () => {
  await executor.close();
  await server.close();
});

describe('HttpExecutor', () => {
  it('captures status, headers, parsed JSON body, size and duration', async () => {
    const r = await executor.execute(prepared('/ok'), opts);
    expect(r).toMatchObject({ status: 200, bodyType: 'json', body: { hello: 'world' }, error: null });
    expect(r.headers['x-id']).toBe('1');
    expect(r.sizeBytes).toBeGreaterThan(0);
    expect(r.durationMs).toBeGreaterThanOrEqual(0);
    expect(r.requestHeaderNames).toEqual(['accept']);
  });

  it('sends bodies for write methods and strips forbidden headers', async () => {
    const r = await executor.execute(prepared('/echo', { method: 'POST', body: '{"a":1}', headers: { 'content-type': 'application/json', host: 'evil.com' } }), opts);
    expect(r.body).toEqual({ method: 'POST', body: { a: 1 } });
    expect(server.requests.at(-1)?.headers.host).toBe(`127.0.0.1:${server.port}`);
  });

  it('classifies timeouts', async () => {
    const r = await executor.execute(prepared('/slow'), { timeoutMs: 200, maxRedirects: 0 });
    expect(r.error?.kind).toBe('TIMEOUT');
    expect(r.status).toBeNull();
    expect(r.durationMs).toBeLessThan(1500);
  });

  it('classifies connection failures as NETWORK errors without throwing', async () => {
    const r = await executor.execute({ ...prepared('/ok'), url: new URL('http://127.0.0.1:1/base/ok'), baseUrl: 'http://127.0.0.1:1/base' }, opts);
    expect(r.error?.kind).toBe('NETWORK');
    const dropped = await executor.execute(prepared('/drop'), opts);
    expect(dropped.error?.kind).toBe('NETWORK');
  });

  it('enforces the maximum response size', async () => {
    const r = await executor.execute(prepared('/huge'), opts);
    expect(r.error?.kind).toBe('RESPONSE_TOO_LARGE');
  });

  it('decompresses gzip and keeps non-JSON bodies as text', async () => {
    expect((await executor.execute(prepared('/gzip'), opts)).body).toEqual({ zipped: true });
    expect(await executor.execute(prepared('/text'), opts)).toMatchObject({ bodyType: 'text', body: 'plain text' });
  });

  it('does not follow redirects by default', async () => {
    const r = await executor.execute(prepared('/redirect-in'), opts);
    expect(r.status).toBe(302);
    expect(r.headers.location).toBe('/base/ok?redirected=1');
  });

  it('follows redirects only within the base URL when enabled', async () => {
    const ok = await executor.execute(prepared('/redirect-in'), { timeoutMs: 500, maxRedirects: 2 });
    expect(ok.status).toBe(200);
    expect(ok.redirects).toHaveLength(1);
    expect((await executor.execute(prepared('/redirect-out'), { timeoutMs: 500, maxRedirects: 2 })).error?.kind).toBe('BLOCKED');
    expect((await executor.execute(prepared('/redirect-up'), { timeoutMs: 500, maxRedirects: 2 })).error?.kind).toBe('BLOCKED');
  });

  it('blocks private destinations when private networks are not allowed', async () => {
    const strict = new HttpExecutor({ policy: { allowedHosts: ['127.0.0.1', 'localhost'], allowPrivateNetwork: false }, maxResponseBytes: 2048 });
    expect((await strict.execute(prepared('/ok'), opts)).error?.kind).toBe('BLOCKED');
    const viaDns = await strict.execute({ ...prepared('/ok'), url: new URL(`http://localhost:${server.port}/base/ok`) }, opts);
    expect(viaDns.error?.kind).toBe('BLOCKED');
    expect(server.requests.filter((r) => r.url === '/base/ok' && r.headers.host?.startsWith('localhost'))).toHaveLength(0);
    await strict.close();
  });
});
