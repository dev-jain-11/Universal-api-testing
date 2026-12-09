import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  settingsInputSchema,
  type AppSettings,
  type EnvironmentConfig,
  type PublicAppSettings,
  type PublicEnvironmentConfig,
  type SettingsInput,
} from '@uatp/core';
import { assertUrlAllowed, type NetworkPolicy } from '@uatp/security';
import { parsePattern } from '@uatp/comparison-engine';
import type { AppConfig } from '../../config/env.ts';

export class SettingsValidationError extends Error {
  override name = 'SettingsValidationError';
}

const DEFAULT_IGNORED_PATHS = ['**.timestamp', '**.requestId', '**.traceId'];

function defaults(config: AppConfig): AppSettings {
  const env = (name: string, baseUrl: string): EnvironmentConfig => ({ name, baseUrl, headers: [], variables: {} });
  return {
    environmentA: env(config.DEFAULT_ENV_A_NAME, config.DEFAULT_ENV_A_URL),
    environmentB: env(config.DEFAULT_ENV_B_NAME, config.DEFAULT_ENV_B_URL),
    comparison: { ignoredPaths: DEFAULT_IGNORED_PATHS, compareHeaders: ['content-type'] },
    execution: { concurrency: config.DEFAULT_CONCURRENCY, timeoutMs: config.DEFAULT_TIMEOUT_MS, maxRedirects: 0, writeAllowlist: [] },
  };
}

function toPublicEnv(env: EnvironmentConfig): PublicEnvironmentConfig {
  return {
    ...env,
    headers: env.headers.map((h) => ({ key: h.key, secret: h.secret, value: h.secret ? null : h.value, hasValue: h.value.length > 0 })),
  };
}

/**
 * Persists environment and comparison settings to `DATA_DIR/settings.json` (mode 0600).
 * Secret header values are write-only: they are never returned by `getPublic()`.
 */
export class SettingsStore {
  readonly #file: string;
  readonly #config: AppConfig;
  readonly #policy: NetworkPolicy;
  #settings: AppSettings;

  constructor(config: AppConfig, policy: NetworkPolicy) {
    this.#config = config;
    this.#policy = policy;
    this.#file = join(config.DATA_DIR, 'settings.json');
    this.#settings = defaults(config);
  }

  async load(): Promise<void> {
    try {
      const raw = JSON.parse(await readFile(this.#file, 'utf8')) as unknown;
      const parsed = settingsInputSchema.safeParse(raw);
      if (parsed.success) this.#settings = this.#merge(parsed.data, defaults(this.#config));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
  }

  get(): AppSettings {
    return structuredClone(this.#settings);
  }

  getPublic(): PublicAppSettings {
    const s = this.#settings;
    return { ...structuredClone(s), environmentA: toPublicEnv(s.environmentA), environmentB: toPublicEnv(s.environmentB) };
  }

  async update(input: SettingsInput): Promise<PublicAppSettings> {
    const next = this.#merge(input, this.#settings);
    for (const env of [next.environmentA, next.environmentB]) {
      try {
        assertUrlAllowed(env.baseUrl, this.#policy);
      } catch (err) {
        throw new SettingsValidationError(`${env.name}: ${(err as Error).message}`);
      }
    }
    for (const pattern of next.comparison.ignoredPaths) {
      try {
        parsePattern(pattern);
      } catch (err) {
        throw new SettingsValidationError((err as Error).message);
      }
    }
    this.#settings = next;
    await this.#persist();
    return this.getPublic();
  }

  /** Applies input over `previous`, keeping stored secret values when the client omits them. */
  #merge(input: SettingsInput, previous: AppSettings): AppSettings {
    const mergeEnv = (env: SettingsInput['environmentA'], prev: EnvironmentConfig): EnvironmentConfig => ({
      name: env.name,
      baseUrl: env.baseUrl.replace(/\/+$/, ''),
      variables: env.variables,
      headers: env.headers.map((h) => {
        const kept = prev.headers.find((p) => p.key.toLowerCase() === h.key.toLowerCase());
        const value = h.value ?? (h.secret && kept ? kept.value : '');
        return { key: h.key, value, secret: h.secret };
      }),
    });
    return {
      environmentA: mergeEnv(input.environmentA, previous.environmentA),
      environmentB: mergeEnv(input.environmentB, previous.environmentB),
      comparison: input.comparison,
      execution: input.execution,
    };
  }

  async #persist(): Promise<void> {
    await mkdir(this.#config.DATA_DIR, { recursive: true });
    const tmp = `${this.#file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(this.#settings, null, 2), { mode: 0o600 });
    await rename(tmp, this.#file);
    await chmod(this.#file, 0o600);
  }
}
