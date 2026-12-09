import type { KeyValue } from '@uatp/core';

export class InvalidUrlError extends Error {
  override name = 'InvalidUrlError';
}

/**
 * Joins an environment base URL with a relative endpoint path and query parameters.
 * The result is guaranteed to stay on the base URL's origin and under its path prefix.
 */
export function buildTargetUrl(baseUrl: string, path: string, query: readonly KeyValue[] = []): URL {
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    throw new InvalidUrlError(`Invalid base URL: ${baseUrl}`);
  }
  if (base.search || base.hash) throw new InvalidUrlError('Base URL must not contain a query string or fragment');

  const trimmed = path.trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith('//') || trimmed.includes('\\')) {
    throw new InvalidUrlError('Endpoint must be a relative path; absolute URLs are not allowed');
  }
  const [rawPath = '', ...rawQueryParts] = trimmed.split('#')[0]!.split('?');
  const decodedSegments = rawPath.split('/').map((segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      throw new InvalidUrlError(`Malformed percent-encoding in path segment "${segment}"`);
    }
  });
  if (decodedSegments.some((s) => s === '..' || s === '.' || s.includes('/') || s.includes('\\'))) {
    throw new InvalidUrlError('Path traversal segments are not allowed in the endpoint');
  }
  if (/[\u0000-\u001f\u007f\s]/.test(rawPath)) throw new InvalidUrlError('Endpoint path contains whitespace or control characters');

  const basePath = base.pathname.replace(/\/+$/, '');
  const relative = rawPath.replace(/^\/+/, '');
  const url = new URL(base.origin);
  url.pathname = relative ? `${basePath}/${relative}` : basePath || '/';

  const inlineQuery = new URLSearchParams(rawQueryParts.join('?'));
  for (const [key, value] of inlineQuery) url.searchParams.append(key, value);
  for (const kv of query) {
    if (kv.enabled === false || !kv.key) continue;
    url.searchParams.append(kv.key, kv.value);
  }

  if (url.origin !== base.origin || !url.pathname.startsWith(basePath)) {
    throw new InvalidUrlError('Resolved URL escapes the configured base URL');
  }
  return url;
}

/** True when `candidate` is on the same origin and under the base URL's path prefix. */
export function isWithinBase(candidate: URL, baseUrl: string): boolean {
  const base = new URL(baseUrl);
  const basePath = base.pathname.replace(/\/+$/, '');
  return candidate.origin === base.origin && (candidate.pathname === basePath || candidate.pathname.startsWith(`${basePath}/`) || basePath === '');
}
