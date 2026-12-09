import type { ComparisonOutcome, HttpMethod } from '../types';

export function OutcomeBadge({ outcome }: { outcome: ComparisonOutcome }) {
  return <span className={`badge outcome-${outcome}`}>{outcome.replace('_', ' ')}</span>;
}

export function MethodBadge({ method }: { method: HttpMethod }) {
  return <span className={`method method-${method}`}>{method}</span>;
}

export function StatusCode({ status }: { status: number | null }) {
  if (status === null) return <span className="muted">—</span>;
  const tone = status < 300 ? 'ok' : status < 400 ? 'redirect' : status < 500 ? 'client' : 'server';
  return <span className={`status status-${tone}`}>{status}</span>;
}
