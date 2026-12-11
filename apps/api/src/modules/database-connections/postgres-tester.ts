import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { performance } from 'node:perf_hooks';
import pg from 'pg';
import type { DatabaseConnectionTestResult, DatabaseSslMode } from '@uatp/core';
import { blockedAddressReason, isHostAllowed, isMetadataHostname, normalizeHostname } from '@uatp/security';
import { openSshTunnel, SshTunnelError, type SshJumpTarget } from './ssh-tunnel.ts';

/** Everything needed to open one PostgreSQL connection. The password is held only in memory. */
export interface PostgresTarget {
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;
  sslMode: DatabaseSslMode;
  /** When set, the database is reached through this SSH jumpbox and `host` is resolved by the jumpbox. */
  sshTunnel: SshJumpTarget | null;
}

export interface DatabasePolicy {
  /** Hostname patterns (`db.example.com`, `*.example.com`, `*`). Empty = nothing reachable. */
  allowedHosts: string[];
  allowPrivateNetwork: boolean;
}

/** Minimal client surface used here; lets tests inject a fake driver. */
export interface PgClientLike {
  connect(): Promise<unknown>;
  query(sql: string): Promise<{ rows: Array<Record<string, unknown>> }>;
  end(): Promise<void>;
  on?(event: 'error', listener: (err: Error) => void): unknown;
}
export type PgClientFactory = (config: pg.ClientConfig) => PgClientLike;

export type Resolver = (hostname: string) => Promise<string[]>;

interface Logger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

export interface PostgresTesterOptions {
  policy: DatabasePolicy;
  connectTimeoutMs: number;
  queryTimeoutMs: number;
  maxConcurrent: number;
  log?: Logger;
  clientFactory?: PgClientFactory;
  resolver?: Resolver;
}

export class DatabaseHostNotAllowedError extends Error {
  override name = 'DatabaseHostNotAllowedError';
}

export class ConnectionTestBusyError extends Error {
  override name = 'ConnectionTestBusyError';
  constructor() {
    super('Too many connection tests are running. Try again in a moment.');
  }
}

/** Internal failure carrying a stable code and a message that is safe to show to users. */
class SafeConnectionError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const TLS_VERIFY_CODES = new Set([
  'SELF_SIGNED_CERT_IN_CHAIN',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_GET_ISSUER_CERT',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'CERT_UNTRUSTED',
]);

/**
 * Maps driver / socket errors to a fixed set of user-facing messages.
 * Raw PostgreSQL messages are never returned: they can contain client IPs, role names and pg_hba details.
 */
