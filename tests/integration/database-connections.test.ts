import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PublicDatabaseConnection } from '@uatp/core';
import { buildApp } from '../../apps/api/src/app.ts';
import { loadConfig } from '../../apps/api/src/config/env.ts';
import type { PgClientLike } from '../../apps/api/src/modules/database-connections/postgres-tester.ts';

const PASSWORD = 'Sup3r-S3cret-DB-Pa55';
const GOOD = { name: 'Lending UAT', host: 'db.uat.example.com', port: 5432, database: 'lending', username: 'qa_reader', password: PASSWORD, ssl: 'verify-full' };

/** Fake driver: accepts only PASSWORD, records every client so we can check they were closed. */
const clients: Array<{ config: pg.ClientConfig; ended: boolean }> = [];
function fakeFactory(config: pg.ClientConfig): PgClientLike {
  const entry = { config, ended: false };
  clients.push(entry);
  return {
    connect: async () => {
      if (config.password !== PASSWORD) throw Object.assign(new Error(`password authentication failed for user "${config.user}"`), { code: '28P01' });
    },
    query: async () => ({ rows: [{ version: '16.4' }] }),
    end: async () => {
      entry.ended = true;
    },
  };
}

let app: FastifyInstance;
let dataDir: string;
const logs: string[] = [];

async function build(extraEnv: Record<string, string> = {}, dir = dataDir): Promise<FastifyInstance> {
  const config = loadConfig({
    DATA_DIR: dir,
    WEB_DIST_DIR: join(dir, 'no-web'),
    LOG_LEVEL: 'info',
    DB_ALLOWED_HOSTS: '*.example.com',
    DB_ALLOW_PRIVATE_NETWORK: 'true',
    DB_CREDENTIALS_KEY: randomBytes(32).toString('base64'),
    ...extraEnv,
  });
  return buildApp(config, {
    logStream: { write: (msg: string) => void logs.push(msg) },
    pgClientFactory: fakeFactory,
    dbResolver: async () => ['10.20.30.40'],
  });
}

beforeAll(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'uatp-db-test-'));
  app = await build();
});

afterAll(async () => {
  await app.close();
  await rm(dataDir, { recursive: true, force: true });
});

describe('POST /api/database-connections/test', () => {
  it('reports success with version and duration, and closes the connection', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/database-connections/test', payload: GOOD });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ success: true, serverVersion: 'PostgreSQL 16.4', errorCode: null });
    expect(typeof res.json().durationMs).toBe('number');
    expect(clients.at(-1)).toMatchObject({ ended: true, config: { host: '10.20.30.40' } });
  });

  it('returns a safe message for bad credentials', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/database-connections/test', payload: { ...GOOD, password: 'wrong' } });
    expect(res.json()).toMatchObject({ success: false, errorCode: 'AUTH_FAILED', message: 'Authentication failed. Check the username and password.' });
    expect(res.body).not.toContain('qa_reader');
  });

  it('rejects hosts outside DB_ALLOWED_HOSTS with 403, before connecting', async () => {
    const before = clients.length;
    const res = await app.inject({ method: 'POST', url: '/api/database-connections/test', payload: { ...GOOD, host: 'evil.attacker.io' } });
    expect(res.statusCode).toBe(403);
    expect(clients.length).toBe(before);
  });

  it('validates input', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/database-connections/test', payload: { ...GOOD, host: 'postgres://u:p@db.example.com/x', port: 0 } });
    expect(res.statusCode).toBe(400);
    expect(res.json().details.map((d: { path: string }) => d.path).sort()).toEqual(['host', 'port']);
  });
});

