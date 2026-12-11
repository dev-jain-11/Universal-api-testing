import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseHostNotAllowedError, PostgresConnectionTester, type PostgresTarget } from '../../apps/api/src/modules/database-connections/postgres-tester.ts';
import type { SshJumpTarget } from '../../apps/api/src/modules/database-connections/ssh-tunnel.ts';
import { startFakePostgres, type FakePostgres } from '../helpers/fake-postgres.ts';
import { startFakeJumpbox, type FakeJumpbox } from '../helpers/ssh-server.ts';

let pgServer: FakePostgres;
let jumpbox: FakeJumpbox;

beforeAll(async () => {
  pgServer = await startFakePostgres();
  jumpbox = await startFakeJumpbox({ username: 'jumpuser', password: 'Jump-Pa55', forwardPort: pgServer.port });
});

afterAll(async () => {
  await jumpbox.close();
  await pgServer.close();
});

const tester = (allowedHosts = ['127.0.0.1', 'db.internal.lan']) =>
  new PostgresConnectionTester({
    policy: { allowedHosts, allowPrivateNetwork: true },
    connectTimeoutMs: 3_000,
    queryTimeoutMs: 2_000,
    maxConcurrent: 3,
  });

const jump = (patch: Partial<SshJumpTarget> = {}): SshJumpTarget => ({
  host: '127.0.0.1',
  port: jumpbox.port,
  username: 'jumpuser',
  password: 'Jump-Pa55',
  hostKeyFingerprint: null,
  ...patch,
});

const target = (patch: Partial<PostgresTarget> = {}): PostgresTarget => ({
  host: 'db.internal.lan',
  port: pgServer.port,
  database: 'lending',
  username: 'qa',
  password: 'db-pw',
  sslMode: 'disable',
  sshTunnel: jump(),
  ...patch,
});

const settle = () => new Promise((r) => setTimeout(r, 150));

describe('PostgreSQL through an SSH jumpbox (real pg + real ssh2)', () => {
  it('logs in and queries through the tunnel, reports the host key, then closes everything', async () => {
    const t = tester();
    const result = await t.test(target());
    expect(result).toMatchObject({ success: true, serverVersion: 'PostgreSQL 16.4', sshHostKeyFingerprint: jumpbox.fingerprint });
    // The jumpbox (not UATP) resolved the internal database name.
    expect(jumpbox.forwards.at(-1)).toBe(`db.internal.lan:${pgServer.port}`);
    await settle();
    expect(t.activeConnections).toBe(0);
    expect(jumpbox.clients()).toBe(0);
    expect(pgServer.connections()).toBe(0);
  });

  it('accepts a matching pinned host key', async () => {
    const result = await tester().test(target({ sshTunnel: jump({ hostKeyFingerprint: jumpbox.fingerprint }) }));
    expect(result.success).toBe(true);
  });

  it('refuses a jumpbox whose host key changed', async () => {
    const result = await tester().test(target({ sshTunnel: jump({ hostKeyFingerprint: 'SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' }) }));
    expect(result).toMatchObject({ success: false, errorCode: 'SSH_HOST_KEY_MISMATCH' });
  });

  it('reports a wrong jumpbox password without leaking details', async () => {
    const result = await tester().test(target({ sshTunnel: jump({ password: 'nope' }) }));
    expect(result).toMatchObject({ success: false, errorCode: 'SSH_AUTH_FAILED' });
    expect(result.message).not.toContain('nope');
    await settle();
    expect(jumpbox.clients()).toBe(0);
  });

  it('reports when the jumpbox cannot forward to the database', async () => {
    const result = await tester().test(target({ port: 1 }));
    expect(result.success).toBe(false);
    expect(result.errorCode).toMatch(/^SSH_FORWARD_/);
  });

  it('maps database auth errors that arrive through the tunnel', async () => {
    const rejecting = await startFakePostgres({ rejectAuth: true });
    const box = await startFakeJumpbox({ username: 'jumpuser', password: 'Jump-Pa55', forwardPort: rejecting.port });
    const result = await tester().test(target({ port: rejecting.port, sshTunnel: jump({ port: box.port }) }));
    expect(result).toMatchObject({ success: false, errorCode: 'AUTH_FAILED' });
    await box.close();
    await rejecting.close();
  });

  it('supports jumpboxes that only offer keyboard-interactive password login', async () => {
    const box = await startFakeJumpbox({ username: 'jumpuser', password: 'Jump-Pa55', forwardPort: pgServer.port, keyboardInteractive: true });
    const result = await tester().test(target({ sshTunnel: jump({ port: box.port }) }));
    expect(result.success).toBe(true);
    await box.close();
  });

  it('times out on a jumpbox that never speaks SSH', async () => {
    const t = new PostgresConnectionTester({ policy: { allowedHosts: ['*'], allowPrivateNetwork: true }, connectTimeoutMs: 500, queryTimeoutMs: 500, maxConcurrent: 1 });
    // The fake Postgres port accepts TCP but never sends an SSH banner.
    const result = await t.test(target({ sshTunnel: jump({ port: pgServer.port }) }));
    expect(result).toMatchObject({ success: false });
    expect(result.errorCode).toMatch(/^SSH_/);
    expect(t.activeConnections).toBe(0);
  });
});

describe('jumpbox host policy', () => {
  const strict = new PostgresConnectionTester({
    policy: { allowedHosts: ['jump.example.com', '*.internal.lan', '10.0.0.5', '169.254.169.254'], allowPrivateNetwork: false },
    connectTimeoutMs: 1_000,
    queryTimeoutMs: 1_000,
    maxConcurrent: 1,
  });

  it('checks the jumpbox against DB_ALLOWED_HOSTS', () => {
    expect(() => strict.assertTargetAllowed({ host: 'db.internal.lan', sshTunnel: { host: 'evil.io' } })).toThrow(/Jumpbox: .*DB_ALLOWED_HOSTS/);
  });

  it('allows private database addresses behind a jumpbox, but never metadata addresses', () => {
    expect(() => strict.assertTargetAllowed({ host: '10.0.0.5', sshTunnel: { host: 'jump.example.com' } })).not.toThrow();
    expect(() => strict.assertTargetAllowed({ host: '10.0.0.5', sshTunnel: null })).toThrow(DatabaseHostNotAllowedError);
    expect(() => strict.assertTargetAllowed({ host: '169.254.169.254', sshTunnel: { host: 'jump.example.com' } })).toThrow(DatabaseHostNotAllowedError);
  });
});
