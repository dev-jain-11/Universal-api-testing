/**
 * cURL command parser (browser-safe: no Node APIs).
 *
 * Supports bash/zsh copies ("Copy as cURL" from Chrome, Firefox, Postman, Insomnia),
 * Windows cmd copies (^ escapes), `$'…'` ANSI-C quoting and line continuations.
 * The host is discarded: requests always go to the configured environment base URLs.
 */
import { HTTP_METHODS, type HttpMethod, type KeyValue, type RequestBody } from '@uatp/core/types';

export interface CurlRequest {
  method: HttpMethod;
  /** Path relative to the environment base URL. */
  path: string;
  query: KeyValue[];
  headers: KeyValue[];
  body: RequestBody;
  /** Host found in the command (informational; never used as a target). */
  host: string | null;
}

export type CurlParseResult = { ok: true; request: CurlRequest; warnings: string[] } | { ok: false; error: string };

export interface CurlParseOptions {
  /** Environment base URLs; a matching base path prefix (e.g. `/k8s`) is removed from the URL path. */
  baseUrls?: readonly string[];
}

export class CurlParseError extends Error {
  override name = 'CurlParseError';
}

export function looksLikeCurl(text: string): boolean {
  return /^\s*curl(\.exe)?\s/i.test(text);
}

/* ---------------- tokenizer ---------------- */

const ANSI_ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', '\\': '\\', "'": "'", '"': '"', a: '\x07', b: '\b', e: '\x1b', f: '\f', v: '\v', '0': '\0' };

/** Splits a shell command into arguments, honouring quotes and escapes. Stops at `|`, `;`, `&&`. */
export function tokenizeShell(input: string): string[] {
  let s = input.replace(/\\\r?\n/g, ' ').replace(/`\r?\n/g, ' ');
  if (/\^"/.test(s) || /\^\r?\n/.test(s)) {
    // Windows cmd: ^ escapes the next character and ^<newline> continues the line.
    s = s.replace(/\^\r?\n/g, ' ').replace(/\^(.)/g, '$1');
  }
  const tokens: string[] = [];
  let cur = '';
  let inToken = false;
  let i = 0;
  const push = () => {
    if (inToken) tokens.push(cur);
    cur = '';
    inToken = false;
  };

  while (i < s.length) {
    const c = s[i]!;
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
      push();
      i++;
      continue;
    }
    if (!inToken && (c === '|' || c === ';' || (c === '&' && s[i + 1] === '&'))) break;
    if (c === "'") {
      const end = s.indexOf("'", i + 1);
      if (end < 0) throw new CurlParseError('Unterminated single quote');
      cur += s.slice(i + 1, end);
      inToken = true;
      i = end + 1;
      continue;
    }
    if (c === '$' && s[i + 1] === "'") {
      i += 2;
      inToken = true;
      while (i < s.length && s[i] !== "'") {
        if (s[i] === '\\' && i + 1 < s.length) {
          const n = s[i + 1]!;
          if (n === 'x') {
            const hex = /^[0-9a-fA-F]{1,2}/.exec(s.slice(i + 2))?.[0] ?? '';
            cur += String.fromCharCode(parseInt(hex || '0', 16));
            i += 2 + hex.length;
          } else if (n === 'u' || n === 'U') {
            const hex = /^[0-9a-fA-F]{1,8}/.exec(s.slice(i + 2, i + 2 + (n === 'u' ? 4 : 8)))?.[0] ?? '';
            cur += String.fromCodePoint(parseInt(hex || '0', 16));
            i += 2 + hex.length;
          } else {
            cur += ANSI_ESCAPES[n] ?? `\\${n}`;
            i += 2;
          }
        } else {
          cur += s[i++];
        }
      }
      if (i >= s.length) throw new CurlParseError("Unterminated $'…' string");
      i++;
      continue;
    }
    if (c === '"') {
      i++;
      inToken = true;
      while (i < s.length && s[i] !== '"') {
        if (s[i] === '\\' && i + 1 < s.length && '"\\$`'.includes(s[i + 1]!)) {
          cur += s[i + 1];
          i += 2;
        } else {
          cur += s[i++];
        }
      }
      if (i >= s.length) throw new CurlParseError('Unterminated double quote');
      i++;
      continue;
    }
    if (c === '\\') {
      cur += s[i + 1] ?? '';
      inToken = true;
      i += 2;
      continue;
    }
    cur += c;
    inToken = true;
    i++;
  }
  push();
  return tokens;
}

/* ---------------- option tables ---------------- */

type Handler =
  | 'method' | 'header' | 'data' | 'data-raw' | 'data-urlencode' | 'json' | 'form' | 'get' | 'head' | 'user'
  | 'cookie' | 'user-agent' | 'referer' | 'url' | 'bearer' | 'ignore-arg' | 'ignore-flag' | 'unsupported-flag' | 'upload';

