/** A JSON path as segments: object keys are strings, array indices are numbers. */
export type PathSegments = ReadonlyArray<string | number>;

const IDENTIFIER = /^[A-Za-z_$][\w$-]*$/;

/** Formats segments as `data.items[0].id`; keys that are not identifiers use `["key"]`. */
export function formatPath(segments: PathSegments): string {
  let out = '';
  for (const seg of segments) {
    if (typeof seg === 'number') out += `[${seg}]`;
    else if (IDENTIFIER.test(seg)) out += out ? `.${seg}` : seg;
    else out += `[${JSON.stringify(seg)}]`;
  }
  return out;
}

type PatternToken = { kind: 'key'; value: string } | { kind: 'index'; value: number } | { kind: 'anyKey' } | { kind: 'anyIndex' } | { kind: 'deep' };

export class InvalidPathPatternError extends Error {
  override name = 'InvalidPathPatternError';
}

/**
 * Pattern syntax:
 *   `data.requestId`      exact path
 *   `items[*].updatedAt`  any array index
 *   `meta.*`              any single key or index
 *   `**.timestamp`        any depth (zero or more segments)
 *   `data["x-trace.id"]`  quoted key
 */
export function parsePattern(pattern: string): PatternToken[] {
  const tokens: PatternToken[] = [];
  let i = 0;
  const src = pattern.trim().replace(/^\$\.?/, '');
  while (i < src.length) {
    const ch = src[i];
    if (ch === '.') {
      i++;
      continue;
    }
    if (ch === '[') {
      const end = src.indexOf(']', i);
      if (end < 0) throw new InvalidPathPatternError(`Unclosed "[" in pattern "${pattern}"`);
      const inner = src.slice(i + 1, end).trim();
      if (inner === '*') tokens.push({ kind: 'anyIndex' });
      else if (/^\d+$/.test(inner)) tokens.push({ kind: 'index', value: Number(inner) });
      else if (/^".*"$|^'.*'$/.test(inner)) tokens.push({ kind: 'key', value: inner.slice(1, -1) });
      else throw new InvalidPathPatternError(`Invalid bracket "${inner}" in pattern "${pattern}"`);
      i = end + 1;
      continue;
    }
    let end = i;
    while (end < src.length && src[end] !== '.' && src[end] !== '[') end++;
    const word = src.slice(i, end);
    if (word === '**') tokens.push({ kind: 'deep' });
    else if (word === '*') tokens.push({ kind: 'anyKey' });
    else tokens.push({ kind: 'key', value: word });
    i = end;
  }
  if (tokens.length === 0) throw new InvalidPathPatternError('Empty path pattern');
  return tokens;
}

function matchFrom(tokens: PatternToken[], ti: number, path: PathSegments, pi: number): boolean {
  if (ti === tokens.length) return pi === path.length;
  const token = tokens[ti]!;
  if (token.kind === 'deep') {
    for (let skip = pi; skip <= path.length; skip++) if (matchFrom(tokens, ti + 1, path, skip)) return true;
    return false;
  }
  if (pi >= path.length) return false;
  const seg = path[pi]!;
  const ok =
    token.kind === 'anyKey' ||
    (token.kind === 'anyIndex' && typeof seg === 'number') ||
    (token.kind === 'index' && seg === token.value) ||
    (token.kind === 'key' && seg === token.value);
  return ok && matchFrom(tokens, ti + 1, path, pi + 1);
}

export interface PathMatcher {
  matches(path: PathSegments): boolean;
}

export function createPathMatcher(patterns: readonly string[]): PathMatcher {
  const compiled = patterns.filter((p) => p.trim()).map(parsePattern);
  return {
    matches: (path) => compiled.some((tokens) => matchFrom(tokens, 0, path, 0)),
  };
}
