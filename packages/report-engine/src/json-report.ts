import type { ApiResult, ComparisonOutcome, Difference, EnvironmentRef, Execution, ExecutionSummary, HeaderDifference, RequestError } from '@uatp/core';
import { maskDeep, maskDifference, maskString, maskUrl } from '@uatp/security';

export interface ReportSide {
  url: string;
  status: number | null;
  durationMs: number;
  sizeBytes: number;
  bodyType: string;
  requestHeaderNames: string[];
  error: RequestError | null;
}

export interface ReportEntry {
  requestId: string;
  name: string;
  folder: string[];
  method: string;
  path: string;
  outcome: ComparisonOutcome;
  statusMatch: boolean;
  differenceCount: number;
  truncated: boolean;
  responseTimeDeltaMs: number | null;
  environmentA: ReportSide;
  environmentB: ReportSide;
  bodyDifferences: Difference[];
  headerDifferences: HeaderDifference[];
}

export interface ComparisonReport {
  reportVersion: 1;
  tool: 'UATP';
  generatedAt: string;
  execution: { id: string; startedAt: string; finishedAt: string | null; status: string };
  environments: { a: EnvironmentRef; b: EnvironmentRef };
  settings: { concurrency: number; timeoutMs: number; ignoredPaths: string[]; compareHeaders: string[] };
  summary: ExecutionSummary & { responseTime: { totalA: number; totalB: number; fasterInA: number; fasterInB: number } };
  results: ReportEntry[];
}

function side(r: ApiResult['responseA']): ReportSide {
  return {
    url: maskUrl(r.url),
    status: r.status,
    durationMs: r.durationMs,
    sizeBytes: r.sizeBytes,
    bodyType: r.bodyType,
    requestHeaderNames: r.requestHeaderNames,
    error: r.error ? { kind: r.error.kind, message: maskString(r.error.message) } : null,
  };
}

const stripBaseUrl = (ref: EnvironmentRef): EnvironmentRef => ({ name: ref.name, baseUrl: maskUrl(ref.baseUrl) });

/** Builds a report containing metadata and differences only; full response bodies are never included. */
export function buildJsonReport(execution: Execution, generatedAt = new Date()): ComparisonReport {
  let fasterInA = 0;
  let fasterInB = 0;
  let totalA = 0;
  let totalB = 0;
  const results: ReportEntry[] = execution.results.map((r) => {
    const bothOk = !r.responseA.error && !r.responseB.error;
    totalA += r.responseA.durationMs;
    totalB += r.responseB.durationMs;
    if (bothOk) {
      if (r.responseA.durationMs < r.responseB.durationMs) fasterInA++;
      else if (r.responseB.durationMs < r.responseA.durationMs) fasterInB++;
    }
    return {
      requestId: r.requestId,
      name: maskString(r.name),
      folder: r.folder ?? [],
      method: r.method,
      path: maskString(r.path),
      outcome: r.comparison.outcome,
      statusMatch: r.comparison.statusMatch,
      differenceCount: r.comparison.differenceCount,
      truncated: r.comparison.truncated,
      responseTimeDeltaMs: bothOk ? r.responseB.durationMs - r.responseA.durationMs : null,
      environmentA: side(r.responseA),
      environmentB: side(r.responseB),
      bodyDifferences: r.comparison.bodyDifferences.map(maskDifference),
      headerDifferences: r.comparison.headerDifferences.map((h) => ({
        header: h.header,
        valueA: h.valueA === null ? null : String(maskDeep(h.valueA, h.header)),
        valueB: h.valueB === null ? null : String(maskDeep(h.valueB, h.header)),
      })),
    };
  });

  return {
    reportVersion: 1,
    tool: 'UATP',
    generatedAt: generatedAt.toISOString(),
    execution: { id: execution.id, startedAt: execution.startedAt, finishedAt: execution.finishedAt, status: execution.status },
    environments: { a: stripBaseUrl(execution.environmentA), b: stripBaseUrl(execution.environmentB) },
    settings: execution.settings,
    summary: { ...execution.summary, responseTime: { totalA, totalB, fasterInA, fasterInB } },
    results,
  };
}
