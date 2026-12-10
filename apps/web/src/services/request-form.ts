import type { ApiRequestSpec, HttpMethod, KeyValue } from '../types';

export type ManualBodyMode = 'json' | 'text' | 'urlencoded';

export interface ManualRequestForm {
  method: HttpMethod;
  path: string;
  headers: KeyValue[];
  query: KeyValue[];
  bodyMode: ManualBodyMode;
  body: string;
}

export const emptyManualForm = (): ManualRequestForm => ({
  method: 'GET',
  path: '/v1/customer/details',
  headers: [{ key: 'Accept', value: 'application/json', enabled: true }],
  query: [],
  bodyMode: 'json',
  body: '',
});

export type BuildResult = { ok: true; spec: ApiRequestSpec } | { ok: false; error: string };

const cleanRows = (rows: KeyValue[]): KeyValue[] => rows.filter((r) => r.key.trim()).map((r) => ({ key: r.key.trim(), value: r.value, enabled: r.enabled !== false }));

/** Validates the manual form and converts it to a request spec. */
export function buildManualSpec(form: ManualRequestForm): BuildResult {
  const path = form.path.trim();
  if (!path) return { ok: false, error: 'Endpoint path is required' };
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path) || path.startsWith('//')) {
    return { ok: false, error: 'Enter a path relative to the base URL (e.g. /v1/customer/details), not a full URL' };
  }
  const bodyText = form.body.trim();
  if (bodyText && form.method !== 'GET' && form.bodyMode === 'json') {
    // Allow {{variables}} inside JSON by validating with placeholders substituted.
    try {
      JSON.parse(bodyText.replace(/"?\{\{[^{}]+\}\}"?/g, '"__var__"'));
    } catch {
      return { ok: false, error: 'Request body must be valid JSON' };
    }
  }
  return {
    ok: true,
    spec: {
      id: 'manual-1',
      name: `${form.method} ${path}`,
      method: form.method,
      path: path.startsWith('/') ? path : `/${path}`,
      headers: cleanRows(form.headers),
      query: cleanRows(form.query),
      body: bodyText && form.method !== 'GET' ? { mode: form.bodyMode, content: bodyText } : { mode: 'none', content: '' },
    },
  };
}
