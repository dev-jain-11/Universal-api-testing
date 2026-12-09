import type { ApiResult, ComparisonOutcome, ParsedRequestView } from '../types';

export type OutcomeFilter = 'ALL' | ComparisonOutcome;

export function filterResults(results: ApiResult[], filter: OutcomeFilter, search: string): ApiResult[] {
  const q = search.trim().toLowerCase();
  return results.filter(
    (r) =>
      (filter === 'ALL' || r.comparison.outcome === filter) &&
      (!q || r.name.toLowerCase().includes(q) || r.path.toLowerCase().includes(q)),
  );
}

export const formatMs = (ms: number | null | undefined): string => (ms === null || ms === undefined ? '—' : `${ms} ms`);

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Paths to highlight on each side of the JSON view. */
export function highlightPaths(result: ApiResult): { a: Set<string>; b: Set<string> } {
  const a = new Set<string>();
  const b = new Set<string>();
  for (const d of result.comparison.bodyDifferences) {
    if (d.kind !== 'ADDITIONAL_FIELD' && d.typeA !== 'missing') a.add(d.path);
    if (d.kind !== 'MISSING_FIELD' && d.typeB !== 'missing') b.add(d.path);
  }
  return { a, b };
}

export interface FolderGroup {
  folder: string;
  requests: ParsedRequestView[];
}

export function groupByFolder(requests: ParsedRequestView[], search: string): FolderGroup[] {
  const q = search.trim().toLowerCase();
  const groups = new Map<string, ParsedRequestView[]>();
  for (const r of requests) {
    if (q && !`${r.name} ${r.path} ${r.method}`.toLowerCase().includes(q)) continue;
    const key = (r.folder ?? []).join(' / ') || '(root)';
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups.entries()].map(([folder, list]) => ({ folder, requests: list }));
}

export function displayValue(value: unknown): string {
  if (value === undefined) return '—';
  const text = JSON.stringify(value);
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}