const LONG: Record<string, Handler> = {
  request: 'method', header: 'header', data: 'data', 'data-ascii': 'data', 'data-binary': 'data-raw', 'data-raw': 'data-raw',
  'data-urlencode': 'data-urlencode', json: 'json', form: 'form', 'form-string': 'form', get: 'get', head: 'head', user: 'user',
  cookie: 'cookie', 'user-agent': 'user-agent', referer: 'referer', url: 'url', 'oauth2-bearer': 'bearer', 'upload-file': 'upload',
  output: 'ignore-arg', 'max-time': 'ignore-arg', 'connect-timeout': 'ignore-arg', retry: 'ignore-arg', 'retry-delay': 'ignore-arg',
  'retry-max-time': 'ignore-arg', 'write-out': 'ignore-arg', proxy: 'ignore-arg', 'proxy-user': 'ignore-arg', cert: 'ignore-arg',
  key: 'ignore-arg', cacert: 'ignore-arg', capath: 'ignore-arg', resolve: 'ignore-arg', 'cookie-jar': 'ignore-arg',
  'limit-rate': 'ignore-arg', range: 'ignore-arg', interface: 'ignore-arg', 'dns-servers': 'ignore-arg', config: 'ignore-arg',
  'max-redirs': 'ignore-arg', 'keepalive-time': 'ignore-arg', 'tls-max': 'ignore-arg', ciphers: 'ignore-arg', noproxy: 'ignore-arg',
  proto: 'ignore-arg', 'proto-redir': 'ignore-arg', 'cert-type': 'ignore-arg', 'key-type': 'ignore-arg', pass: 'ignore-arg',
  'connect-to': 'ignore-arg', 'trace-ascii': 'ignore-arg', trace: 'ignore-arg', 'speed-limit': 'ignore-arg', 'speed-time': 'ignore-arg',
  'aws-sigv4': 'unsupported-flag', digest: 'unsupported-flag', ntlm: 'unsupported-flag', negotiate: 'unsupported-flag',
};
const LONG_WITH_ARG_UNSUPPORTED = new Set(['aws-sigv4']);
const SHORT: Record<string, Handler> = {
  X: 'method', H: 'header', d: 'data', F: 'form', G: 'get', I: 'head', u: 'user', b: 'cookie', A: 'user-agent', e: 'referer',
  T: 'upload', o: 'ignore-arg', m: 'ignore-arg', w: 'ignore-arg', x: 'ignore-arg', U: 'ignore-arg', E: 'ignore-arg', c: 'ignore-arg',
  r: 'ignore-arg', K: 'ignore-arg', Y: 'ignore-arg', y: 'ignore-arg', z: 'ignore-arg',
};
const TAKES_ARG = new Set<Handler>(['method', 'header', 'data', 'data-raw', 'data-urlencode', 'json', 'form', 'user', 'cookie', 'user-agent', 'referer', 'url', 'bearer', 'ignore-arg', 'upload']);
const DROPPED_HEADERS = new Set(['host', 'content-length', 'connection', 'transfer-encoding']);

/* ---------------- helpers ---------------- */

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return value;
  }
}

function parsePairs(qs: string): KeyValue[] {
  return qs
    .split('&')
    .filter(Boolean)
    .map((pair) => {
      const idx = pair.indexOf('=');
      return idx < 0
        ? { key: safeDecode(pair), value: '', enabled: true }
        : { key: safeDecode(pair.slice(0, idx)), value: safeDecode(pair.slice(idx + 1)), enabled: true };
    });
}

/** curl --data-urlencode forms: `content`, `=content`, `name=content`, `@file`, `name@file`. Returns null for files. */
function encodeDataUrlencode(value: string): string | null {
  const eq = value.indexOf('=');
  if (eq < 0) return value.includes('@') ? null : encodeURIComponent(value);
  if (eq === 0) return encodeURIComponent(value.slice(1));
  return `${value.slice(0, eq)}=${encodeURIComponent(value.slice(eq + 1))}`;
}

function isJsonLike(text: string): boolean {
  const t = text.trim();
  if (!(t.startsWith('{') || t.startsWith('['))) return false;
  try {
    JSON.parse(t.replace(/"?\{\{[^{}]+\}\}"?/g, '"__var__"'));
    return true;
  } catch {
    return false;
  }
}

