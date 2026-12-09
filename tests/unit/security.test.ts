import { describe, expect, it } from 'vitest';
import { assertUrlAllowed, blockedAddressReason, createGuardedLookup, evaluateWriteRequest, isHostAllowed, matchesWriteAllowlist, UrlBlockedError } from '@uatp/security';

const policy = { allowedHosts: ['api.example.com', '*.rapimoney.com', '127.0.0.1'], allowPrivateNetwork: false };

describe('SSRF protection', () => {
  it('matches the host allowlist, including wildcards', () => {
    expect(isHostAllowed('api.example.com', policy.allowedHosts)).toBe(true);
    expect(isHostAllowed('API.EXAMPLE.COM.', policy.allowedHosts)).toBe(true);
    expect(isHostAllowed('api-dev.rapimoney.com', policy.allowedHosts)).toBe(true);
    expect(isHostAllowed('rapimoney.com', policy.allowedHosts)).toBe(false);
    expect(isHostAllowed('evilrapimoney.com', policy.allowedHosts)).toBe(false);
    expect(isHostAllowed('anything.com', [])).toBe(false);
  });

  it.each([
    ['ftp://api.example.com/x', /Protocol/],
    ['https://user:pw@api.example.com/x', /Credentials/],
    ['https://evil.com/x', /ALLOWED_HOSTS/],
    ['http://metadata.google.internal/x', /metadata/],
    ['http://127.0.0.1/x', /private/],
  ])('blocks %s', (url, reason) => {
    expect(() => assertUrlAllowed(url, policy)).toThrow(reason);
  });

  it('always blocks cloud metadata and link-local addresses, even when private networks are allowed', () => {
    expect(blockedAddressReason('169.254.169.254', true)).toMatch(/metadata/);
    expect(blockedAddressReason('::ffff:169.254.169.254', true)).toMatch(/metadata/);
    expect(blockedAddressReason('fd00:ec2::254', true)).not.toBeNull();
    expect(blockedAddressReason('0.0.0.0', true)).not.toBeNull();
  });

  it('blocks private ranges unless allowed', () => {
    for (const ip of ['10.1.2.3', '172.20.0.1', '192.168.1.1', '127.0.0.1', '::1', 'fd12::1', '::ffff:10.0.0.1']) {
      expect(blockedAddressReason(ip, false), ip).not.toBeNull();
      expect(blockedAddressReason(ip, true), ip).toBeNull();
    }
    expect(blockedAddressReason('8.8.8.8', false)).toBeNull();
  });

  it('guarded DNS lookup rejects hostnames resolving to blocked addresses', async () => {
    const lookup = createGuardedLookup(false);
    const err = await new Promise<Error | null>((resolve) => lookup('localhost', {}, (e) => resolve(e)));
    expect(err).toBeInstanceOf(UrlBlockedError);
    const ok = await new Promise<{ err: Error | null; addr: unknown }>((resolve) => createGuardedLookup(true)('localhost', {}, (e, addr) => resolve({ err: e, addr })));
    expect(ok.err).toBeNull();
    expect(typeof ok.addr).toBe('string');
  });
});

describe('write request policy', () => {
  const base = { approvedRequestIds: new Set<string>(), allowlist: ['POST /v1/customer/search', 'PUT /v1/profile/*'] };

  it('allows GET by default', () => {
    expect(evaluateWriteRequest({ ...base, requestId: '1', method: 'GET', path: '/v1/loans' }).allowed).toBe(true);
  });

  it('blocks writes without approval or allowlist', () => {
    expect(evaluateWriteRequest({ ...base, requestId: '1', method: 'DELETE', path: '/v1/x' }).allowed).toBe(false);
  });

  it('allows allowlisted non-sensitive writes', () => {
    expect(evaluateWriteRequest({ ...base, requestId: '1', method: 'POST', path: '/v1/customer/search?q=1' }).allowed).toBe(true);
    expect(matchesWriteAllowlist('PUT', '/v1/profile/42', base.allowlist)).toBe(true);
    expect(matchesWriteAllowlist('PUT', '/v1/profile/42/extra', base.allowlist)).toBe(false);
  });

  it('never lets the allowlist cover sensitive financial paths', () => {
    const d = evaluateWriteRequest({ ...base, allowlist: ['* /**'], requestId: '1', method: 'POST', path: '/v1/loan/disburse' });
    expect(d).toMatchObject({ allowed: false, sensitive: true });
  });

  it('allows explicitly approved writes, including sensitive ones', () => {
    const d = evaluateWriteRequest({ ...base, approvedRequestIds: new Set(['7']), requestId: '7', method: 'POST', path: '/v1/mandate/create' });
    expect(d).toMatchObject({ allowed: true, sensitive: true });
  });
});
