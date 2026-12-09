import { describe, expect, it } from 'vitest';
import type { ResponseCapture } from '@uatp/core';
import { compareResponses } from '@uatp/comparison-engine';

const capture = (patch: Partial<ResponseCapture> = {}): ResponseCapture => ({
  url: 'https://a.example.com/x',
  method: 'GET',
  requestHeaderNames: [],
  status: 200,
  headers: { 'content-type': 'application/json' },
  bodyType: 'json',
  body: { ok: true },
  sizeBytes: 11,
  durationMs: 10,
  redirects: [],
  error: null,
  ...patch,
});
const opts = { ignoredPaths: [], compareHeaders: ['content-type'] };

describe('compareResponses', () => {
  it('MATCH ignores response-time differences', () => {
    const r = compareResponses(capture({ durationMs: 5 }), capture({ durationMs: 5000 }), opts);
    expect(r.outcome).toBe('MATCH');
    expect(r.differenceCount).toBe(0);
  });

  it('MISMATCH on status code alone', () => {
    const r = compareResponses(capture(), capture({ status: 500 }), opts);
    expect(r).toMatchObject({ outcome: 'MISMATCH', statusMatch: false, differenceCount: 1 });
  });

  it('compares selected headers case-insensitively with content-type normalisation', () => {
    expect(compareResponses(capture({ headers: { 'content-type': 'application/json; charset=UTF-8' } }), capture({ headers: { 'content-type': 'application/json;charset=utf-8' } }), opts).outcome).toBe('MATCH');
    const r = compareResponses(capture(), capture({ headers: { 'content-type': 'text/html' } }), opts);
    expect(r.headerDifferences).toEqual([{ header: 'content-type', valueA: 'application/json', valueB: 'text/html' }]);
  });

  it('TIMEOUT takes precedence over REQUEST_FAILED', () => {
    const r = compareResponses(capture({ error: { kind: 'NETWORK', message: 'x' } }), capture({ error: { kind: 'TIMEOUT', message: 't' } }), opts);
    expect(r.outcome).toBe('TIMEOUT');
  });

  it('REQUEST_FAILED when one side fails', () => {
    expect(compareResponses(capture(), capture({ status: null, error: { kind: 'NETWORK', message: 'ECONNREFUSED' } }), opts).outcome).toBe('REQUEST_FAILED');
  });

  it('JSON vs text body is a type mismatch', () => {
    const r = compareResponses(capture(), capture({ bodyType: 'text', body: '<html>' }), opts);
    expect(r.bodyDifferences[0]).toMatchObject({ kind: 'TYPE_MISMATCH', path: '' });
  });
});