function splitUrl(raw: string): { host: string | null; path: string; query: string } {
  const noHash = raw.split('#')[0] ?? '';
  const hostMatch = /^(\{\{[^{}]+\}\}|[a-z][a-z0-9+.-]*:\/\/[^/?]*)/i.exec(noHash) ?? /^([^/?{}\s]*(?:\.|:\d|localhost)[^/?{}\s]*)(?=[/?]|$)/i.exec(noHash);
  const host = hostMatch?.[1] ?? null;
  const rest = host ? noHash.slice(host.length) : noHash;
  const q = rest.indexOf('?');
  const path = (q >= 0 ? rest.slice(0, q) : rest) || '/';
  return { host: host?.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '') ?? null, path: path.startsWith('/') ? path : `/${path}`, query: q >= 0 ? rest.slice(q + 1) : '' };
}

function stripBasePath(path: string, baseUrls: readonly string[]): { path: string; stripped: string | null } {
  let best: string | null = null;
  for (const base of baseUrls) {
    let basePath: string;
    try {
      basePath = new URL(base).pathname.replace(/\/+$/, '');
    } catch {
      continue;
    }
    if (!basePath) continue;
    if ((path === basePath || path.startsWith(`${basePath}/`)) && (!best || basePath.length > best.length)) best = basePath;
  }
  if (!best) return { path, stripped: null };
  return { path: path.slice(best.length) || '/', stripped: best };
}

/* ---------------- parser ---------------- */

export function parseCurl(command: string, options: CurlParseOptions = {}): CurlParseResult {
  try {
    return { ok: true, ...parseOrThrow(command, options) };
  } catch (err) {
    return { ok: false, error: err instanceof CurlParseError ? err.message : `Could not parse cURL command: ${(err as Error).message}` };
  }
}

