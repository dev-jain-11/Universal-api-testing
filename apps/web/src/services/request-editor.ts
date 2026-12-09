import { isSensitivePath, isWriteMethod } from '@uatp/security/write-policy';
import type { ApiRequestSpec, HttpMethod, KeyValue, ParsedRequestView } from '../types';

export type EditableBodyMode = ApiRequestSpec['body']['mode'];

export interface RequestEditForm {
  name: string;
  method: HttpMethod;
  path: string;
  query: KeyValue[];
  headers: KeyValue[];
  bodyMode: EditableBodyMode;
  body: string;
  variables: KeyValue[];
}

/** Strips view-only fields so only the request spec is sent to the server. */
export function toSpec(view: ParsedRequestView): ApiRequestSpec {
  const { isWrite: _w, sensitive: _s, original: _o, ...spec } = view;
  return spec;
}

export function toEditForm(r: ApiRequestSpec): RequestEditForm {
  return {
    name: r.name,
    method: r.method,
    path: r.path,
    query: r.query.map((q) => ({ ...q, enabled: q.enabled !== false })),
    headers: r.headers.map((h) => ({ ...h, enabled: h.enabled !== false })),
    bodyMode: r.body.mode,
    body: r.body.content,
    variables: Object.entries(r.variables ?? {}).map(([key, value]) => ({ key, value, enabled: true })),
  };
}

const rows = (list: KeyValue[]): KeyValue[] =>
  list.filter((r) => r.key.trim()).map((r) => ({ key: r.key.trim(), value: r.value, enabled: r.enabled !== false }));

export type ApplyResult = { ok: true; request: ParsedRequestView } | { ok: false; error: string };

/** Validates the edit form and returns the updated request, remembering the imported original. */
export function applyEdit(current: ParsedRequestView, form: RequestEditForm): ApplyResult {
  const name = form.name.trim();
  const path = form.path.trim();
  if (!name) return { ok: false, error: 'Name is required' };
  if (!path) return { ok: false, error: 'Endpoint path is required' };
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path) || path.startsWith('//')) {
    return { ok: false, error: 'Enter a path relative to the base URL (e.g. /v1/customer/details), not a full URL' };
  }
  const content = form.bodyMode === 'none' ? '' : form.body;
  if (form.bodyMode === 'json' && content.trim()) {
    try {
      // {{variables}} are allowed inside JSON; validate with placeholders substituted.
      JSON.parse(content.replace(/"?\{\{[^{}]+\}\}"?/g, '"__var__"'));
    } catch {
      return { ok: false, error: 'Body is not valid JSON' };
    }
  }
  const spec: ApiRequestSpec = {
    ...toSpec(current),
    name,
    method: form.method,
    path: path.startsWith('/') ? path : `/${path}`,
    query: rows(form.query),
    headers: rows(form.headers),
    body: content.trim() ? { mode: form.bodyMode, content } : { mode: 'none', content: '' },
    variables: Object.fromEntries(rows(form.variables).map((v) => [v.key, v.value])),
  };
  const original = current.original ?? toSpec(current);
  return {
    ok: true,
    request: {
      ...spec,
      isWrite: isWriteMethod(spec.method),
      sensitive: isSensitivePath(spec.path),
      ...(isSameRequest(spec, original) ? {} : { original }),
    },
  };
}

/** Restores the imported version of an edited request. */
export function resetRequest(r: ParsedRequestView): ParsedRequestView {
  if (!r.original) return r;
  return { ...r.original, isWrite: isWriteMethod(r.original.method), sensitive: isSensitivePath(r.original.path) };
}

export function isSameRequest(a: ApiRequestSpec, b: ApiRequestSpec): boolean {
  const norm = (s: ApiRequestSpec) =>
    JSON.stringify([s.name, s.method, s.path, rows(s.query), rows(s.headers), s.body, Object.entries(s.variables ?? {}).sort()]);
  return norm(a) === norm(b);
}

export function replaceRequest(list: ParsedRequestView[], updated: ParsedRequestView): ParsedRequestView[] {
  return list.map((r) => (r.id === updated.id ? updated : r));
}
