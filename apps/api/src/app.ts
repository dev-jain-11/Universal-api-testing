import { existsSync } from 'node:fs';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { HttpExecutor } from '@uatp/request-engine';
import { LOG_REDACT_PATHS, maskString, parseSecretKey, SecretBox, type NetworkPolicy } from '@uatp/security';
import type { AppConfig } from './config/env.ts';
import { HttpError } from './http.ts';
import { registerCollectionRoutes } from './modules/collections/routes.ts';
import { DatabaseConnectionStore } from './modules/database-connections/connection-store.ts';
import { PostgresConnectionTester, type PgClientFactory } from './modules/database-connections/postgres-tester.ts';
import { registerDatabaseConnectionRoutes } from './modules/database-connections/routes.ts';
import { registerEnvironmentRoutes } from './modules/environments/routes.ts';
import { SettingsStore, SettingsValidationError } from './modules/environments/settings-store.ts';
import { ExecutionService, WriteApprovalRequiredError } from './modules/executions/execution-service.ts';
import { ExecutionStore } from './modules/executions/execution-store.ts';
import { registerExecutionRoutes } from './modules/executions/routes.ts';
import { registerReportRoutes } from './modules/reports/routes.ts';
import { registerRequestRoutes } from './modules/requests/routes.ts';

const LOCAL_UI_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export interface BuildOptions {
  /** Disable logging entirely (tests). */
  logger?: false;
  /** Custom log destination (tests). */
  logStream?: { write(msg: string): void };
  /** Replace the PostgreSQL driver (tests). */
  pgClientFactory?: PgClientFactory;
  /** Replace DNS resolution for database hosts (tests). */
  dbResolver?: (hostname: string) => Promise<string[]>;
}

export async function buildApp(config: AppConfig, options: BuildOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger ?? {
      level: config.LOG_LEVEL,
      ...(options.logStream ? { stream: options.logStream } : {}),
      redact: { paths: LOG_REDACT_PATHS, censor: '***' },
      serializers: {
        req: (req: { method: string; url: string }) => ({ method: req.method, url: maskString(req.url) }),
      },
    },
    bodyLimit: 2 * 1024 * 1024,
  });

  const policy: NetworkPolicy = { allowedHosts: config.ALLOWED_HOSTS, allowPrivateNetwork: config.ALLOW_PRIVATE_NETWORK };
  if (policy.allowedHosts.length === 0) app.log.warn('ALLOWED_HOSTS is empty: every outbound request will be blocked');

  const settings = new SettingsStore(config, policy);
  await settings.load();
  const executor = new HttpExecutor({ policy, maxResponseBytes: config.MAX_RESPONSE_BYTES });
  const store = new ExecutionStore(config.MAX_STORED_EXECUTIONS);
  const executions = new ExecutionService({ settings, store, executor, log: app.log });
  app.addHook('onClose', async () => executor.close());

  // Data sources: fail fast on a malformed key; with no key, testing works but saving is disabled.
  const secretBox = config.DB_CREDENTIALS_KEY ? new SecretBox(parseSecretKey(config.DB_CREDENTIALS_KEY)) : null;
  if (!secretBox) app.log.warn('DB_CREDENTIALS_KEY is not set: database connections can be tested but not saved');
  if (config.DB_ALLOWED_HOSTS.length === 0) app.log.warn('DB_ALLOWED_HOSTS is empty: every database connection will be blocked');
  const dbConnections = new DatabaseConnectionStore({ dataDir: config.DATA_DIR, secretBox, maxConnections: config.MAX_DATABASE_CONNECTIONS, log: app.log });
  await dbConnections.load();
  const dbTester = new PostgresConnectionTester({
    policy: { allowedHosts: config.DB_ALLOWED_HOSTS, allowPrivateNetwork: config.DB_ALLOW_PRIVATE_NETWORK },
    connectTimeoutMs: config.DB_CONNECT_TIMEOUT_MS,
    queryTimeoutMs: config.DB_QUERY_TIMEOUT_MS,
    maxConcurrent: config.DB_MAX_CONCURRENT_TESTS,
    log: app.log,
    ...(options.pgClientFactory ? { clientFactory: options.pgClientFactory } : {}),
    ...(options.dbResolver ? { resolver: options.dbResolver } : {}),
  });
  app.addHook('onClose', async () => dbTester.closeAll());

  // DNS-rebinding protection: only answer for local / explicitly trusted hostnames.
  const trusted = new Set([...LOCAL_UI_HOSTS, ...config.TRUSTED_UI_HOSTS.map((h) => h.toLowerCase())]);
  app.addHook('onRequest', async (req, reply) => {
    const host = (req.hostname || '').toLowerCase();
    if (!trusted.has(host)) return reply.code(403).send({ error: 'Untrusted Host header' });
  });
  app.addHook('onSend', async (_req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'DENY');
    reply.header('referrer-policy', 'no-referrer');
  });

  app.setErrorHandler((err: unknown, req, reply) => {
    if (err instanceof HttpError) return reply.code(err.statusCode).send({ error: err.message, details: err.details });
    if (err instanceof SettingsValidationError) return reply.code(400).send({ error: err.message });
    if (err instanceof WriteApprovalRequiredError) return reply.code(422).send({ error: err.message, issues: err.issues });
    const e = err as { statusCode?: number; message?: string };
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: e.message });
    req.log.error({ err: maskString(String(e.message)) }, 'unhandled error');
    return reply.code(500).send({ error: 'Internal server error' });
  });

  app.get('/api/health', async () => ({ status: 'ok' }));
  registerEnvironmentRoutes(app, settings);
  registerCollectionRoutes(app, config.MAX_COLLECTION_BYTES);
  registerExecutionRoutes(app, executions, store);
  registerRequestRoutes(app, executions);
  registerReportRoutes(app, store);
  registerDatabaseConnectionRoutes(app, dbConnections, dbTester);

  if (existsSync(config.WEB_DIST_DIR)) {
    await app.register(fastifyStatic, { root: config.WEB_DIST_DIR, wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/')) return reply.sendFile('index.html');
      return reply.code(404).send({ error: 'Not found' });
    });
  }
  return app;
}
