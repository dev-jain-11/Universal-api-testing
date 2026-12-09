import type { HttpMethod } from '@uatp/core/types';

/** Paths touching money movement or customer consent always need explicit, per-run approval. */
const SENSITIVE_PATH_KEYWORDS = [
  'loan', 'kyc', 'consent', 'payment', 'mandate', 'disburs', 'payout', 'repay', 'transfer',
  'esign', 'nach', 'settlement', 'refund', 'withdraw', 'collect',
];

export function isWriteMethod(method: HttpMethod): boolean {
  return method !== 'GET';
}

export function isSensitivePath(path: string): boolean {
  const p = path.toLowerCase();
  return SENSITIVE_PATH_KEYWORDS.some((kw) => p.includes(kw));
}

function globToRegExp(glob: string): RegExp {
  const escaped = glob.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  const pattern = escaped.replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*');
  return new RegExp(`^${pattern}$`, 'i');
}

/** Pattern format: `METHOD /path/with/*` — method may be `*`. Query strings are ignored. */
export function matchesWriteAllowlist(method: HttpMethod, path: string, allowlist: readonly string[]): boolean {
  const cleanPath = (path.split('?')[0] ?? '').replace(/\/+$/, '') || '/';
  return allowlist.some((entry) => {
    const [m, p] = entry.trim().split(/\s+/, 2);
    if (!m || !p) return false;
    if (m !== '*' && m.toUpperCase() !== method) return false;
    return globToRegExp(p.replace(/\/+$/, '') || '/').test(cleanPath);
  });
}

export interface WriteDecision {
  allowed: boolean;
  sensitive: boolean;
  reason: string;
}

export function evaluateWriteRequest(input: {
  requestId: string;
  method: HttpMethod;
  path: string;
  approvedRequestIds: ReadonlySet<string>;
  allowlist: readonly string[];
}): WriteDecision {
  const sensitive = isSensitivePath(input.path);
  if (!isWriteMethod(input.method)) return { allowed: true, sensitive, reason: 'Read-only method' };
  if (input.approvedRequestIds.has(input.requestId)) {
    return { allowed: true, sensitive, reason: 'Explicitly approved for this run' };
  }
  if (sensitive) {
    return {
      allowed: false,
      sensitive,
      reason: `${input.method} to a sensitive financial/consent path requires explicit approval for every run`,
    };
  }
  if (matchesWriteAllowlist(input.method, input.path, input.allowlist)) {
    return { allowed: true, sensitive, reason: 'Matched write allowlist' };
  }
  return { allowed: false, sensitive, reason: `${input.method} requests require explicit approval or a write-allowlist entry` };
}
