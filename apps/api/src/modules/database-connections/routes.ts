import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { databaseConnectionInputSchema, type DatabaseConnectionInput } from '@uatp/core';
import { SecretDecryptError } from '@uatp/security';
import { HttpError, parseOrThrow } from '../../http.ts';
import type { DatabaseConnectionStore } from './connection-store.ts';
import { ConnectionTestBusyError, DatabaseHostNotAllowedError, type PostgresConnectionTester, type PostgresTarget } from './postgres-tester.ts';

const idParamsSchema = z.object({ id: z.uuid() });

function toTarget(input: DatabaseConnectionInput): PostgresTarget {
  return {
    host: input.host,
    port: input.port,
    database: input.database,
    username: input.username,
    password: input.password,
    sslMode: input.ssl,
    sshTunnel: input.sshTunnel ? { ...input.sshTunnel, hostKeyFingerprint: null } : null,
  };
}

/** Maps tester / store errors to the API's `{ error }` convention without leaking internals. */
function translate(err: unknown): never {
  if (err instanceof DatabaseHostNotAllowedError) throw new HttpError(403, err.message);
  if (err instanceof ConnectionTestBusyError) throw new HttpError(429, err.message);
  if (err instanceof SecretDecryptError) throw new HttpError(500, 'Stored credentials could not be decrypted. Was DB_CREDENTIALS_KEY changed? Delete and re-create this connection.');
  throw err;
}

export function registerDatabaseConnectionRoutes(app: FastifyInstance, store: DatabaseConnectionStore, tester: PostgresConnectionTester): void {
  const parseId = (params: unknown): string => {
    const parsed = idParamsSchema.safeParse(params);
    if (!parsed.success) throw new HttpError(404, 'Database connection not found');
    return parsed.data.id;
  };

  /** Test unsaved connection details with a temporary connection that is always closed. */
  app.post('/api/database-connections/test', async (req) => {
    const input = parseOrThrow(databaseConnectionInputSchema, req.body);
    try {
      tester.assertTargetAllowed(input);
      return await tester.test(toTarget(input));
    } catch (err) {
      return translate(err);
    }
  });

  /** Validate, test once, then save with the password encrypted. The test outcome is stored as the status. */
  app.post('/api/database-connections', async (req, reply) => {
    const input = parseOrThrow(databaseConnectionInputSchema, req.body);
    try {
      tester.assertTargetAllowed(input);
      store.assertCanCreate(input.name); // fail before opening a connection
      const test = await tester.test(toTarget(input));
      const connection = await store.create(input, test);
      return reply.code(201).send({ connection, test });
    } catch (err) {
      return translate(err);
    }
  });

  app.get('/api/database-connections', async () => store.list());

  app.get('/api/database-connections/:id', async (req) => {
    const connection = store.get(parseId(req.params));
    if (!connection) throw new HttpError(404, 'Database connection not found');
    return connection;
  });

  /** Re-test a saved connection (decrypts the password in memory only) and update its status. */
  app.post('/api/database-connections/:id/test', async (req) => {
    const id = parseId(req.params);
    try {
      const target = store.getTarget(id);
      if (!target) throw new HttpError(404, 'Database connection not found');
      const test = await tester.test(target, id);
      const connection = await store.recordTest(id, test);
      if (!connection) throw new HttpError(404, 'Database connection not found');
      return { connection, test };
    } catch (err) {
      return translate(err);
    }
  });

  app.delete('/api/database-connections/:id', async (req, reply) => {
    const id = parseId(req.params);
    const deleted = await store.delete(id);
    if (!deleted) throw new HttpError(404, 'Database connection not found');
    await tester.release(id);
    return reply.code(204).send();
  });
}
