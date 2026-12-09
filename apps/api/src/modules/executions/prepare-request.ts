import type { ApiRequestSpec, EnvironmentConfig, RequestError } from '@uatp/core';
import { findUnresolved, resolveTemplate, type Variables } from '@uatp/collection-parser';
import { buildTargetUrl, InvalidUrlError, type PreparedRequest } from '@uatp/request-engine';

export type PrepareResult = { ok: true; request: PreparedRequest; resolvedPath: string } | { ok: false; error: RequestError; resolvedPath: string };

/**
 * Turns an environment-agnostic spec into a concrete request for one environment.
 * Only the base URL, environment headers and environment variables differ between A and B.
 */
export function prepareRequest(spec: ApiRequestSpec, env: EnvironmentConfig, vars: Variables): PrepareResult {
  const resolve = (s: string) => resolveTemplate(s, vars);
  const path = resolve(spec.path);
  const query = spec.query.filter((q) => q.enabled !== false && q.key).map((q) => ({ key: resolve(q.key), value: resolve(q.value) }));

  const headers: Record<string, string> = {};
  const setHeader = (key: string, value: string) => {
    for (const existing of Object.keys(headers)) if (existing.toLowerCase() === key.toLowerCase()) delete headers[existing];
    headers[key] = value;
  };
  for (const h of spec.headers) if (h.enabled !== false && h.key) setHeader(resolve(h.key), resolve(h.value));
  // Environment headers (e.g. auth tokens) override request headers of the same name.
  for (const h of env.headers) if (h.key) setHeader(h.key, resolve(h.value));

  let body: string | null = null;
  if (spec.body.mode !== 'none' && spec.method !== 'GET') {
    body = spec.body.mode === 'urlencoded' ? resolveTemplate(spec.body.content, vars, encodeURIComponent) : resolve(spec.body.content);
    const hasContentType = Object.keys(headers).some((k) => k.toLowerCase() === 'content-type');
    if (!hasContentType && spec.body.mode === 'json') headers['Content-Type'] = 'application/json';
    if (!hasContentType && spec.body.mode === 'urlencoded') headers['Content-Type'] = 'application/x-www-form-urlencoded';
  }

  const unresolved = new Set([
    ...findUnresolved(path),
    ...query.flatMap((q) => [...findUnresolved(q.key), ...findUnresolved(q.value)]),
    ...Object.entries(headers).flatMap(([k, v]) => [...findUnresolved(k), ...findUnresolved(v)]),
    ...(body ? findUnresolved(body) : []),
  ]);
  if (unresolved.size > 0) {
    return { ok: false, resolvedPath: path, error: { kind: 'UNRESOLVED_VARIABLES', message: `Unresolved variables: ${[...unresolved].join(', ')}` } };
  }

  try {
    const url = buildTargetUrl(env.baseUrl, path, query);
    return { ok: true, resolvedPath: path, request: { method: spec.method, url, baseUrl: env.baseUrl, headers, body } };
  } catch (err) {
    if (err instanceof InvalidUrlError) return { ok: false, resolvedPath: path, error: { kind: 'INVALID_URL', message: err.message } };
    throw err;
  }
}
