export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

export interface KeyValue {
  key: string;
  value: string;
  enabled?: boolean;
}

export type BodyMode = 'none' | 'json' | 'text' | 'urlencoded';

export interface RequestBody {
  mode: BodyMode;
  /** Raw body content. For `urlencoded` this is an already-encoded string. */
  content: string;
}

/**
 * An environment-agnostic request. `path` is relative to the environment base URL
 * and may contain `{{variables}}`. Base URLs are never part of a request spec.
 */
export interface ApiRequestSpec {
  id: string;
  name: string;
  method: HttpMethod;
  path: string;
  query: KeyValue[];
  headers: KeyValue[];
  body: RequestBody;
  /** Folder breadcrumb for imported requests. */
  folder?: string[];
  /** Request-scoped variables (e.g. from a Postman collection). */
  variables?: Record<string, string>;
}

export interface EnvironmentHeader {
  key: string;
  /** Secret values are never returned by the API once stored. */
  value: string;
  secret: boolean;
}

export interface EnvironmentConfig {
  name: string;
  baseUrl: string;
  headers: EnvironmentHeader[];
  /** Variables substituted into `{{name}}` placeholders for this environment only. */
  variables: Record<string, string>;
}

export interface ComparisonSettings {
  /** JSON path patterns to ignore. Supports `*`, `[*]` and `**`. */
  ignoredPaths: string[];
  /** Response header names (case-insensitive) whose values are compared. */
  compareHeaders: string[];
}

export interface ExecutionSettings {
  concurrency: number;
  timeoutMs: number;
  /** Redirects are followed only for GET and only within the same environment origin. 0 disables. */
  maxRedirects: number;
  /** `METHOD /path` patterns (supports `*`) for write requests that may run without per-run approval. */
  writeAllowlist: string[];
}

export interface AppSettings {
  environmentA: EnvironmentConfig;
  environmentB: EnvironmentConfig;
  comparison: ComparisonSettings;
  execution: ExecutionSettings;
}

/** Shape returned to clients: secret header values are withheld. */
export interface PublicEnvironmentHeader {
  key: string;
  value: string | null;
  secret: boolean;
  hasValue: boolean;
}

export interface PublicEnvironmentConfig extends Omit<EnvironmentConfig, 'headers'> {
  headers: PublicEnvironmentHeader[];
}

export interface PublicAppSettings {
  environmentA: PublicEnvironmentConfig;
  environmentB: PublicEnvironmentConfig;
  comparison: ComparisonSettings;
  execution: ExecutionSettings;
}

export type RequestErrorKind =
  | 'TIMEOUT'
  | 'NETWORK'
  | 'BLOCKED'
  | 'INVALID_URL'
  | 'RESPONSE_TOO_LARGE'
  | 'UNRESOLVED_VARIABLES';

export interface RequestError {
  kind: RequestErrorKind;
  message: string;
}

export type BodyType = 'json' | 'text' | 'empty';

/** Captured outcome of one HTTP call. Bodies are masked before leaving the engine boundary. */
export interface ResponseCapture {
  url: string;
  method: HttpMethod;
  /** Request header names that were sent (values intentionally omitted). */
  requestHeaderNames: string[];
  status: number | null;
  headers: Record<string, string>;
  bodyType: BodyType;
  body: unknown;
  sizeBytes: number;
  durationMs: number;
  redirects: string[];
  error: RequestError | null;
}

export type DifferenceKind =
  | 'VALUE_MISMATCH'
  | 'TYPE_MISMATCH'
  | 'MISSING_FIELD'
  | 'ADDITIONAL_FIELD'
  | 'NULL_VS_MISSING'
  | 'ARRAY_LENGTH_MISMATCH';

export type JsonType = 'null' | 'array' | 'object' | 'string' | 'number' | 'boolean' | 'missing';

export interface Difference {
  /** Exact JSON path, e.g. `data.customer.status` or `items[2].id`. Empty string = root. */
  path: string;
  kind: DifferenceKind;
  typeA: JsonType;
  typeB: JsonType;
  valueA?: unknown;
  valueB?: unknown;
  message: string;
}

export interface HeaderDifference {
  header: string;
  valueA: string | null;
  valueB: string | null;
}