export function describeConnectionError(err: unknown): { code: string; message: string } {
  if (err instanceof SafeConnectionError || err instanceof SshTunnelError) return { code: err.code, message: err.message };
  const e = (err ?? {}) as { code?: unknown; message?: unknown };
  const code = typeof e.code === 'string' ? e.code : '';
  const msg = typeof e.message === 'string' ? e.message : '';

  switch (code) {
    case '28P01':
      return { code: 'AUTH_FAILED', message: 'Authentication failed. Check the username and password.' };
    case '28000':
      return { code: 'AUTH_REJECTED', message: 'The server rejected this login (pg_hba.conf rules or role settings). If the server requires TLS, enable SSL.' };
    case '3D000':
      return { code: 'DATABASE_NOT_FOUND', message: 'The database does not exist on this server.' };
    case '42501':
      return { code: 'PERMISSION_DENIED', message: 'This user is not permitted to connect to the database.' };
    case '53300':
      return { code: 'TOO_MANY_CONNECTIONS', message: 'The server has reached its connection limit. Try again later.' };
    case '57P03':
      return { code: 'SERVER_UNAVAILABLE', message: 'The server is not accepting connections right now (starting up or in recovery).' };
    case 'ECONNREFUSED':
      return { code: 'CONNECTION_REFUSED', message: 'Connection refused. Check the host and port, and that PostgreSQL accepts TCP connections.' };
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
    case 'EAI_NONAME':
      return { code: 'HOST_NOT_FOUND', message: 'The host name could not be resolved.' };
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return { code: 'NETWORK_UNREACHABLE', message: 'The host is not reachable from the UATP server (check VPN / network access).' };
    case 'ETIMEDOUT':
      return { code: 'TIMEOUT', message: 'The connection timed out.' };
    case 'ECONNRESET':
    case 'EPIPE':
      return { code: 'CONNECTION_RESET', message: 'The server closed the connection unexpectedly. Check the SSL mode and port.' };
  }
  if (TLS_VERIFY_CODES.has(code)) {
    return {
      code: 'SSL_VERIFY_FAILED',
      message: 'The server certificate could not be verified. Trust its CA via NODE_EXTRA_CA_CERTS, or use SSL mode "require" for non-production databases.',
    };
  }
  if (code.startsWith('28')) return { code: 'AUTH_FAILED', message: 'Authentication failed. Check the username and password.' };
  if (/does not support SSL/i.test(msg)) return { code: 'SSL_NOT_SUPPORTED', message: 'The server does not support SSL. Use SSL mode "disable" only if this is a trusted network.' };
  if (/SASL|SCRAM|password must be a string/i.test(msg)) return { code: 'AUTH_FAILED', message: 'Authentication failed. Check the username and password.' };
  if (/timeout|timed out/i.test(msg)) return { code: 'TIMEOUT', message: 'The connection timed out.' };
  if (/terminated unexpectedly|Connection terminated/i.test(msg)) {
    return { code: 'CONNECTION_RESET', message: 'The server closed the connection unexpectedly. Check the SSL mode and port.' };
  }
  return { code: 'CONNECTION_FAILED', message: 'Could not connect to the database.' };
}

const normalizeHost = (host: string): string => normalizeHostname(host.trim());

function sslConfig(mode: DatabaseSslMode, hostname: string): pg.ClientConfig['ssl'] {
  if (mode === 'disable') return false;
  if (mode === 'require') return { rejectUnauthorized: false };
  // We connect to a pre-validated IP; verify the certificate against the hostname the user entered.
  return isIP(hostname) === 0 ? { rejectUnauthorized: true, servername: hostname } : { rejectUnauthorized: true };
}

const defaultResolver: Resolver = async (hostname) => (await lookup(hostname, { all: true, verbatim: true })).map((a) => a.address);

function withDeadline<T>(promise: Promise<T>, ms: number, onTimeout: () => void): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onTimeout();
      reject(new SafeConnectionError('TIMEOUT', 'The connection timed out.'));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Opens one short-lived connection per test, runs `SHOW server_version`, and always closes it.
 * No pools and no idle connections are kept. Concurrency is capped.
 */
export class PostgresConnectionTester {
  readonly #opts: PostgresTesterOptions;
  readonly #clientFactory: PgClientFactory;
  readonly #resolver: Resolver;
  /** Live clients, keyed by an optional owner (saved connection id) so they can be released on delete. */
  readonly #active = new Map<PgClientLike, string | undefined>();
  /** Open SSH tunnels, same keying. */
  readonly #tunnels = new Map<() => void, string | undefined>();
  #inFlight = 0;

  constructor(opts: PostgresTesterOptions) {
    this.#opts = opts;
    this.#clientFactory = opts.clientFactory ?? ((config) => new pg.Client(config));
    this.#resolver = opts.resolver ?? defaultResolver;
  }

