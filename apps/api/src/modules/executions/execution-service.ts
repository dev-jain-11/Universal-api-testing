import { randomUUID } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import type { ApiRequestSpec, ApiResult, EnvironmentConfig, Execution, ExecutionRequestInput, ResponseCapture, WriteApprovalIssue } from '@uatp/core';
import { dynamicVariables, mergeVariables, resolveTemplate } from '@uatp/collection-parser';
import { compareResponses } from '@uatp/comparison-engine';
import { mapWithConcurrency, type HttpExecutor } from '@uatp/request-engine';
import { evaluateWriteRequest, isWriteMethod, maskDeep, maskDifference, maskHeaders, maskString, maskUrl } from '@uatp/security';
import type { SettingsStore } from '../environments/settings-store.ts';
import type { ExecutionStore } from './execution-store.ts';
import { prepareRequest } from './prepare-request.ts';
import { summarize } from './summary.ts';

export class WriteApprovalRequiredError extends Error {
  override name = 'WriteApprovalRequiredError';
  readonly issues: WriteApprovalIssue[];
  constructor(issues: WriteApprovalIssue[]) {
    super(`${issues.length} write request(s) need explicit approval`);
    this.issues = issues;
  }
}

function failedCapture(spec: ApiRequestSpec, url: string, error: ResponseCapture['error']): ResponseCapture {
  return { url, method: spec.method, requestHeaderNames: [], status: null, headers: {}, bodyType: 'empty', body: null, sizeBytes: 0, durationMs: 0, redirects: [], error };
}

/** Masks everything that will be stored, shown in the UI or written to reports. */
function maskCapture(c: ResponseCapture): ResponseCapture {
  return {
    ...c,
    url: maskUrl(c.url),
    headers: maskHeaders(c.headers),
    body: maskDeep(c.body),
    redirects: c.redirects.map(maskUrl),
    error: c.error ? { kind: c.error.kind, message: maskString(c.error.message) } : null,
  };
}

export class ExecutionService {
  readonly #settings: SettingsStore;
  readonly #store: ExecutionStore;
  readonly #executor: HttpExecutor;
  readonly #log: FastifyBaseLogger;
  readonly #pending = new Map<string, Promise<void>>();

  constructor(deps: { settings: SettingsStore; store: ExecutionStore; executor: HttpExecutor; log: FastifyBaseLogger }) {
    this.#settings = deps.settings;
    this.#store = deps.store;
    this.#executor = deps.executor;
    this.#log = deps.log;
  }

  /** Lists write requests that would be blocked. Path variables are resolved with environment A. */
  preflight(input: ExecutionRequestInput): WriteApprovalIssue[] {
    const settings = this.#settings.get();
    const approved = new Set(input.approvedWriteRequestIds);
    const issues: WriteApprovalIssue[] = [];
    for (const spec of input.requests) {
      if (!isWriteMethod(spec.method)) continue;
      const vars = mergeVariables(spec.variables, input.variables, settings.environmentA.variables);
      const path = resolveTemplate(spec.path, vars);
      const decision = evaluateWriteRequest({ requestId: spec.id, method: spec.method, path, approvedRequestIds: approved, allowlist: settings.execution.writeAllowlist });
      if (!decision.allowed) issues.push({ requestId: spec.id, name: spec.name, method: spec.method, path, reason: decision.reason, sensitive: decision.sensitive });
    }
    return issues;
  }

