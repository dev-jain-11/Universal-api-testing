import { z } from 'zod';
import { HTTP_METHODS } from './types.ts';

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
