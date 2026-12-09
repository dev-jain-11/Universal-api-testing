import type { ApiRequestSpec, WriteApprovalIssue } from '../types';

/** Drops write requests the user did not approve; returns what will actually run. */
export function applyApprovals<T extends ApiRequestSpec>(requests: T[], issues: WriteApprovalIssue[], approvedIds: string[]): T[] {
  const approved = new Set(approvedIds);
  const blocked = new Set(issues.map((i) => i.requestId).filter((id) => !approved.has(id)));
  return requests.filter((r) => !blocked.has(r.id));
}
