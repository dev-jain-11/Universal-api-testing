import { randomInt, randomUUID } from 'node:crypto';

const VARIABLE_RE = /\{\{\s*([^{}]+?)\s*\}\}/g;

export type Variables = Readonly<Record<string, string>>;

/** Merges variable scopes; later scopes take precedence. */
export function mergeVariables(...scopes: Array<Variables | undefined>): Record<string, string> {
  return Object.assign({}, ...scopes.filter(Boolean));
}

/**
 * Replaces `{{name}}` placeholders. Unknown names are left untouched so callers can report them.
 * `encode` is applied to substituted values only (e.g. `encodeURIComponent` for URL-encoded bodies).
 */
export function resolveTemplate(template: string, vars: Variables, encode?: (value: string) => string): string {
  let current = template;
  // Values may reference other variables; resolve a bounded number of passes to avoid cycles.
  for (let pass = 0; pass < 5; pass++) {
    let changed = false;
    current = current.replace(VARIABLE_RE, (match, name: string) => {
      const value = vars[name];
      if (value === undefined) return match;
      changed = true;
      return encode ? encode(value) : value;
    });
    if (!changed) break;
  }
  return current;
}

export function findUnresolved(template: string): string[] {
  return [...template.matchAll(VARIABLE_RE)].map((m) => m[1] ?? '').filter(Boolean);
}

/**
 * Generates values for the Postman dynamic variables we support. Call once per request *pair*
 * so both environments receive identical values.
 */
export function dynamicVariables(now = new Date()): Record<string, string> {
  return {
    $guid: randomUUID(),
    $randomUUID: randomUUID(),
    $timestamp: String(Math.floor(now.getTime() / 1000)),
    $isoTimestamp: now.toISOString(),
    $randomInt: String(randomInt(0, 1001)),
  };
}
