import type { ApiResult, ExecutionSummary } from '@uatp/core';

const average = (values: number[]): number | null =>
  values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null;

export function summarize(results: readonly ApiResult[], total: number): ExecutionSummary {
  const count = (o: string) => results.filter((r) => r.comparison.outcome === o).length;
  const completedPairs = results.filter((r) => !r.responseA.error && !r.responseB.error);
  return {
    total,
    completed: results.length,
    match: count('MATCH'),
    mismatch: count('MISMATCH'),
    requestFailed: count('REQUEST_FAILED'),
    timeout: count('TIMEOUT'),
    avgResponseTimeA: average(completedPairs.map((r) => r.responseA.durationMs)),
    avgResponseTimeB: average(completedPairs.map((r) => r.responseB.durationMs)),
  };
}
