import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Execution } from '@uatp/core';
import { parseCurl } from '@uatp/collection-parser';
import { buildApp } from '../../apps/api/src/app.ts';
import { loadConfig } from '../../apps/api/src/config/env.ts';
import { json, startMockServer, type MockServer } from '../helpers/mock-server.ts';

let envA: MockServer;
let envB: MockServer;
let app: FastifyInstance;
let dataDir: string;
const logs: string[] = [];

/** Same business API in two variants; B has a few deliberate differences. */
function lendingApi(variant: 'A' | 'B') {
  return (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, body: string) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const path = url.pathname.replace(/^\/(k8s|kjs)/, '');
    const meta = { timestamp: Date.now() + Math.random(), requestId: Math.random().toString(36) };
    if (path === '/v1/customer/details') {
      return json(res, 200, {
        data: { customer: { id: url.searchParams.get('customerId'), status: variant === 'A' ? 'ACTIVE' : 'INACTIVE', pan: 'ABCPV1234K' } },
        ...meta,
      });
    }
    if (path === '/v1/health') return json(res, 200, { status: 'UP', ...meta });
    if (path === '/v1/slow') return void setTimeout(() => json(res, 200, {}), variant === 'B' ? 1500 : 0);
    if (path === '/v1/customer/search') return json(res, 200, { received: JSON.parse(body || 'null') });
    if (path === '/v1/broken' && variant === 'B') return req.socket.destroy();
    if (path === '/v1/broken') return json(res, 200, {});
    json(res, 404, { error: 'not found' });
  };
}

const settingsBody = (overrides: Record<string, unknown> = {}) => ({
  environmentA: { name: 'K8s', baseUrl: `${envA.url}/k8s`, headers: [{ key: 'Authorization', value: 'Bearer token-A-secret', secret: true }], variables: {} },
  environmentB: { name: 'KJS', baseUrl: `${envB.url}/kjs`, headers: [{ key: 'Authorization', value: 'Bearer token-B-secret', secret: true }], variables: {} },
  comparison: { ignoredPaths: ['timestamp', 'requestId'], compareHeaders: ['content-type'] },
  execution: { concurrency: 3, timeoutMs: 600, maxRedirects: 0, writeAllowlist: [] },
  ...overrides,
});

const spec = (id: string, path: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  method: 'GET',
  path,
  query: [],
  headers: [{ key: 'Accept', value: 'application/json' }],
  body: { mode: 'none', content: '' },
  ...extra,
});

async function runExecution(payload: object): Promise<Execution> {
  const start = await app.inject({ method: 'POST', url: '/api/executions', payload });
  expect(start.statusCode).toBe(202);
  const { id } = start.json() as { id: string };
  for (let i = 0; i < 100; i++) {
    const res = await app.inject({ method: 'GET', url: `/api/executions/${id}` });
    const execution = res.json() as Execution;
    if (execution.status === 'COMPLETED') return execution;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('execution did not complete');
}

beforeAll(async () => {
  envA = await startMockServer(lendingApi('A'));
  envB = await startMockServer(lendingApi('B'));
  dataDir = await mkdtemp(join(tmpdir(), 'uatp-test-'));
  const config = loadConfig({ ALLOWED_HOSTS: '127.0.0.1', ALLOW_PRIVATE_NETWORK: 'true', DATA_DIR: dataDir, WEB_DIST_DIR: join(dataDir, 'no-web'), LOG_LEVEL: 'info' });
  app = await buildApp(config, { logStream: { write: (msg: string) => void logs.push(msg) } });
  const res = await app.inject({ method: 'PUT', url: '/api/settings', payload: settingsBody() });
  expect(res.statusCode).toBe(200);
});

afterAll(async () => {
  await app.close();
  await envA.close();
  await envB.close();
  await rm(dataDir, { recursive: true, force: true });
});

describe('settings', () => {
  it('never returns secret header values', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/settings' });
    expect(res.body).not.toContain('token-A-secret');
    expect(res.json().environmentA.headers[0]).toEqual({ key: 'Authorization', value: null, secret: true, hasValue: true });
  });

  it('keeps the stored secret when the client sends null', async () => {
    const body = settingsBody();
    body.environmentA.headers = [{ key: 'Authorization', value: null as unknown as string, secret: true }];
    await app.inject({ method: 'PUT', url: '/api/settings', payload: body });
    const execution = await runExecution({ requests: [spec('h', '/v1/health')] });
    expect(execution.results[0]?.comparison.outcome).toBe('MATCH');
    expect(envA.requests.at(-1)?.headers.authorization).toBe('Bearer token-A-secret');
  });

  it('persists settings with owner-only permissions', async () => {
    const info = await stat(join(dataDir, 'settings.json'));
    expect(info.mode & 0o777).toBe(0o600);
  });

  it('rejects base URLs outside ALLOWED_HOSTS and invalid ignore patterns', async () => {
    const bad = settingsBody();
    bad.environmentB.baseUrl = 'https://evil.example.com/x';
    const res = await app.inject({ method: 'PUT', url: '/api/settings', payload: bad });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/ALLOWED_HOSTS/);
    const badPattern = await app.inject({ method: 'PUT', url: '/api/settings', payload: settingsBody({ comparison: { ignoredPaths: ['a['], compareHeaders: [] } }) });
    expect(badPattern.statusCode).toBe(400);
  });

  it('validates input', async () => {
    const res = await app.inject({ method: 'PUT', url: '/api/settings', payload: { environmentA: {} } });
    expect(res.statusCode).toBe(400);
    expect(res.json().details.length).toBeGreaterThan(0);
  });
});

