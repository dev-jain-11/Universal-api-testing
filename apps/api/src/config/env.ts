import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { z } from 'zod';

const csv = z
  .string()
  .default('')
  .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean));
const bool = z
  .enum(['true', 'false', '1', '0', ''])
  .default('false')
  .transform((v) => v === 'true' || v === '1');

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Hostnames UATP may call. Supports `*.example.com`. Empty = nothing is reachable. */
  ALLOWED_HOSTS: csv,
  ALLOW_PRIVATE_NETWORK: bool,
  /** Extra hostnames the UI may be served under (DNS-rebinding protection). */
  TRUSTED_UI_HOSTS: csv,
  MAX_RESPONSE_BYTES: z.coerce.number().int().min(1024).default(5 * 1024 * 1024),
  MAX_COLLECTION_BYTES: z.coerce.number().int().min(1024).default(10 * 1024 * 1024),
  MAX_STORED_EXECUTIONS: z.coerce.number().int().min(1).max(500).default(25),
  DATA_DIR: z.string().default(resolve(repoRoot, 'data')),
  WEB_DIST_DIR: z.string().default(resolve(repoRoot, 'apps/web/dist')),
  DEFAULT_ENV_A_NAME: z.string().default('Environment A'),
  DEFAULT_ENV_A_URL: z.string().default('https://api-a.example.com'),
  DEFAULT_ENV_B_NAME: z.string().default('Environment B'),
  DEFAULT_ENV_B_URL: z.string().default('https://api-b.example.com'),
  DEFAULT_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(5),
  DEFAULT_TIMEOUT_MS: z.coerce.number().int().min(100).max(120_000).default(30_000),

  // ---- Data sources (database connections) ----
  /** 32 random bytes (base64 or hex) used to encrypt stored DB credentials. Saving is disabled when unset. */
  DB_CREDENTIALS_KEY: z.string().default(''),
  /** Database hostnames UATP may connect to. Supports `*.example.com`. Empty = no database is reachable. */
  DB_ALLOWED_HOSTS: csv,
  /** Databases usually live on private networks; this is separate from ALLOW_PRIVATE_NETWORK for HTTP. */
  DB_ALLOW_PRIVATE_NETWORK: bool,
  DB_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(10_000),
  DB_QUERY_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(5_000),
  /** Upper bound on simultaneous connection tests (each uses one short-lived connection). */
  DB_MAX_CONCURRENT_TESTS: z.coerce.number().int().min(1).max(20).default(3),
  MAX_DATABASE_CONNECTIONS: z.coerce.number().int().min(1).max(500).default(50),
});

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return parsed.data;
}
