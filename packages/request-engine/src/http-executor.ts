import { Agent, request } from 'undici';
import { brotliDecompressSync, gunzipSync, inflateSync, zstdDecompressSync } from 'node:zlib';
import type { BodyType, HttpMethod, RequestError, ResponseCapture } from '@uatp/core';
import { assertUrlAllowed, createGuardedLookup, maskString, UrlBlockedError, type NetworkPolicy } from '@uatp/security';
import { isWithinBase } from './url-builder.ts';

export interface PreparedRequest {
  method: HttpMethod;
  url: URL;
  /** Base URL of the environment; redirects may not leave it. */
  baseUrl: string;
  headers: Record<string, string>;
  body: string | null;
}

export interface ExecuteOptions {
  timeoutMs: number;
  maxRedirects: number;
}

export interface HttpExecutorOptions {
  policy: NetworkPolicy;
  maxResponseBytes: number;
}

class ResponseTooLargeError extends Error {
  override name = 'ResponseTooLargeError';
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
/** Headers the engine controls; user-supplied values are dropped. */
const FORBIDDEN_REQUEST_HEADERS = new Set(['host', 'content-length', 'connection', 'transfer-encoding', 'upgrade', 'keep-alive', 'te', 'trailer', 'proxy-connection']);

function flattenHeaders(headers: Record<string, string | string[] | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (v !== undefined) out[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : v;
  }
  return out;
}

function errorChain(err: unknown): Array<{ name?: string; code?: string; message?: string }> {
  const chain: Array<{ name?: string; code?: string; message?: string }> = [];
  let current: unknown = err;
  for (let i = 0; current && i < 5; i++) {
    chain.push(current as { name?: string; code?: string; message?: string });
    current = (current as { cause?: unknown }).cause;
  }
  return chain;
}

export function classifyError(err: unknown, signal?: AbortSignal): RequestError {
  const chain = errorChain(err);
  const timeoutCodes = new Set(['UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_CONNECT_TIMEOUT', 'ETIMEDOUT']);
  if ((signal?.aborted && (signal.reason as Error | undefined)?.name === 'TimeoutError') || chain.some((e) => e.name === 'TimeoutError' || timeoutCodes.has(e.code ?? ''))) {
    return { kind: 'TIMEOUT', message: 'Request timed out' };
  }
  const blocked = chain.find((e) => e instanceof UrlBlockedError || e.code === 'EUATPBLOCKED');
  if (blocked) return { kind: 'BLOCKED', message: maskString(blocked.message ?? 'Destination blocked') };
  const tooLarge = chain.find((e) => e instanceof ResponseTooLargeError || e.code === 'ERR_BUFFER_TOO_LARGE');
  if (tooLarge) return { kind: 'RESPONSE_TOO_LARGE', message: maskString(tooLarge.message ?? 'Response too large') };
  const first = chain.find((e) => e.code) ?? chain[0];
  const detail = first?.code ? `${first.code}: ${first.message ?? ''}` : (first?.message ?? String(err));
  return { kind: 'NETWORK', message: maskString(detail.trim()) };
}

function decompress(buffer: Buffer, encoding: string | undefined, maxBytes: number): Buffer {
  const enc = (encoding ?? '').trim().toLowerCase();
  const opts = { maxOutputLength: maxBytes };
  switch (enc) {
    case '':
    case 'identity':
      return buffer;
    case 'gzip':
    case 'x-gzip':
      return gunzipSync(buffer, opts);
    case 'deflate':
      return inflateSync(buffer, opts);
    case 'br':
      return brotliDecompressSync(buffer, opts);
    case 'zstd':
      return zstdDecompressSync(buffer, opts);
    default:
      return buffer;
  }
}

function parseBody(buffer: Buffer, contentType: string | undefined): { bodyType: BodyType; body: unknown } {
  if (buffer.length === 0) return { bodyType: 'empty', body: null };
  const text = buffer.toString('utf8');
  const trimmed = text.trimStart();
  const looksJson = (contentType ?? '').toLowerCase().includes('json') || trimmed.startsWith('{') || trimmed.startsWith('[');
  if (looksJson) {
    try {
      return { bodyType: 'json', body: JSON.parse(text) };
    } catch {
      /* fall through to text */
    }
  }
  return { bodyType: 'text', body: text };
}

/**
 * Executes single HTTP requests through an SSRF-guarded Undici agent.
 * Never retries: write requests to financial systems must run at most once.
 */
export class HttpExecutor {
  readonly #agent: Agent;
  readonly #policy: NetworkPolicy;
  readonly #maxResponseBytes: number;