  /**
   * Static host checks (allowlist, metadata names, IP literals). Throws DatabaseHostNotAllowedError.
   * `behindJumpbox`: the host is resolved and reached by the jumpbox, so private addresses are expected
   * there; metadata and reserved addresses are still refused.
   */
  assertHostAllowed(rawHost: string, opts: { behindJumpbox?: boolean } = {}): void {
    const host = normalizeHost(rawHost);
    if (isMetadataHostname(host)) throw new DatabaseHostNotAllowedError(`Host ${host} is a cloud metadata endpoint`);
    if (!isHostAllowed(host, this.#opts.policy.allowedHosts)) {
      throw new DatabaseHostNotAllowedError(`Host ${host} is not in DB_ALLOWED_HOSTS`);
    }
    const allowPrivate = opts.behindJumpbox ? true : this.#opts.policy.allowPrivateNetwork;
    if (isIP(host) !== 0 && blockedAddressReason(host, allowPrivate)) {
      throw new DatabaseHostNotAllowedError(opts.behindJumpbox ? 'The database address is a reserved, link-local or cloud-metadata address' : this.#addressBlockedMessage());
    }
  }

  /** Checks the database host and, if present, the jumpbox host. */
  assertTargetAllowed(target: { host: string; sshTunnel: { host: string } | null }): void {
    if (target.sshTunnel) {
      try {
        this.assertHostAllowed(target.sshTunnel.host);
      } catch (err) {
        throw new DatabaseHostNotAllowedError(`Jumpbox: ${(err as Error).message}`);
      }
    }
    this.assertHostAllowed(target.host, { behindJumpbox: target.sshTunnel !== null });
  }

  async test(target: PostgresTarget, owner?: string): Promise<DatabaseConnectionTestResult> {
    if (this.#inFlight >= this.#opts.maxConcurrent) throw new ConnectionTestBusyError();
    this.#inFlight++;
    const started = performance.now();
    let fingerprint: string | null = null;
    const finish = (partial: Pick<DatabaseConnectionTestResult, 'success' | 'serverVersion' | 'message' | 'errorCode'>): DatabaseConnectionTestResult => ({
      ...partial,
      durationMs: Math.round(performance.now() - started),
      testedAt: new Date().toISOString(),
      sshHostKeyFingerprint: fingerprint,
    });
    const logCtx = {
      host: target.host,
      port: target.port,
      database: target.database,
      sslMode: target.sslMode,
      ...(target.sshTunnel ? { jumpbox: `${target.sshTunnel.host}:${target.sshTunnel.port}` } : {}),
    };

    let closeTunnel: (() => void) | null = null;
    try {
      this.assertTargetAllowed(target);
      let stream: pg.ClientConfig['stream'] | undefined;
      let address: string;
      if (target.sshTunnel) {
        const jumpAddress = await this.#resolveSafeAddress(normalizeHost(target.sshTunnel.host));
        const tunnel = await openSshTunnel({
          jump: target.sshTunnel,
          address: jumpAddress,
          dbHost: normalizeHost(target.host),
          dbPort: target.port,
          timeoutMs: this.#opts.connectTimeoutMs,
        });
        fingerprint = tunnel.hostKeyFingerprint;
        closeTunnel = tunnel.close;
        this.#tunnels.set(tunnel.close, owner);
        stream = () => tunnel.socket;
        // pg ignores host/port when a stream is given, but uses the host for TLS verification.
        address = normalizeHost(target.host);
      } else {
        address = await this.#resolveSafeAddress(normalizeHost(target.host));
      }
      const version = await this.#connectAndQuery(target, address, owner, stream);
      const result = finish({ success: true, serverVersion: version, message: 'Connection successful.', errorCode: null });
      this.#opts.log?.info({ ...logCtx, durationMs: result.durationMs }, 'database connection test succeeded');
      return result;
    } catch (err) {
      const safe =
        err instanceof DatabaseHostNotAllowedError ? { code: 'POLICY_BLOCKED', message: err.message } : describeConnectionError(err);
      const result = finish({ success: false, serverVersion: null, message: safe.message, errorCode: safe.code });
      // Only codes are logged: never the driver message, the password or a connection string.
      const driverCode = typeof (err as { code?: unknown })?.code === 'string' ? (err as { code: string }).code : undefined;
      this.#opts.log?.warn({ ...logCtx, errorCode: safe.code, driverCode, durationMs: result.durationMs }, 'database connection test failed');
      return result;
    } finally {
      if (closeTunnel) {
        this.#tunnels.delete(closeTunnel);
        closeTunnel();
      }
      this.#inFlight--;
    }
  }

  /** Ends any in-flight connection opened for `owner` (e.g. when its saved configuration is deleted). */
  async release(owner: string): Promise<void> {
    const clients = [...this.#active].filter(([, o]) => o === owner).map(([c]) => c);
    await Promise.all(clients.map((c) => this.#end(c)));
    for (const [close, o] of this.#tunnels) if (o === owner) this.#closeTunnel(close);
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.#active.keys()].map((c) => this.#end(c)));
    for (const close of [...this.#tunnels.keys()]) this.#closeTunnel(close);
  }

  get activeConnections(): number {
    return this.#active.size + this.#tunnels.size;
  }

  #closeTunnel(close: () => void): void {
    this.#tunnels.delete(close);
    close();
  }

  #addressBlockedMessage(): string {
    return this.#opts.policy.allowPrivateNetwork
      ? 'The host resolves to a reserved, link-local or cloud-metadata address'
      : 'The host resolves to a private network address (set DB_ALLOW_PRIVATE_NETWORK=true to permit)';
  }

  /** Resolves once and validates every address; we then connect to that IP, which defeats DNS rebinding. */
  async #resolveSafeAddress(host: string): Promise<string> {
    let addresses: string[];
    if (isIP(host) !== 0) {
      addresses = [host];
    } else {
      addresses = await withDeadline(this.#resolver(host), this.#opts.connectTimeoutMs, () => {});
    }
    if (addresses.length === 0) throw new SafeConnectionError('HOST_NOT_FOUND', 'The host name could not be resolved.');
    for (const address of addresses) {
      if (blockedAddressReason(address, this.#opts.policy.allowPrivateNetwork)) {
        throw new SafeConnectionError('POLICY_BLOCKED', this.#addressBlockedMessage());
      }
    }
    return addresses[0] as string;
  }

  async #connectAndQuery(target: PostgresTarget, address: string, owner: string | undefined, stream?: pg.ClientConfig['stream']): Promise<string> {
    const client = this.#clientFactory({
      ...(stream ? { stream } : {}),
      host: address,
      port: target.port,
      database: target.database,
      user: target.username,
      password: target.password,
      ssl: sslConfig(target.sslMode, normalizeHost(target.host)),
      connectionTimeoutMillis: this.#opts.connectTimeoutMs,
      query_timeout: this.#opts.queryTimeoutMs,
      statement_timeout: this.#opts.queryTimeoutMs,
      application_name: 'uatp-connection-test',
      keepAlive: false,
    });
    // An 'error' event after connect (e.g. server restart) must not crash the process.
    client.on?.('error', () => {});
    this.#active.set(client, owner);
    // Hard upper bound in case the driver timeouts do not fire (e.g. a stalled TLS handshake).
    const deadline = this.#opts.connectTimeoutMs + this.#opts.queryTimeoutMs + 1_000;
    try {
      return await withDeadline(
        (async () => {
          await client.connect();
          const res = await client.query("SELECT current_setting('server_version') AS version");
          const raw = String(res.rows[0]?.version ?? '').trim();
          // Keep only the numeric version: build strings reveal OS / compiler details.
          const short = /^\d+(\.\d+)*/.exec(raw)?.[0] ?? 'unknown';
          return `PostgreSQL ${short}`;
        })(),
        deadline,
        () => void this.#end(client),
      );
    } finally {
      await this.#end(client);
    }
  }

  async #end(client: PgClientLike): Promise<void> {
    if (!this.#active.delete(client)) return;
    try {
      await withDeadline(client.end(), 2_000, () => {});
    } catch {
      // Best effort: the socket is destroyed by the driver on end() regardless.
    }
  }
}
