import type { PublicAppSettings, SettingsInput } from '../types';

export interface HeaderRow {
  key: string;
  value: string;
  secret: boolean;
  /** A secret value already stored on the server (never sent to the browser). */
  stored: boolean;
}

export interface EnvForm {
  name: string;
  baseUrl: string;
  headers: HeaderRow[];
  variables: Array<{ key: string; value: string }>;
}

export interface SettingsForm {
  a: EnvForm;
  b: EnvForm;
  ignoredPaths: string;
  compareHeaders: string;
  concurrency: number;
  timeoutMs: number;
  maxRedirects: number;
  writeAllowlist: string;
}

const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);

function envToForm(env: PublicAppSettings['environmentA']): EnvForm {
  return {
    name: env.name,
    baseUrl: env.baseUrl,
    headers: env.headers.map((h) => ({ key: h.key, value: h.value ?? '', secret: h.secret, stored: h.secret && h.hasValue })),
    variables: Object.entries(env.variables).map(([key, value]) => ({ key, value })),
  };
}

export function settingsToForm(s: PublicAppSettings): SettingsForm {
  return {
    a: envToForm(s.environmentA),
    b: envToForm(s.environmentB),
    ignoredPaths: s.comparison.ignoredPaths.join('\n'),
    compareHeaders: s.comparison.compareHeaders.join(', '),
    concurrency: s.execution.concurrency,
    timeoutMs: s.execution.timeoutMs,
    maxRedirects: s.execution.maxRedirects,
    writeAllowlist: s.execution.writeAllowlist.join('\n'),
  };
}

function envFromForm(f: EnvForm): SettingsInput['environmentA'] {
  return {
    name: f.name.trim(),
    baseUrl: f.baseUrl.trim(),
    // An empty secret field with a stored value means "keep the stored value" (sent as null).
    headers: f.headers
      .filter((h) => h.key.trim())
      .map((h) => ({ key: h.key.trim(), secret: h.secret, value: h.secret && h.stored && h.value === '' ? null : h.value })),
    variables: Object.fromEntries(f.variables.filter((v) => v.key.trim()).map((v) => [v.key.trim(), v.value])),
  };
}

export function formToSettings(f: SettingsForm): SettingsInput {
  return {
    environmentA: envFromForm(f.a),
    environmentB: envFromForm(f.b),
    comparison: {
      ignoredPaths: lines(f.ignoredPaths),
      compareHeaders: f.compareHeaders.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean),
    },
    execution: {
      concurrency: Number(f.concurrency),
      timeoutMs: Number(f.timeoutMs),
      maxRedirects: Number(f.maxRedirects),
      writeAllowlist: lines(f.writeAllowlist),
    },
  };
}
