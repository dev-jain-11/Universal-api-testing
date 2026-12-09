import { useState } from 'react';
import type { WriteApprovalIssue } from '../types';
import { MethodBadge } from './Badges';

interface Props {
  issues: WriteApprovalIssue[];
  envNames: [string, string];
  onConfirm: (approvedIds: string[]) => void;
  onCancel: () => void;
}

/** Explicit, per-request approval for write requests. Nothing is pre-checked. */
export function ApprovalDialog({ issues, envNames, onConfirm, onCancel }: Props) {
  const [approved, setApproved] = useState<Set<string>>(new Set());
  const [acknowledged, setAcknowledged] = useState(false);
  const toggle = (id: string) =>
    setApproved((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const hasSensitive = issues.some((i) => approved.has(i.requestId) && i.sensitive);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="modal">
        <h3>Approve write requests</h3>
        <p>
          These requests modify data. Each approved request is sent <b>once to {envNames[0]}</b> and <b>once to {envNames[1]}</b>, and is never retried.
          Unapproved requests are skipped in this run.
        </p>
        <ul className="approval-list">
          {issues.map((issue) => (
            <li key={issue.requestId} className={issue.sensitive ? 'sensitive' : ''}>
              <label>
                <input type="checkbox" checked={approved.has(issue.requestId)} onChange={() => toggle(issue.requestId)} />
                <MethodBadge method={issue.method} /> <b>{issue.name}</b> <code>{issue.path}</code>
              </label>
              {issue.sensitive && <div className="warn small">⚠ Financial / consent endpoint (loan, KYC, payment, mandate, disbursement…). Approval is required on every run.</div>}
            </li>
          ))}
        </ul>
        {hasSensitive && (
          <label className="warn">
            <input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} /> I understand these calls may create real
            records in both environments.
          </label>
        )}
        <div className="actions">
          <button type="button" onClick={onCancel}>Cancel</button>
          <button
            type="button"
            className="primary"
            disabled={hasSensitive && !acknowledged}
            onClick={() => onConfirm([...approved])}
          >
            Run ({approved.size} approved, {issues.length - approved.size} skipped)
          </button>
        </div>
      </div>
    </div>
  );
}
