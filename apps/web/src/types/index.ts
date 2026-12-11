export type {
  ApiRequestSpec,
  ApiResult,
  ComparisonOutcome,
  DatabaseConnectionStatus,
  DatabaseConnectionTestResult,
  DatabaseSslMode,
  Difference,
  Execution,
  ExecutionListItem,
  ExecutionSummary,
  HttpMethod,
  KeyValue,
  ParsedCollection,
  PublicAppSettings,
  PublicDatabaseConnection,
  ResponseCapture,
  WriteApprovalIssue,
} from '@uatp/core/types';
/** Type-only import: keeps Zod out of the browser bundle. */
export type { DatabaseConnectionInput, SettingsInput } from '@uatp/core';
export { HTTP_METHODS, COMPARISON_OUTCOMES, DATABASE_SSL_MODES } from '@uatp/core/types';

import type { ApiRequestSpec, ParsedCollection } from '@uatp/core/types';

export interface ParsedRequestView extends ApiRequestSpec {
  isWrite: boolean;
  sensitive: boolean;
  /** The request as imported, kept once the user edits it so it can be reset. */
  original?: ApiRequestSpec;
}

export interface ParsedCollectionView extends Omit<ParsedCollection, 'requests'> {
  requests: ParsedRequestView[];
}

export type Page = 'environments' | 'data-sources' | 'manual' | 'collection' | 'results';
