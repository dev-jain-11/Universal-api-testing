/**
 * Masking of secrets and Indian customer identifiers (PAN, Aadhaar, mobile, email, account numbers)
 * for logs, API responses to the UI, and reports.
 */

export const MASK = '***';

const normalizeKey = (key: string): string => key.toLowerCase().replace(/[^a-z0-9]/g, '');

const FULL_MASK_KEYS = new Set([
  'authorization', 'proxyauthorization', 'cookie', 'setcookie', 'password', 'passwd', 'pwd', 'secret',
  'clientsecret', 'apikey', 'xapikey', 'token', 'accesstoken', 'refreshtoken', 'idtoken', 'authtoken',
  'xauthtoken', 'sessionid', 'otp', 'cvv', 'pin', 'mpin', 'privatekey', 'signature', 'xsignature',
]);
const FULL_MASK_SUFFIXES = ['token', 'secret', 'password', 'apikey', 'otp'];

const PARTIAL_MASK_KEYS = new Set([
  'pan', 'panno', 'pannumber', 'pancard', 'aadhaar', 'aadhar', 'aadhaarno', 'aadhaarnumber', 'aadharnumber',
  'uid', 'accountnumber', 'accountno', 'acno', 'bankaccount', 'bankaccountnumber', 'mobile', 'mobileno',
  'mobilenumber', 'phone', 'phoneno', 'phonenumber', 'email', 'emailid', 'emailaddress', 'dob', 'dateofbirth',
  'cardnumber', 'vid',
]);

export function isSecretKey(key: string): boolean {
  const k = normalizeKey(key);
  return FULL_MASK_KEYS.has(k) || FULL_MASK_SUFFIXES.some((s) => k.endsWith(s));
}

export function isSensitiveKey(key: string): boolean {
  return isSecretKey(key) || PARTIAL_MASK_KEYS.has(normalizeKey(key));
}

/** Keep only the last 4 characters visible. */
export function maskPartial(value: string): string {
  if (value.includes('@')) {
    const [local = '', domain = ''] = value.split('@');
    return `${local.slice(0, 1)}${MASK}@${domain}`;
  }
  if (value.length <= 4) return MASK;
  return `${'*'.repeat(Math.min(value.length - 4, 8))}${value.slice(-4)}`;
}

const PAN_RE = /\b[A-Z]{3}[ABCFGHJLPT][A-Z]\d{4}[A-Z]\b/g;
const AADHAAR_RE = /\b[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}\b/g;
const JWT_RE = /\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*/g;
const BEARER_RE = /\b(Bearer|Basic)\s+[\w\-.~+/=]+/gi;

/** Masks identifiers and tokens embedded anywhere in free text. */
export function maskString(value: string): string {
  return value
    .replace(JWT_RE, '[REDACTED_JWT]')
    .replace(BEARER_RE, (_m, scheme: string) => `${scheme} ${MASK}`)
    .replace(PAN_RE, (m) => maskPartial(m))
    .replace(AADHAAR_RE, (m) => `XXXX-XXXX-${m.replace(/\D/g, '').slice(-4)}`);
}

function maskByKey(key: string, value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'object') return maskDeep(value);
  if (isSecretKey(key)) return MASK;
  return maskPartial(String(value));
}

/** Deep-clones a JSON-like value with sensitive keys and value patterns masked. */
export function maskDeep(value: unknown, keyHint?: string): unknown {
  if (keyHint !== undefined && isSensitiveKey(keyHint)) return maskByKey(keyHint, value);
  if (typeof value === 'string') return maskString(value);
  if (Array.isArray(value)) return value.map((item) => maskDeep(item));
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = maskDeep(v, k);
    return out;
  }
  return value;
}

export function maskHeaders(headers: Record<string, string | string[] | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, raw] of Object.entries(headers)) {
    if (raw === undefined) continue;
    const value = Array.isArray(raw) ? raw.join(', ') : raw;
    out[name.toLowerCase()] = isSensitiveKey(name) ? (isSecretKey(name) ? MASK : maskPartial(value)) : maskString(value);
  }
  return out;
}

/** Strips credentials and masks sensitive query-string values. */
export function maskUrl(input: string): string {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return maskString(input);
  }
  url.username = '';
  url.password = '';
  for (const key of [...url.searchParams.keys()]) {
    const value = url.searchParams.get(key) ?? '';
    url.searchParams.set(key, isSensitiveKey(key) ? (isSecretKey(key) ? MASK : maskPartial(value)) : maskString(value));
  }
  return maskString(url.toString());
}

/** Pino `redact` paths: never log credentials, even by accident. */
export const LOG_REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'headers.authorization',
  'headers.cookie',
  '*.authorization',
  '*.password',
  '*.connectionString',
  '*.credentials',
  '*.token',
  '*.secret',
];

function lastPathKey(path: string): string | undefined {
  const m = /(?:^|\.)([A-Za-z_$][\w$-]*)$|\["([^"]+)"\]$/.exec(path);
  return m?.[1] ?? m?.[2];
}

/** Masks the values carried by a diff entry, using the final path key as a sensitivity hint. */
export function maskDifference<T extends { path: string; message: string; valueA?: unknown; valueB?: unknown }>(diff: T): T {
  const key = lastPathKey(diff.path);
  const out: T = { ...diff, message: maskString(diff.message) };
  if ('valueA' in diff) out.valueA = maskDeep(diff.valueA, key);
  if ('valueB' in diff) out.valueB = maskDeep(diff.valueB, key);
  return out;
}