function parseOrThrow(command: string, options: CurlParseOptions): { request: CurlRequest; warnings: string[] } {
  if (!looksLikeCurl(command)) throw new CurlParseError('Not a cURL command (it must start with "curl")');
  const tokens = tokenizeShell(command.trim());
  const warnings: string[] = [];
  let method: string | null = null;
  const headers: KeyValue[] = [];
  const data: string[] = [];
  let jsonFlag = false;
  let getFlag = false;
  let url: string | null = null;
  const cookies: string[] = [];

  const addHeader = (key: string, value: string) => {
    if (DROPPED_HEADERS.has(key.toLowerCase())) return;
    const existing = headers.findIndex((h) => h.key.toLowerCase() === key.toLowerCase());
    if (existing >= 0) headers.splice(existing, 1);
    headers.push({ key, value, enabled: true });
  };

  const handle = (handler: Handler, name: string, value: string | undefined) => {
    switch (handler) {
      case 'method':
        method = (value ?? '').toUpperCase();
        break;
      case 'header': {
        const v = value ?? '';
        if (v.startsWith('@')) {
          warnings.push(`Header file ${v} cannot be read; skipped`);
          break;
        }
        const idx = v.indexOf(':');
        if (idx < 0) {
          // `Name;` sends an empty header in curl.
          if (v.endsWith(';')) addHeader(v.slice(0, -1).trim(), '');
          break;
        }
        const key = v.slice(0, idx).trim();
        const val = v.slice(idx + 1).trim();
        if (key && val) addHeader(key, val);
        break;
      }
      case 'data':
        if ((value ?? '').startsWith('@')) {
          warnings.push(`Data file ${value} cannot be read; body part skipped`);
          break;
        }
        data.push((value ?? '').replace(/\r?\n/g, ''));
        break;
      case 'data-raw':
        if (name === 'data-binary' && (value ?? '').startsWith('@')) {
          warnings.push(`Data file ${value} cannot be read; body part skipped`);
          break;
        }
        data.push(value ?? '');
        break;
      case 'data-urlencode': {
        const encoded = encodeDataUrlencode(value ?? '');
        if (encoded === null) warnings.push(`--data-urlencode file ${value} cannot be read; skipped`);
        else data.push(encoded);
        break;
      }
      case 'json':
        jsonFlag = true;
        data.push(value ?? '');
        break;
      case 'form':
        throw new CurlParseError('Multipart form data (-F/--form) is not supported in V1');
      case 'upload':
        throw new CurlParseError('File uploads (-T/--upload-file) are not supported');
      case 'get':
        getFlag = true;
        break;
      case 'head':
        throw new CurlParseError('HEAD requests (-I/--head) are not supported; use GET');
      case 'user': {
        const v = value ?? '';
        addHeader('Authorization', `Basic ${toBase64(v.includes(':') ? v : `${v}:`)}`);
        break;
      }
      case 'bearer':
        addHeader('Authorization', `Bearer ${value ?? ''}`);
        break;
      case 'cookie':
        if ((value ?? '').includes('=')) cookies.push(value ?? '');
        else warnings.push(`Cookie file ${value} cannot be read; skipped`);
        break;
      case 'user-agent':
        addHeader('User-Agent', value ?? '');
        break;
      case 'referer':
        addHeader('Referer', (value ?? '').replace(/;auto$/, ''));
        break;
      case 'url':
        if (url) warnings.push(`Extra URL ${value} ignored`);
        else url = value ?? null;
        break;
      case 'unsupported-flag':
        warnings.push(`--${name} authentication is not supported; configure auth headers in the environment`);
        break;
      case 'ignore-arg':
      case 'ignore-flag':
        break;
    }
  };

  let i = 1;
  let positionalOnly = false;
  const next = (opt: string) => {
    if (i + 1 >= tokens.length) throw new CurlParseError(`Option ${opt} needs a value`);
    return tokens[++i]!;
  };

  for (; i < tokens.length; i++) {
    const tok = tokens[i]!;
    if (positionalOnly || !tok.startsWith('-') || tok === '-') {
      handle('url', 'url', tok);
      continue;
    }
    if (tok === '--') {
      positionalOnly = true;
      continue;
    }
    if (tok.startsWith('--')) {
      const eq = tok.indexOf('=');
      const name = (eq > 0 ? tok.slice(2, eq) : tok.slice(2)).toLowerCase();
      const handler = LONG[name];
      if (!handler) {
        warnings.push(`Unknown option --${name} ignored`);
        continue;
      }
      if (TAKES_ARG.has(handler) || LONG_WITH_ARG_UNSUPPORTED.has(name)) {
        const value = eq > 0 ? tok.slice(eq + 1) : next(`--${name}`);
        handle(handler, name, value);
      } else {
        handle(handler, name, undefined);
      }
      continue;
    }
    // Short options, possibly combined (-sSL) or with attached values (-XPOST, -H'…').
    for (let j = 1; j < tok.length; j++) {
      const letter = tok[j]!;
      const handler = SHORT[letter] ?? 'ignore-flag';
      if (TAKES_ARG.has(handler)) {
        const attached = tok.slice(j + 1);
        handle(handler, letter, attached || next(`-${letter}`));
        break;
      }
      handle(handler, letter, undefined);
    }
  }

  if (!url) throw new CurlParseError('No URL found in the cURL command');
  if (cookies.length) addHeader('Cookie', cookies.join('; '));

  const { host, path: rawPath, query: rawQuery } = splitUrl(url);
  const { path, stripped } = stripBasePath(rawPath, options.baseUrls ?? []);
  if (host) warnings.push(`Host "${host}" from the cURL command is not used; requests go to the configured environment base URLs.`);
  if (stripped) warnings.push(`Removed base path "${stripped}" so the path is relative to the environment base URL.`);

  const query = parsePairs(rawQuery);
  const joined = data.join('&');
  let body: RequestBody = { mode: 'none', content: '' };

  if (jsonFlag) {
    if (!headers.some((h) => h.key.toLowerCase() === 'content-type')) addHeader('Content-Type', 'application/json');
    if (!headers.some((h) => h.key.toLowerCase() === 'accept')) addHeader('Accept', 'application/json');
  }

  if (data.length > 0 && getFlag) {
    query.push(...parsePairs(joined));
  } else if (data.length > 0) {
    const contentType = headers.find((h) => h.key.toLowerCase() === 'content-type')?.value.toLowerCase() ?? '';
    if (contentType.includes('json')) body = { mode: 'json', content: joined };
    else if (contentType.includes('x-www-form-urlencoded')) body = { mode: 'urlencoded', content: joined };
    else if (contentType) body = { mode: 'text', content: joined };
    else if (isJsonLike(joined)) {
      body = { mode: 'json', content: joined };
      warnings.push('Body looks like JSON but no Content-Type was given; it will be sent as application/json.');
    } else body = { mode: 'urlencoded', content: joined };

    if (body.mode === 'json' && !/\{\{/.test(joined)) {
      try {
        body = { mode: 'json', content: JSON.stringify(JSON.parse(joined), null, 2) };
      } catch {
        warnings.push('Body is declared as JSON but is not valid JSON; kept as-is.');
      }
    }
  }

  const finalMethod = (method ?? (getFlag ? 'GET' : data.length > 0 ? 'POST' : 'GET')) as string;
  if (!(HTTP_METHODS as readonly string[]).includes(finalMethod)) {
    throw new CurlParseError(`Method ${finalMethod} is not supported (use ${HTTP_METHODS.join(', ')})`);
  }
  if (finalMethod === 'GET' && body.mode !== 'none') warnings.push('GET request has a body; UATP does not send bodies with GET.');
  if (headers.some((h) => ['authorization', 'cookie'].includes(h.key.toLowerCase()))) {
    warnings.push('Credentials (Authorization/Cookie) were imported. Environment headers with the same name override them; prefer per-environment auth.');
  }

  return { request: { method: finalMethod as HttpMethod, path, query, headers, body, host }, warnings };
}
