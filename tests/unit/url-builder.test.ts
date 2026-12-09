import { describe, expect, it } from 'vitest';
import { buildTargetUrl, InvalidUrlError, isWithinBase } from '@uatp/request-engine';

describe('buildTargetUrl', () => {
  it('joins base path prefix and endpoint', () => {
    expect(buildTargetUrl('https://api.example.com/k8s', '/v1/customer/details').toString()).toBe('https://api.example.com/k8s/v1/customer/details');
    expect(buildTargetUrl('https://api.example.com/k8s/', 'v1/x').toString()).toBe('https://api.example.com/k8s/v1/x');
    expect(buildTargetUrl('https://api.example.com', '/').toString()).toBe('https://api.example.com/');
  });

  it('appends inline and configured query parameters, skipping disabled ones', () => {
    const url = buildTargetUrl('https://api.example.com/k8s', '/v1/x?a=1', [
      { key: 'b', value: 'two words' },
      { key: 'c', value: '3', enabled: false },
    ]);
    expect(url.search).toBe('?a=1&b=two+words');
  });

  it.each([
    'https://evil.com/v1',
    '//evil.com/v1',
    '/v1/../../admin',
    '/v1/%2e%2e/admin',
    '/v1/a%2fb',
    '/v1\\x',
    '/v1/ space',
  ])('rejects unsafe endpoint %s', (path) => {
    expect(() => buildTargetUrl('https://api.example.com/k8s', path)).toThrow(InvalidUrlError);
  });

  it('rejects base URLs with query strings', () => {
    expect(() => buildTargetUrl('https://api.example.com/k8s?token=1', '/x')).toThrow(InvalidUrlError);
  });

  it('checks redirect targets stay within the base', () => {
    expect(isWithinBase(new URL('https://api.example.com/k8s/v2'), 'https://api.example.com/k8s')).toBe(true);
    expect(isWithinBase(new URL('https://api.example.com/k8sX'), 'https://api.example.com/k8s')).toBe(false);
    expect(isWithinBase(new URL('https://other.example.com/k8s/v2'), 'https://api.example.com/k8s')).toBe(false);
  });
});