export type ComparisonOutcome = 'MATCH' | 'MISMATCH' | 'REQUEST_FAILED' | 'TIMEOUT';
export const COMPARISON_OUTCOMES: readonly ComparisonOutcome[] = ['MATCH', 'MISMATCH', 'REQUEST_FAILED', 'TIMEOUT'];

export interface ComparisonResult {
  outcome: ComparisonOutcome;
  statusMatch: boolean;
  bodyDifferences: Difference[];
  headerDifferences: HeaderDifference[];
  differenceCount: number;
  ignoredPaths: string[];
  /** True when the difference list was capped. */
  truncated: boolean;
}

export interface ApiResult {
  requestId: string;
  name: string;
  method: HttpMethod;
  path: string;
  folder?: string[];
  responseA: ResponseCapture;
  responseB: ResponseCapture;
  comparison: ComparisonResult;
  startedAt: string;
  finishedAt: string;
}

export interface ExecutionSummary {
  total: number;
  completed: number;
  match: number;
  mismatch: number;
  requestFailed: number;
  timeout: number;
  avgResponseTimeA: number | null;
  avgResponseTimeB: number | null;
}

export type ExecutionStatus = 'RUNNING' | 'COMPLETED';

export interface EnvironmentRef {
  name: string;
  baseUrl: string;
}

export interface Execution {
  id: string;
  status: ExecutionStatus;
  startedAt: string;
  finishedAt: string | null;
  environmentA: EnvironmentRef;
  environmentB: EnvironmentRef;
  settings: { concurrency: number; timeoutMs: number; ignoredPaths: string[]; compareHeaders: string[] };
  summary: ExecutionSummary;
  results: ApiResult[];
}

export interface ExecutionListItem {
  id: string;
  status: ExecutionStatus;
  startedAt: string;
  finishedAt: string | null;
  summary: ExecutionSummary;
}

export interface WriteApprovalIssue {
  requestId: string;
  name: string;
  method: HttpMethod;
  path: string;
  reason: string;
  sensitive: boolean;
}

export interface ParsedCollection {
  name: string;
  requests: ApiRequestSpec[];
  variables: Record<string, string>;
  warnings: string[];
}

// ---- Data sources (database connections) ----

export const DATABASE_TYPES = ['postgresql'] as const;
export type DatabaseType = (typeof DATABASE_TYPES)[number];

/**
 * - `disable`: plaintext (only for local/dev databases).
 * - `require`: TLS, server certificate NOT verified.
 * - `verify-full`: TLS, certificate chain and hostname verified (recommended).
 */
export const DATABASE_SSL_MODES = ['disable', 'require', 'verify-full'] as const;
export type DatabaseSslMode = (typeof DATABASE_SSL_MODES)[number];

export type DatabaseConnectionStatus = 'CONNECTED' | 'FAILED' | 'UNTESTED';

export interface DatabaseConnectionTestResult {
  success: boolean;
  /** Short server version, e.g. "PostgreSQL 16.4", when successful. */
  serverVersion: string | null;
  durationMs: number;
  /** Safe, user-facing message. Never contains credentials or raw driver errors. */
  message: string;
  /** Stable failure category for the UI, e.g. AUTH_FAILED, TIMEOUT, SSH_AUTH_FAILED. */
  errorCode: string | null;
  testedAt: string;
  /** SSH host key presented by the jumpbox (`SHA256:...`), when a jumpbox was used. */
  sshHostKeyFingerprint: string | null;
}

/** Jumpbox details as returned by the API: never includes the SSH password. */
export interface PublicSshTunnel {
  host: string;
  port: number;
  username: string;
  /** Host key pinned when the connection was saved; later connections must present the same key. */
  hostKeyFingerprint: string | null;
}

/** A saved connection as returned by the API: never includes the password or its ciphertext. */
export interface PublicDatabaseConnection {
  id: string;
  name: string;
  type: DatabaseType;
  host: string;
  port: number;
  database: string;
  username: string;
  sslMode: DatabaseSslMode;
  /** Set when the database is reached through an SSH jumpbox. */
  sshTunnel: PublicSshTunnel | null;
  status: DatabaseConnectionStatus;
  lastTest: DatabaseConnectionTestResult | null;
  createdAt: string;
  updatedAt: string;
}
