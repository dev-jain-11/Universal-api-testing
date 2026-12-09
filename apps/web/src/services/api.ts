import type {
  ApiRequestSpec,
  Execution,
  ExecutionListItem,
  ParsedCollectionView,
  PublicAppSettings,
  SettingsInput,
  WriteApprovalIssue,
} from '../types';

export class ApiError extends Error {
  readonly status: number;
  readonly details: unknown;
  readonly issues: WriteApprovalIssue[];
  constructor(status: number, message: string, details: unknown, issues: WriteApprovalIssue[]) {
    super(message);
    this.status = status;
    this.details = details;
    this.issues = issues;
  }
  /** Human-readable message including validation details. */
  describe(): string {
    if (Array.isArray(this.details) && this.details.length) {
      return `${this.message}: ${this.details.map((d: { path?: string; message?: string }) => `${d.path ?? ''} ${d.message ?? ''}`.trim()).join('; ')}`;
    }
    return this.message;
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = init.body ? { 'content-type': 'application/json' } : undefined;
  const res = await fetch(path, { ...init, headers });
  const text = await res.text();
  const data: unknown = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const err = (data ?? {}) as { error?: string; details?: unknown; issues?: WriteApprovalIssue[] };
    throw new ApiError(res.status, err.error ?? `Request failed (${res.status})`, err.details, err.issues ?? []);
  }
  return data as T;
}

export interface RunInput {
  requests: ApiRequestSpec[];
  variables: Record<string, string>;
  approvedWriteRequestIds: string[];
}

export const api = {
  getSettings: () => call<PublicAppSettings>('/api/settings'),
  saveSettings: (input: SettingsInput) => call<PublicAppSettings>('/api/settings', { method: 'PUT', body: JSON.stringify(input) }),
  parseCollection: (collection: unknown) =>
    call<ParsedCollectionView>('/api/collections/parse', { method: 'POST', body: JSON.stringify(collection) }),
  preflight: (input: RunInput) =>
    call<{ issues: WriteApprovalIssue[] }>('/api/executions/preflight', { method: 'POST', body: JSON.stringify(input) }),
  startExecution: (input: RunInput) =>
    call<{ id: string }>('/api/executions', { method: 'POST', body: JSON.stringify(input) }),
  compareManual: (request: ApiRequestSpec, variables: Record<string, string>, approveWrite: boolean) =>
    call<Execution>('/api/requests/compare', { method: 'POST', body: JSON.stringify({ request, variables, approveWrite }) }),
  listExecutions: () => call<ExecutionListItem[]>('/api/executions'),
  getExecution: (id: string) => call<Execution>(`/api/executions/${encodeURIComponent(id)}`),
  reportUrl: (id: string, format: 'json' | 'html') => `/api/executions/${encodeURIComponent(id)}/report.${format}`,
};
