import { z } from 'zod';
import { DATABASE_SSL_MODES, HTTP_METHODS } from './types.ts';

const MAX_TEXT = 1_000_000;

export const keyValueSchema = z.object({
  key: z.string().max(512),
  value: z.string().max(16_384),
  enabled: z.boolean().optional(),
});

export const requestBodySchema = z.object({
  mode: z.enum(['none', 'json', 'text', 'urlencoded']),
  content: z.string().max(MAX_TEXT),
});

export const apiRequestSpecSchema = z.object({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(512),
  method: z.enum(HTTP_METHODS),
  path: z.string().max(8192),
  query: z.array(keyValueSchema).max(200).default([]),
  headers: z.array(keyValueSchema).max(200).default([]),
  body: requestBodySchema.default({ mode: 'none', content: '' }),
  folder: z.array(z.string().max(512)).max(50).optional(),
  variables: z.record(z.string().max(512), z.string().max(16_384)).optional(),
});

const headerNameSchema = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/, 'Invalid header name');

export const environmentHeaderInputSchema = z.object({
  key: headerNameSchema,
  /** Omit or send null for a secret header to keep the stored value. */
  value: z.string().max(16_384).nullable().optional(),
  secret: z.boolean().default(false),
});

export const environmentInputSchema = z.object({
  name: z.string().trim().min(1).max(64),
  baseUrl: z.string().trim().max(2048).pipe(z.url({ protocol: /^https?$/ })),
  headers: z.array(environmentHeaderInputSchema).max(50).default([]),
  variables: z.record(z.string().max(256), z.string().max(16_384)).default({}),
});

export const comparisonSettingsSchema = z.object({
  ignoredPaths: z.array(z.string().trim().min(1).max(512)).max(200),
  compareHeaders: z.array(z.string().trim().toLowerCase().min(1).max(256)).max(50),
});

export const executionSettingsSchema = z.object({
  concurrency: z.number().int().min(1).max(20),
  timeoutMs: z.number().int().min(100).max(120_000),
  maxRedirects: z.number().int().min(0).max(5),
  writeAllowlist: z.array(z.string().trim().min(1).max(512)).max(100),
});

export const settingsInputSchema = z.object({
  environmentA: environmentInputSchema,
  environmentB: environmentInputSchema,
  comparison: comparisonSettingsSchema,
  execution: executionSettingsSchema,
});
export type SettingsInput = z.infer<typeof settingsInputSchema>;

export const executionRequestSchema = z.object({
  requests: z.array(apiRequestSpecSchema).min(1).max(500),
  /** Extra variables shared by both environments (lowest priority after request vars). */
  variables: z.record(z.string().max(256), z.string().max(16_384)).default({}),
  /** Request ids of write requests explicitly approved by the user for this run. */
  approvedWriteRequestIds: z.array(z.string().max(128)).default([]),
  overrides: z
    .object({
      concurrency: z.number().int().min(1).max(20).optional(),
      timeoutMs: z.number().int().min(100).max(120_000).optional(),
      ignoredPaths: z.array(z.string().trim().min(1).max(512)).max(200).optional(),
    })
    .default({}),
});
export type ExecutionRequestInput = z.infer<typeof executionRequestSchema>;

// ---- Data sources (database connections) ----

/** Hostname (RFC 1123 labels), IPv4 literal or bracket-less IPv6 literal. No paths, ports, credentials or spaces. */
const HOSTNAME_RE = /^(?=.{1,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.?$/;
const IPV6_RE = /^[0-9A-Fa-f:.]{2,45}$/;
/** PostgreSQL identifiers are limited to 63 bytes; allow the characters real deployments use. */
const PG_DATABASE_RE = /^[A-Za-z0-9_][A-Za-z0-9_$.-]{0,62}$/;
/** Also allows `@` for managed services that use `user@server` login names. */
const PG_USER_RE = /^[A-Za-z0-9_][A-Za-z0-9_$.@-]{0,62}$/;

const hostSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, 'Host is required')
  .refine((h) => HOSTNAME_RE.test(h) || (h.includes(':') && IPV6_RE.test(h)), 'Enter a hostname or IP address only (no scheme, port or path)');

/** SSH jumpbox (bastion). Password authentication only for now. */
export const sshTunnelInputSchema = z.object({
  host: hostSchema,
  port: z.coerce.number().int('Port must be a whole number').min(1).max(65535).default(22),
  username: z.string().trim().regex(/^[A-Za-z0-9_][A-Za-z0-9_.@-]{0,63}$/, 'Invalid SSH username'),
  password: z.string().min(1, 'Jumpbox password is required').max(1024),
});
export type SshTunnelInput = z.infer<typeof sshTunnelInputSchema>;

export const databaseConnectionInputSchema = z.object({
  name: z.string().trim().min(1, 'Connection name is required').max(64),
  type: z.literal('postgresql').default('postgresql'),
  /** With a jumpbox, this is the database host as seen from the jumpbox. */
  host: hostSchema,
  port: z.coerce.number().int('Port must be a whole number').min(1).max(65535).default(5432),
  database: z.string().trim().regex(PG_DATABASE_RE, 'Invalid database name (letters, digits, _ $ . -; max 63)'),
  username: z.string().trim().regex(PG_USER_RE, 'Invalid username (letters, digits, _ $ . @ -; max 63)'),
  password: z.string().min(1, 'Password is required').max(1024),
  ssl: z.enum(DATABASE_SSL_MODES).default('verify-full'),
  sshTunnel: sshTunnelInputSchema.nullable().default(null),
});
export type DatabaseConnectionInput = z.infer<typeof databaseConnectionInputSchema>;