  constructor(options: HttpExecutorOptions) {
    this.#policy = options.policy;
    this.#maxResponseBytes = options.maxResponseBytes;
    this.#agent = new Agent({
      connect: { lookup: createGuardedLookup(options.policy.allowPrivateNetwork) },
      connections: 50,
    });
  }

  async close(): Promise<void> {
    await this.#agent.close();
  }

  async execute(prepared: PreparedRequest, options: ExecuteOptions): Promise<ResponseCapture> {
    const started = performance.now();
    const signal = AbortSignal.timeout(options.timeoutMs);
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(prepared.headers)) {
      if (!FORBIDDEN_REQUEST_HEADERS.has(k.toLowerCase())) headers[k] = v;
    }
    const capture: ResponseCapture = {
      url: prepared.url.toString(),
      method: prepared.method,
      requestHeaderNames: Object.keys(headers).map((h) => h.toLowerCase()),
      status: null,
      headers: {},
      bodyType: 'empty',
      body: null,
      sizeBytes: 0,
      durationMs: 0,
      redirects: [],
      error: null,
    };

    try {
      let current = assertUrlAllowed(prepared.url, this.#policy);
      for (let hop = 0; ; hop++) {
        const response = await request(current, {
          dispatcher: this.#agent,
          method: prepared.method,
          headers,
          body: prepared.method === 'GET' ? null : prepared.body,
          signal,
          headersTimeout: options.timeoutMs,
          bodyTimeout: options.timeoutMs,
        });
        const responseHeaders = flattenHeaders(response.headers);
        const location = responseHeaders['location'];

        if (REDIRECT_STATUSES.has(response.statusCode) && location && prepared.method === 'GET' && hop < options.maxRedirects) {
          await response.body.dump();
          const nextUrl = new URL(location, current);
          if (!isWithinBase(nextUrl, prepared.baseUrl)) {
            throw new UrlBlockedError(`Redirect to ${nextUrl.origin}${nextUrl.pathname} leaves the environment base URL`);
          }
          current = assertUrlAllowed(nextUrl, this.#policy);
          capture.redirects.push(current.toString());
          continue;
        }

        const declared = Number(responseHeaders['content-length'] ?? 0);
        if (declared > this.#maxResponseBytes) {
          response.body.destroy();
          throw new ResponseTooLargeError(`Response is ${declared} bytes; limit is ${this.#maxResponseBytes}`);
        }
        const chunks: Buffer[] = [];
        let total = 0;
        for await (const chunk of response.body) {
          const buf = chunk as Buffer;
          total += buf.length;
          if (total > this.#maxResponseBytes) {
            response.body.destroy();
            throw new ResponseTooLargeError(`Response exceeded ${this.#maxResponseBytes} bytes`);
          }
          chunks.push(buf);
        }
        const raw = decompress(Buffer.concat(chunks), responseHeaders['content-encoding'], this.#maxResponseBytes);
        const parsed = parseBody(raw, responseHeaders['content-type']);

        capture.url = current.toString();
        capture.status = response.statusCode;
        capture.headers = responseHeaders;
        capture.sizeBytes = raw.length;
        capture.bodyType = parsed.bodyType;
        capture.body = parsed.body;
        break;
      }
    } catch (err) {
      capture.error = classifyError(err, signal);
    }
    capture.durationMs = Math.round(performance.now() - started);
    return capture;
  }
}
