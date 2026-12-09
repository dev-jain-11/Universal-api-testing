import type { ComparisonResult, HeaderDifference, ResponseCapture } from '@uatp/core';
import { compareJson } from './json-diff.ts';

export interface ResponseComparisonOptions {
  ignoredPaths: readonly string[];
  compareHeaders: readonly string[];
  maxDifferences?: number;
}

function normalizeHeader(name: string, value: string | undefined): string | null {
  if (value === undefined) return null;
  const v = value.trim();
  return name === 'content-type' ? v.toLowerCase().replace(/\s*;\s*/g, ';') : v;
}

/**
 * Compares two captured responses. Response time is deliberately not part of the outcome.
 * TIMEOUT takes precedence over REQUEST_FAILED when either side timed out.
 */
export function compareResponses(a: ResponseCapture, b: ResponseCapture, options: ResponseComparisonOptions): ComparisonResult {
  const base = { ignoredPaths: [...options.ignoredPaths], truncated: false };
  if (a.error || b.error) {
    const outcome = a.error?.kind === 'TIMEOUT' || b.error?.kind === 'TIMEOUT' ? 'TIMEOUT' : 'REQUEST_FAILED';
    return { ...base, outcome, statusMatch: a.status === b.status, bodyDifferences: [], headerDifferences: [], differenceCount: 0 };
  }

  const statusMatch = a.status === b.status;
  const headerDifferences: HeaderDifference[] = [];
  for (const raw of options.compareHeaders) {
    const name = raw.toLowerCase();
    const valueA = normalizeHeader(name, a.headers[name]);
    const valueB = normalizeHeader(name, b.headers[name]);
    if (valueA !== valueB) headerDifferences.push({ header: name, valueA: a.headers[name] ?? null, valueB: b.headers[name] ?? null });
  }

  const { differences, truncated } = compareJson(a.body, b.body, {
    ignoredPaths: options.ignoredPaths,
    maxDifferences: options.maxDifferences ?? 1000,
  });
  const differenceCount = differences.length + headerDifferences.length + (statusMatch ? 0 : 1);
  return {
    ...base,
    truncated,
    outcome: differenceCount === 0 ? 'MATCH' : 'MISMATCH',
    statusMatch,
    bodyDifferences: differences,
    headerDifferences,
    differenceCount,
  };
}
