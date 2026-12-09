import { describe, expect, it } from 'vitest';
import type { Execution, ResponseCapture } from '@uatp/core';
import { buildJsonReport, escapeHtml, renderHtmlReport } from '@uatp/report-engine';

const capture = (patch: Partial<ResponseCapture> = {}): ResponseCapture => ({
  url: 'https://api.example.com/k8s/v1/customer?apiKey=topsecret&id=1',
  method: 'GET',
  requestHeaderNames: ['authorization'],
  status: 200,
  headers: {},
  bodyType: 'json',
  body: { pan: 'ABCPV1234K' },
  sizeBytes: 20,
  durationMs: 100,
  redirects: [],
  error: null,
  ...patch,
});

const execution: Execution = {
  id: '11111111-2222-3333-4444-555555555555',
  status: 'COMPLETED',
  startedAt: '2026-12-10T10:00:00.000Z',
  finishedAt: '2026-12-10T10:00:01.000Z',
  environmentA: { name: 'K8s', baseUrl: 'https://api.example.com/k8s' },
  environmentB: { name: 'KJS <new>', baseUrl: 'https://api.example.com/kjs' },
  settings: { concurrency: 5, timeoutMs: 1000, ignoredPaths: ['**.timestamp'], compareHeaders: ['content-type'] },
  summary: { total: 2, completed: 2, match: 0, mismatch: 1, requestFailed: 0, timeout: 1, avgResponseTimeA: 100, avgResponseTimeB: 150 },
  results: [
    {
      requestId: 'r1',
      name: 'Customer <script>alert(1)</script>',
      method: 'GET',
      path: '/v1/customer',
      responseA: capture(),
      responseB: capture({ durationMs: 150 }),
      comparison: {
        outcome: 'MISMATCH',
        statusMatch: true,
        bodyDifferences: [{ path: 'data.pan', kind: 'VALUE_MISMATCH', typeA: 'string', typeB: 'string', valueA: 'ABCPV1234K', valueB: 'ABCPV9876K', message: 'Values differ' }],
        headerDifferences: [],
        differenceCount: 1,
        ignoredPaths: [],
        truncated: false,
      },
      startedAt: '2026-12-10T10:00:00.000Z',
      finishedAt: '2026-12-10T10:00:00.500Z',
    },
    {
      requestId: 'r2',
      name: 'Slow',
      method: 'GET',
      path: '/v1/slow',
      responseA: capture(),
      responseB: capture({ status: null, error: { kind: 'TIMEOUT', message: 'Request timed out' }, body: null }),
      comparison: { outcome: 'TIMEOUT', statusMatch: false, bodyDifferences: [], headerDifferences: [], differenceCount: 0, ignoredPaths: [], truncated: false },
      startedAt: '2026-12-10T10:00:00.000Z',
      finishedAt: '2026-12-10T10:00:01.000Z',
    },
  ],
};

describe('JSON report', () => {
  const report = buildJsonReport(execution, new Date('2026-12-10T11:00:00Z'));

  it('includes summary, environments, timestamps and response-time comparison', () => {
    expect(report.generatedAt).toBe('2026-12-10T11:00:00.000Z');
    expect(report.environments.a).toEqual({ name: 'K8s', baseUrl: 'https://api.example.com/k8s' });
    expect(report.summary).toMatchObject({ total: 2, mismatch: 1, timeout: 1, responseTime: { fasterInA: 1, fasterInB: 0 } });
    expect(report.results[0]).toMatchObject({ outcome: 'MISMATCH', differenceCount: 1, responseTimeDeltaMs: 50 });
    expect(report.results[1]?.responseTimeDeltaMs).toBeNull();
  });

  it('never contains secrets, unmasked identifiers or response bodies', () => {
    const text = JSON.stringify(report);
    expect(text).not.toContain('topsecret');
    expect(text).not.toContain('ABCPV1234K');
    expect(text).not.toContain('ABCPV9876K');
    expect(report.results[0]?.bodyDifferences[0]?.valueA).toBe('******234K');
    expect(text).not.toContain('"body"');
  });
});

describe('HTML report', () => {
  const html = renderHtmlReport(buildJsonReport(execution));

  it('is a self-contained document with summary and details', () => {
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('data.pan');
    expect(html).toContain('TIMEOUT');
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('KJS &lt;new&gt;');
  });

  it('does not leak secrets', () => {
    expect(html).not.toContain('topsecret');
    expect(html).not.toContain('ABCPV1234K');
  });

  it('escapes HTML', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  });
});