describe('saved connections', () => {
  let saved: PublicDatabaseConnection;

  it('saves with the password encrypted at rest and never returned', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/database-connections', payload: GOOD });
    expect(res.statusCode).toBe(201);
    saved = res.json().connection;
    expect(saved).toMatchObject({ name: 'Lending UAT', type: 'postgresql', host: 'db.uat.example.com', sslMode: 'verify-full', status: 'CONNECTED' });
    expect(res.body).not.toContain(PASSWORD);
    expect(saved).not.toHaveProperty('password');
    expect(saved).not.toHaveProperty('credentials');

    const file = join(dataDir, 'database-connections.json');
    const raw = await readFile(file, 'utf8');
    expect(raw).not.toContain(PASSWORD);
    expect(JSON.parse(raw).connections[0].credentials).toMatchObject({ alg: 'aes-256-gcm' });
    expect((await stat(file)).mode & 0o777).toBe(0o600);
  });

  it('rejects duplicate names', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/database-connections', payload: { ...GOOD, name: 'lending uat' } });
    expect(res.statusCode).toBe(409);
  });

  it('lists and gets connections without secrets', async () => {
    const list = await app.inject({ method: 'GET', url: '/api/database-connections' });
    expect(list.json()).toHaveLength(1);
    const one = await app.inject({ method: 'GET', url: `/api/database-connections/${saved.id}` });
    expect(one.statusCode).toBe(200);
    for (const body of [list.body, one.body]) {
      expect(body).not.toContain(PASSWORD);
      expect(body).not.toMatch(/"(password|credentials|ct|iv|tag)"/);
    }
    expect((await app.inject({ method: 'GET', url: '/api/database-connections/not-a-uuid' })).statusCode).toBe(404);
  });

  it('re-tests a saved connection by decrypting the stored password', async () => {
    const res = await app.inject({ method: 'POST', url: `/api/database-connections/${saved.id}/test` });
    expect(res.statusCode).toBe(200);
    expect(res.json().test.success).toBe(true);
    expect(clients.at(-1)?.config.password).toBe(PASSWORD);
  });

  it('survives a restart with the same key, and refuses to decrypt with another', async () => {
    const key = randomBytes(32).toString('base64');
    const dir = await mkdtemp(join(tmpdir(), 'uatp-db-restart-'));
    const first = await build({ DB_CREDENTIALS_KEY: key }, dir);
    const created = (await first.inject({ method: 'POST', url: '/api/database-connections', payload: GOOD })).json().connection;
    await first.close();

    const second = await build({ DB_CREDENTIALS_KEY: key }, dir);
    expect((await second.inject({ method: 'POST', url: `/api/database-connections/${created.id}/test` })).json().test.success).toBe(true);
    await second.close();

    const wrongKey = await build({}, dir);
    const res = await wrongKey.inject({ method: 'POST', url: `/api/database-connections/${created.id}/test` });
    expect(res.statusCode).toBe(500);
    expect(res.json().error).toMatch(/could not be decrypted/);
    await wrongKey.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('deletes a connection', async () => {
    const res = await app.inject({ method: 'DELETE', url: `/api/database-connections/${saved.id}` });
    expect(res.statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: `/api/database-connections/${saved.id}` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/api/database-connections/${saved.id}` })).statusCode).toBe(404);
    expect(await readFile(join(dataDir, 'database-connections.json'), 'utf8')).not.toContain(saved.id);
  });

  it('never writes the password to logs', () => {
    expect(logs.join('\n')).not.toContain(PASSWORD);
    expect(logs.some((l) => l.includes('database connection test failed') && l.includes('AUTH_FAILED'))).toBe(true);
  });
});

describe('without DB_CREDENTIALS_KEY', () => {
  it('allows testing but refuses to save', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'uatp-db-nokey-'));
    const noKey = await build({ DB_CREDENTIALS_KEY: '' }, dir);
    expect((await noKey.inject({ method: 'POST', url: '/api/database-connections/test', payload: GOOD })).json().success).toBe(true);
    const res = await noKey.inject({ method: 'POST', url: '/api/database-connections', payload: GOOD });
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toMatch(/DB_CREDENTIALS_KEY/);
    await noKey.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('fails fast on a malformed key', async () => {
    await expect(build({ DB_CREDENTIALS_KEY: 'changeme' })).rejects.toThrow(/DB_CREDENTIALS_KEY/);
  });
});

describe('connections through an SSH jumpbox', () => {
  it('saves both passwords encrypted, pins the host key, and never returns either secret', async () => {
    const { startFakeJumpbox } = await import('../helpers/ssh-server.ts');
    const JUMP_PW = 'Jumpb0x-Secret-Pw';
    const box = await startFakeJumpbox({ username: 'jumpuser', password: JUMP_PW, forwardPort: 5432 });
    const dir = await mkdtemp(join(tmpdir(), 'uatp-db-ssh-'));
    const sshApp = await build({ DB_ALLOWED_HOSTS: '*.example.com,127.0.0.1' }, dir);
    const payload = { ...GOOD, name: 'Via jumpbox', host: 'db.internal.example.com', sshTunnel: { host: '127.0.0.1', port: box.port, username: 'jumpuser', password: JUMP_PW } };

    const test = await sshApp.inject({ method: 'POST', url: '/api/database-connections/test', payload });
    expect(test.json()).toMatchObject({ success: true, sshHostKeyFingerprint: box.fingerprint });

    const res = await sshApp.inject({ method: 'POST', url: '/api/database-connections', payload });
    expect(res.statusCode).toBe(201);
    const { connection } = res.json() as { connection: PublicDatabaseConnection };
    expect(connection.sshTunnel).toEqual({ host: '127.0.0.1', port: box.port, username: 'jumpuser', hostKeyFingerprint: box.fingerprint });

    const raw = await readFile(join(dir, 'database-connections.json'), 'utf8');
    for (const body of [res.body, raw, (await sshApp.inject({ method: 'GET', url: `/api/database-connections/${connection.id}` })).body]) {
      expect(body).not.toContain(JUMP_PW);
      expect(body).not.toContain(PASSWORD);
    }

    const retest = await sshApp.inject({ method: 'POST', url: `/api/database-connections/${connection.id}/test` });
    expect(retest.json().test.success).toBe(true);

    // Jumpbox outside the allowlist is refused before any connection.
    const blocked = await sshApp.inject({ method: 'POST', url: '/api/database-connections/test', payload: { ...payload, sshTunnel: { ...payload.sshTunnel, host: 'evil.io' } } });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().error).toMatch(/^Jumpbox:/);

    await sshApp.close();
    await box.close();
    await rm(dir, { recursive: true, force: true });
    expect(logs.join('\n')).not.toContain(JUMP_PW);
  });
});