describe('collections', () => {
  it('parses a collection without executing anything', async () => {
    const before = envA.requests.length + envB.requests.length;
    const collection = JSON.parse(readFileSync(new URL('../fixtures/collection.v21.json', import.meta.url), 'utf8')) as unknown;
    const res = await app.inject({ method: 'POST', url: '/api/collections/parse', payload: collection as object });
    expect(res.statusCode).toBe(200);
    const loan = res.json().requests.find((r: { name: string }) => r.name === 'Create loan');
    expect(loan).toMatchObject({ isWrite: true, sensitive: true });
    expect(envA.requests.length + envB.requests.length).toBe(before);
  });

  it('returns 400 for invalid collections', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/collections/parse', payload: { hello: 'world' } });
    expect(res.statusCode).toBe(400);
  });
});

describe('executions', () => {
  it('sends identical requests to both base URLs and reports exact differences', async () => {
    envA.requests.length = 0;
    envB.requests.length = 0;
    const execution = await runExecution({
      requests: [spec('details', '/v1/customer/details', { query: [{ key: 'customerId', value: '{{cid}}' }] })],
      variables: { cid: 'C-77' },
    });
    const result = execution.results[0]!;
    expect(result.comparison.outcome).toBe('MISMATCH');
    expect(result.comparison.bodyDifferences).toHaveLength(1);
    expect(result.comparison.bodyDifferences[0]).toMatchObject({ path: 'data.customer.status', valueA: 'ACTIVE', valueB: 'INACTIVE' });

    expect(envA.requests[0]?.url).toBe('/k8s/v1/customer/details?customerId=C-77');
    expect(envB.requests[0]?.url).toBe('/kjs/v1/customer/details?customerId=C-77');
    expect(envA.requests[0]?.headers.accept).toBe(envB.requests[0]?.headers.accept);
    expect(envA.requests[0]?.headers.authorization).toBe('Bearer token-A-secret');
    expect(envB.requests[0]?.headers.authorization).toBe('Bearer token-B-secret');

    // Stored results are masked.
    expect(JSON.stringify(execution)).not.toContain('ABCPV1234K');
  });

  it('isolates failures, classifies timeouts and unresolved variables, and keeps order', async () => {
    const execution = await runExecution({
      requests: [spec('slow', '/v1/slow'), spec('broken', '/v1/broken'), spec('unresolved', '/v1/{{nope}}'), spec('health', '/v1/health'), spec('escape', '/../admin')],
    });
    expect(execution.results.map((r) => [r.requestId, r.comparison.outcome])).toEqual([
      ['slow', 'TIMEOUT'],
      ['broken', 'REQUEST_FAILED'],
      ['unresolved', 'REQUEST_FAILED'],
      ['health', 'MATCH'],
      ['escape', 'REQUEST_FAILED'],
    ]);
    expect(execution.results[2]?.responseA.error?.kind).toBe('UNRESOLVED_VARIABLES');
    expect(execution.results[4]?.responseA.error?.kind).toBe('INVALID_URL');
    expect(execution.summary).toMatchObject({ total: 5, completed: 5, match: 1, requestFailed: 3, timeout: 1 });
  });

  it('requires approval for write requests and sends approved ones exactly once', async () => {
    const write = spec('search', '/v1/customer/search', { method: 'POST', body: { mode: 'json', content: '{"mobile":"9876543210"}' } });
    const preflight = await app.inject({ method: 'POST', url: '/api/executions/preflight', payload: { requests: [write] } });
    expect(preflight.json().issues).toHaveLength(1);

    const before = envA.requests.length;
    const blocked = await app.inject({ method: 'POST', url: '/api/executions', payload: { requests: [write] } });
    expect(blocked.statusCode).toBe(422);
    expect(envA.requests.length).toBe(before);

    const execution = await runExecution({ requests: [write], approvedWriteRequestIds: ['search'] });
    expect(execution.results[0]?.comparison.outcome).toBe('MATCH');
    expect(envA.requests.filter((r) => r.method === 'POST')).toHaveLength(1);
    expect(envB.requests.filter((r) => r.method === 'POST')).toHaveLength(1);
    expect(envA.requests.at(-1)?.headers['content-type']).toBe('application/json');
  });

  it('runs the manual compare endpoint synchronously', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/requests/compare', payload: { request: spec('manual', '/v1/health') } });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('COMPLETED');
    const write = await app.inject({ method: 'POST', url: '/api/requests/compare', payload: { request: spec('m2', '/v1/loan/create', { method: 'POST' }) } });
    expect(write.statusCode).toBe(422);
  });

  it('serves masked JSON and HTML reports', async () => {
    const execution = await runExecution({ requests: [spec('details', '/v1/customer/details', { query: [{ key: 'customerId', value: 'C-1' }] })] });
    const jsonReport = await app.inject({ method: 'GET', url: `/api/executions/${execution.id}/report.json` });
    expect(jsonReport.statusCode).toBe(200);
    expect(jsonReport.headers['content-disposition']).toContain('attachment');
    expect(jsonReport.json().summary.mismatch).toBe(1);
    const html = await app.inject({ method: 'GET', url: `/api/executions/${execution.id}/report.html` });
    expect(html.headers['content-type']).toContain('text/html');
    for (const body of [jsonReport.body, html.body]) {
      expect(body).not.toContain('token-A-secret');
      expect(body).not.toContain('ABCPV1234K');
    }
    expect((await app.inject({ method: 'GET', url: '/api/executions/nope/report.json' })).statusCode).toBe(404);
  });

  it('runs a request imported from a cURL command against both environments', async () => {
    const parsed = parseCurl(
      `curl '${envA.url}/k8s/v1/customer/details?customerId=C-55' -H 'accept: application/json' -H 'authorization: Bearer from-curl' --compressed`,
      { baseUrls: [`${envA.url}/k8s`, `${envB.url}/kjs`] },
    );
    if (!parsed.ok) throw new Error(parsed.error);
    const execution = await runExecution({ requests: [{ id: 'curl-1', name: 'from curl', ...parsed.request }] });
    expect(execution.results[0]?.comparison.bodyDifferences.map((d) => d.path)).toEqual(['data.customer.status']);
    expect(envA.requests.at(-1)?.url).toBe('/k8s/v1/customer/details?customerId=C-55');
    expect(envB.requests.at(-1)?.url).toBe('/kjs/v1/customer/details?customerId=C-55');
    // Environment auth still overrides the token pasted in the cURL command.
    expect(envB.requests.at(-1)?.headers.authorization).toBe('Bearer token-B-secret');
  });

  it('lists executions', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/executions' });
    expect(res.json().length).toBeGreaterThan(0);
  });
});

describe('server hardening', () => {
  it('rejects untrusted Host headers (DNS rebinding)', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health', headers: { host: 'evil.example.com' } });
    expect(res.statusCode).toBe(403);
  });

  it('never logs secrets', () => {
    const all = logs.join('\n');
    expect(all.length).toBeGreaterThan(0);
    expect(all).not.toContain('token-A-secret');
    expect(all).not.toContain('token-B-secret');
    expect(all).not.toContain('ABCPV1234K');
  });
});
