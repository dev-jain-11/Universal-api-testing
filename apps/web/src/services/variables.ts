import type { ApiRequestSpec } from '../types';

const VARIABLE_RE = /\{\{\s*([^{}]+?)\s*\}\}/g;

function namesIn(text: string): string[] {
  return [...text.matchAll(VARIABLE_RE)].map((m) => m[1] ?? '').filter((n) => n && !n.startsWith('$'));
}

/** Variable names used by the requests that no scope defines yet (UI hint only; the server re-checks). */
export function missingVariables(requests: ApiRequestSpec[], ...scopes: Array<Record<string, string>>): string[] {
  const missing = new Set<string>();
  for (const r of requests) {
    const defined = (name: string) => r.variables?.[name] !== undefined || scopes.some((s) => s[name] !== undefined);
    const texts = [r.path, r.body.content, ...r.query.flatMap((q) => [q.key, q.value]), ...r.headers.flatMap((h) => [h.key, h.value])];
    for (const name of texts.flatMap(namesIn)) if (!defined(name)) missing.add(name);
  }
  return [...missing].sort();
}
