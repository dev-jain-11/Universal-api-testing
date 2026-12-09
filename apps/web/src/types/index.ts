export type {
  ApiRequestSpec,
  ApiResult,
  ComparisonOutcome,
  Difference,
  Execution,
  ExecutionListItem,
  ExecutionSummary,
  HttpMethod,
  KeyValue,
  ParsedCollection,
  PublicAppSettings,
  ResponseCapture,
  WriteApprovalIssue,
} from '@uatp/core/types';
/** Type-only import: keeps Zod out of the browser bundle. */
export type { SettingsInput } from '@uatp/core';
export { HTTP_METHODS, COMPARISON_OUTCOMES } from '@uatp/core/types';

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

export type Page = 'environments' | 'manual' | 'collection' | 'results';
