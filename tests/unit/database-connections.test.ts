import { randomBytes } from 'node:crypto';
import { createServer, type Server, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { databaseConnectionInputSchema } from '@uatp/core';
import { parseSecretKey, SecretBox, SecretDecryptError, SecretKeyError } from '@uatp/security';
import {
  ConnectionTestBusyError,
  DatabaseHostNotAllowedError,
  describeConnectionError,
  PostgresConnectionTester,
  type PgClientLike,
  type PostgresTarget,
} from '../../apps/api/src/modules/database-connections/postgres-tester.ts';
import type pg from 'pg';

describe('SecretBox (AES-256-GCM)', () => {
  const box = new SecretBox(randomBytes(32));

  it('round-trips and uses a fresh IV every time', () => {
    const a = box.encrypt('s3cr3t-pa$$', 'id-1');
    const b = box.encrypt('s3cr3t-pa$$', 'id-1');
    expect(a.ct).not.toBe(b.ct);
    expect(JSON.stringify(a)).not.toContain('s3cr3t');
    expect(box.decrypt(a, 'id-1')).toBe('s3cr3t-pa$$');
  });

  it('rejects tampered ciphertext, a different record id, or the wrong key', () => {
    const enc = box.encrypt('password', 'id-1');
    const flipped = Buffer.from(enc.ct, 'base64');
    flipped[0] = (flipped[0] ?? 0) ^ 1;
    expect(() => box.decrypt({ ...enc, ct: flipped.toString('base64') }, 'id-1')).toThrow(SecretDecryptError);
    expect(() => box.decrypt(enc, 'id-2')).toThrow(SecretDecryptError);
    expect(() => new SecretBox(randomBytes(32)).decrypt(enc, 'id-1')).toThrow(SecretDecryptError);
  });

  it('parses base64 and hex keys and rejects weak ones', () => {
    const key = randomBytes(32);
    expect(parseSecretKey(key.toString('base64')).equals(key)).toBe(true);
    expect(parseSecretKey(key.toString('hex')).equals(key)).toBe(true);
    expect(() => parseSecretKey('changeme')).toThrow(SecretKeyError);
    expect(() => parseSecretKey(randomBytes(16).toString('base64'))).toThrow(SecretKeyError);
  });
});

describe('database connection input validation', () => {
  const valid = { name: 'Lending UAT', host: 'db.example.com', port: 5432, database: 'lending', username: 'qa_user', password: 'x' };

  it('applies defaults', () => {
    expect(databaseConnectionInputSchema.parse(valid)).toMatchObject({ type: 'postgresql', ssl: 'verify-full', port: 5432 });
  });

  it.each([
    ['host with scheme', { host: 'postgres://db.example.com' }],
    ['host with credentials', { host: 'user:pw@db.example.com' }],
    ['host with port', { host: 'db.example.com:5432' }],
    ['host with path', { host: 'db.example.com/x' }],
    ['port out of range', { port: 70000 }],
    ['database with quote', { database: "lending'; drop" }],
    ['username with space', { username: 'qa user' }],
    ['empty password', { password: '' }],
    ['unknown ssl mode', { ssl: 'prefer' }],
  ])('rejects %s', (_label, patch) => {
    expect(databaseConnectionInputSchema.safeParse({ ...valid, ...patch }).success).toBe(false);
  });

  it('accepts IPv4/IPv6 literals and user@server names', () => {
    expect(databaseConnectionInputSchema.safeParse({ ...valid, host: '10.0.0.5' }).success).toBe(true);
    expect(databaseConnectionInputSchema.safeParse({ ...valid, host: '::1' }).success).toBe(true);
    expect(databaseConnectionInputSchema.safeParse({ ...valid, username: 'qa@myserver' }).success).toBe(true);
  });
});

describe('describeConnectionError', () => {
  it.each([
    [{ code: '28P01', message: 'password authentication failed for user "qa"' }, 'AUTH_FAILED'],
    [{ code: '28000', message: 'no pg_hba.conf entry for host "10.1.2.3", user "qa", database "x", SSL off' }, 'AUTH_REJECTED'],
    [{ code: '3D000', message: 'database "x" does not exist' }, 'DATABASE_NOT_FOUND'],
    [{ code: 'ECONNREFUSED', message: 'connect ECONNREFUSED 10.1.2.3:5432' }, 'CONNECTION_REFUSED'],
    [{ code: 'ENOTFOUND' }, 'HOST_NOT_FOUND'],
    [{ code: 'SELF_SIGNED_CERT_IN_CHAIN' }, 'SSL_VERIFY_FAILED'],
    [{ message: 'The server does not support SSL connections' }, 'SSL_NOT_SUPPORTED'],
    [{ message: 'Connection terminated due to connection timeout' }, 'TIMEOUT'],
    [{ message: 'something odd at 10.9.8.7' }, 'CONNECTION_FAILED'],
  ])('maps %o to %s without echoing raw details', (err, code) => {
    const out = describeConnectionError(err);
    expect(out.code).toBe(code);
    expect(out.message).not.toMatch(/10\.\d|pg_hba\.conf entry|"qa"/);
  });
});

interface FakeBehaviour {
  connect?: () => Promise<unknown>;
  version?: string;
}

function fakeDriver(behaviour: FakeBehaviour = {}) {
  const configs: pg.ClientConfig[] = [];
  let open = 0;
  let ended = 0;
  const factory = (config: pg.ClientConfig): PgClientLike => {
    configs.push(config);
    open++;
    return {
      connect: behaviour.connect ?? (async () => undefined),
      query: async () => ({ rows: [{ version: behaviour.version ?? '16.4 (Debian 16.4-1.pgdg120+1)' }] }),
      end: async () => {
        ended++;
        open--;
      },
    };
  };
  return { factory, configs, stats: () => ({ open, ended }) };
}

const target = (patch: Partial<PostgresTarget> = {}): PostgresTarget => ({
  host: 'db.example.com',
  port: 5432,
  database: 'lending',
  username: 'qa',
  password: 'pw',
  sslMode: 'verify-full',
  sshTunnel: null,
  ...patch,
});

function makeTester(opts: { driver?: ReturnType<typeof fakeDriver>; resolve?: string[]; allowPrivate?: boolean; allowedHosts?: string[]; maxConcurrent?: number; connectTimeoutMs?: number } = {}) {
  return new PostgresConnectionTester({
    policy: { allowedHosts: opts.allowedHosts ?? ['db.example.com', '127.0.0.1'], allowPrivateNetwork: opts.allowPrivate ?? true },
    connectTimeoutMs: opts.connectTimeoutMs ?? 2_000,
    queryTimeoutMs: 1_000,
    maxConcurrent: opts.maxConcurrent ?? 3,
    ...(opts.driver ? { clientFactory: opts.driver.factory } : {}),
    resolver: async () => opts.resolve ?? ['10.0.0.5'],
  });
}

describe('PostgresConnectionTester', () => {
  it('connects to the resolved IP, verifies TLS against the hostname, and always closes the client', async () => {
    const driver = fakeDriver();
    const result = await makeTester({ driver }).test(target());
    expect(result).toMatchObject({ success: true, serverVersion: 'PostgreSQL 16.4', errorCode: null });
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
    expect(driver.configs[0]).toMatchObject({ host: '10.0.0.5', ssl: { rejectUnauthorized: true, servername: 'db.example.com' }, connectionTimeoutMillis: 2_000 });
    expect(driver.stats()).toEqual({ open: 0, ended: 1 });
  });

  it('maps ssl modes', async () => {
    const driver = fakeDriver();
    const tester = makeTester({ driver });
    await tester.test(target({ sslMode: 'require' }));
    await tester.test(target({ sslMode: 'disable' }));
    expect(driver.configs.map((c) => c.ssl)).toEqual([{ rejectUnauthorized: false }, false]);
  });

  it('closes the client and returns a safe message when authentication fails', async () => {
    const driver = fakeDriver({ connect: async () => Promise.reject(Object.assign(new Error('password authentication failed for user "qa"'), { code: '28P01' })) });
    const result = await makeTester({ driver }).test(target());
    expect(result).toMatchObject({ success: false, errorCode: 'AUTH_FAILED', serverVersion: null });
    expect(result.message).not.toContain('"qa"');
    expect(driver.stats().open).toBe(0);
  });

  it('blocks hosts outside DB_ALLOWED_HOSTS and private resolutions when not permitted', async () => {
    const tester = makeTester({ allowPrivate: false });
    expect(() => tester.assertHostAllowed('other.example.com')).toThrow(DatabaseHostNotAllowedError);
    expect(() => tester.assertHostAllowed('metadata.google.internal')).toThrow(DatabaseHostNotAllowedError);
    const driver = fakeDriver();
    const result = await makeTester({ driver, allowPrivate: false, resolve: ['10.0.0.5'] }).test(target());
    expect(result).toMatchObject({ success: false, errorCode: 'POLICY_BLOCKED' });
    expect(driver.configs).toHaveLength(0);
  });

  it('always blocks cloud metadata addresses, even with private networks allowed', async () => {
    const result = await makeTester({ driver: fakeDriver(), resolve: ['169.254.169.254'] }).test(target());
    expect(result.errorCode).toBe('POLICY_BLOCKED');
  });

  it('caps concurrent tests', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const tester = makeTester({ driver: fakeDriver({ connect: () => gate }), maxConcurrent: 1 });
    const first = tester.test(target());
    await expect(tester.test(target())).rejects.toBeInstanceOf(ConnectionTestBusyError);
    release();
    expect((await first).success).toBe(true);
  });

  it('enforces an overall deadline and closes a hung connection', async () => {
    const driver = fakeDriver({ connect: () => new Promise(() => {}) });
    const tester = new PostgresConnectionTester({
      policy: { allowedHosts: ['db.example.com'], allowPrivateNetwork: true },
      connectTimeoutMs: 500,
      queryTimeoutMs: 500,
      maxConcurrent: 1,
      clientFactory: driver.factory,
      resolver: async () => ['10.0.0.5'],
    });
    const result = await tester.test(target());
    expect(result).toMatchObject({ success: false, errorCode: 'TIMEOUT' });
    expect(driver.stats().open).toBe(0);
    expect(tester.activeConnections).toBe(0);
  });

  it('release() ends in-flight connections for a deleted configuration', async () => {
    const driver = fakeDriver({ connect: () => new Promise(() => {}) });
    const tester = makeTester({ driver });
    const pending = tester.test(target(), 'conn-1');
    await new Promise((r) => setTimeout(r, 10));
    expect(tester.activeConnections).toBe(1);
    await tester.release('conn-1');
    expect(tester.activeConnections).toBe(0);
    expect(driver.stats().ended).toBe(1);
    void pending;
  });

  describe('with the real pg driver', () => {
    const real = (connectTimeoutMs = 1_500) =>
      new PostgresConnectionTester({
        policy: { allowedHosts: ['127.0.0.1'], allowPrivateNetwork: true },
        connectTimeoutMs,
        queryTimeoutMs: 1_000,
        maxConcurrent: 2,
      });

    async function listen(onConnection: (socket: Socket) => void): Promise<{ server: Server; port: number }> {
      const server = createServer(onConnection);
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
      return { server, port: (server.address() as AddressInfo).port };
    }

    it('reports a refused connection', async () => {
      const { server, port } = await listen(() => {});
      await new Promise<void>((r) => server.close(() => r()));
      const result = await real().test(target({ host: '127.0.0.1', port, sslMode: 'disable' }));
      expect(result).toMatchObject({ success: false, errorCode: 'CONNECTION_REFUSED' });
    });

    it('times out on a server that never answers, and closes the socket', async () => {
      const sockets = new Set<Socket>();
      const { server, port } = await listen((s) => {
        s.resume(); // consume input so 'close' fires when the client disconnects
        sockets.add(s);
        s.on('close', () => sockets.delete(s));
      });
      const tester = real(500);
      const result = await tester.test(target({ host: '127.0.0.1', port, sslMode: 'disable' }));
      expect(result).toMatchObject({ success: false, errorCode: 'TIMEOUT' });
      await new Promise((r) => setTimeout(r, 50));
      expect(sockets.size).toBe(0);
      expect(tester.activeConnections).toBe(0);
      await new Promise<void>((r) => server.close(() => r()));
    });

    it('reports a server without SSL support', async () => {
      // Answer the SSLRequest with 'N' (SSL not supported).
      const { server, port } = await listen((s) => s.once('data', () => s.write('N')));
      const result = await real().test(target({ host: '127.0.0.1', port, sslMode: 'require' }));
      expect(result).toMatchObject({ success: false, errorCode: 'SSL_NOT_SUPPORTED' });
      server.close();
    });
  });
});