  /** Validates approvals, records the execution and runs it in the background. */
  start(input: ExecutionRequestInput): Execution {
    const ids = new Set<string>();
    for (const r of input.requests) {
      if (ids.has(r.id)) throw new Error(`Duplicate request id "${r.id}"`);
      ids.add(r.id);
    }
    const issues = this.preflight(input);
    if (issues.length > 0) throw new WriteApprovalRequiredError(issues);

    const settings = this.#settings.get();
    const ignoredPaths = input.overrides.ignoredPaths ?? settings.comparison.ignoredPaths;
    const execution: Execution = {
      id: randomUUID(),
      status: 'RUNNING',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      environmentA: { name: settings.environmentA.name, baseUrl: settings.environmentA.baseUrl },
      environmentB: { name: settings.environmentB.name, baseUrl: settings.environmentB.baseUrl },
      settings: {
        concurrency: input.overrides.concurrency ?? settings.execution.concurrency,
        timeoutMs: input.overrides.timeoutMs ?? settings.execution.timeoutMs,
        ignoredPaths,
        compareHeaders: settings.comparison.compareHeaders,
      },
      summary: summarize([], input.requests.length),
      results: [],
    };
    this.#store.save(execution);
    const done = this.#run(execution, input, settings.environmentA, settings.environmentB, settings.execution.maxRedirects, settings.execution.writeAllowlist).catch((err: unknown) => {
      this.#log.error({ err: maskString((err as Error).message), executionId: execution.id }, 'execution crashed');
      execution.status = 'COMPLETED';
      execution.finishedAt = new Date().toISOString();
    });
    this.#pending.set(execution.id, done);
    void done.finally(() => this.#pending.delete(execution.id));
    return execution;
  }

  /** Resolves when the execution has finished (used by synchronous manual requests and tests). */
  async waitFor(id: string): Promise<Execution | undefined> {
    await this.#pending.get(id);
    return this.#store.get(id);
  }

  async #run(execution: Execution, input: ExecutionRequestInput, envA: EnvironmentConfig, envB: EnvironmentConfig, maxRedirects: number, allowlist: string[]): Promise<void> {
    const approved = new Set(input.approvedWriteRequestIds);
    const options = { timeoutMs: execution.settings.timeoutMs, maxRedirects };

    const outcomes = await mapWithConcurrency(input.requests, execution.settings.concurrency, async (spec) => {
      const startedAt = new Date().toISOString();
      const shared = dynamicVariables();
      const varsA = mergeVariables(shared, spec.variables, input.variables, envA.variables);
      const varsB = mergeVariables(shared, spec.variables, input.variables, envB.variables);
      const prepA = prepareRequest(spec, envA, varsA);
      const prepB = prepareRequest(spec, envB, varsB);

      // Re-check write policy against the fully resolved paths of both environments.
      const blocked = [prepA.resolvedPath, prepB.resolvedPath]
        .map((path) => evaluateWriteRequest({ requestId: spec.id, method: spec.method, path, approvedRequestIds: approved, allowlist }))
        .find((d) => !d.allowed);

      const run = async (prep: typeof prepA, env: EnvironmentConfig): Promise<ResponseCapture> => {
        if (blocked) return failedCapture(spec, env.baseUrl, { kind: 'BLOCKED', message: blocked.reason });
        if (!prep.ok) return failedCapture(spec, env.baseUrl, prep.error);
        return this.#executor.execute(prep.request, options);
      };
      const [rawA, rawB] = await Promise.all([run(prepA, envA), run(prepB, envB)]);
      const comparison = compareResponses(rawA, rawB, { ignoredPaths: execution.settings.ignoredPaths, compareHeaders: execution.settings.compareHeaders });

      const result: ApiResult = {
        requestId: spec.id,
        name: spec.name,
        method: spec.method,
        path: spec.path,
        ...(spec.folder ? { folder: spec.folder } : {}),
        responseA: maskCapture(rawA),
        responseB: maskCapture(rawB),
        comparison: {
          ...comparison,
          bodyDifferences: comparison.bodyDifferences.map(maskDifference),
          headerDifferences: comparison.headerDifferences.map((h) => ({
            header: h.header,
            valueA: h.valueA === null ? null : maskHeaders({ [h.header]: h.valueA })[h.header] ?? null,
            valueB: h.valueB === null ? null : maskHeaders({ [h.header]: h.valueB })[h.header] ?? null,
          })),
        },
        startedAt,
        finishedAt: new Date().toISOString(),
      };
      execution.results.push(result);
      execution.summary = summarize(execution.results, input.requests.length);
      this.#log.info(
        { executionId: execution.id, method: spec.method, path: maskString(spec.path), outcome: comparison.outcome, msA: rawA.durationMs, msB: rawB.durationMs },
        'api pair compared',
      );
      return result;
    });

    // A worker can only reject on a programming error; record it instead of losing the API.
    outcomes.forEach((o, i) => {
      if (o.status === 'rejected') {
        const spec = input.requests[i]!;
        const error = { kind: 'NETWORK' as const, message: maskString(String((o.reason as Error)?.message ?? o.reason)) };
        const capture = failedCapture(spec, '', error);
        execution.results.push({
          requestId: spec.id, name: spec.name, method: spec.method, path: spec.path, responseA: capture, responseB: capture,
          comparison: { outcome: 'REQUEST_FAILED', statusMatch: true, bodyDifferences: [], headerDifferences: [], differenceCount: 0, ignoredPaths: [], truncated: false },
          startedAt: execution.startedAt, finishedAt: new Date().toISOString(),
        });
      }
    });
    // Keep results in the order the user selected them.
    const order = new Map(input.requests.map((r, i) => [r.id, i]));
    execution.results.sort((a, b) => (order.get(a.requestId) ?? 0) - (order.get(b.requestId) ?? 0));
    execution.summary = summarize(execution.results, input.requests.length);
    execution.status = 'COMPLETED';
    execution.finishedAt = new Date().toISOString();
  }
}
