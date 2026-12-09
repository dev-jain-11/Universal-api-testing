import type { Difference, JsonType } from '@uatp/core';
import { createPathMatcher, formatPath, type PathMatcher, type PathSegments } from './path.ts';

export interface JsonDiffOptions {
  ignoredPaths?: readonly string[];
  /** Stop collecting after this many differences. */
  maxDifferences?: number;
}

export interface JsonDiffResult {
  differences: Difference[];
  truncated: boolean;
}

export function jsonType(value: unknown): Exclude<JsonType, 'missing'> {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return 'array';
  const t = typeof value;
  if (t === 'string' || t === 'number' || t === 'boolean') return t;
  return 'object';
}

const hasOwn = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);

class Collector {
  readonly differences: Difference[] = [];
  truncated = false;
  readonly max: number;
  constructor(max: number) {
    this.max = max;
  }
  get full(): boolean {
    return this.differences.length >= this.max;
  }
  add(diff: Difference): void {
    if (this.full) {
      this.truncated = true;
      return;
    }
    this.differences.push(diff);
  }
}

function walk(a: unknown, b: unknown, inA: boolean, inB: boolean, path: PathSegments, ignore: PathMatcher, out: Collector): void {
  if (out.full) {
    out.truncated = true;
    return;
  }
  if (path.length > 0 && ignore.matches(path)) return;
  if (!inA && !inB) return;
  const p = formatPath(path);

  if (!inB) {
    const typeA = jsonType(a);
    out.add(
      typeA === 'null'
        ? { path: p, kind: 'NULL_VS_MISSING', typeA, typeB: 'missing', valueA: null, message: 'null in A, missing in B' }
        : { path: p, kind: 'MISSING_FIELD', typeA, typeB: 'missing', valueA: a, message: 'Present in A, missing in B' },
    );
    return;
  }
  if (!inA) {
    const typeB = jsonType(b);
    out.add(
      typeB === 'null'
        ? { path: p, kind: 'NULL_VS_MISSING', typeA: 'missing', typeB, valueB: null, message: 'Missing in A, null in B' }
        : { path: p, kind: 'ADDITIONAL_FIELD', typeA: 'missing', typeB, valueB: b, message: 'Additional field in B' },
    );
    return;
  }

  const typeA = jsonType(a);
  const typeB = jsonType(b);
  if (typeA !== typeB) {
    out.add({ path: p, kind: 'TYPE_MISMATCH', typeA, typeB, valueA: a, valueB: b, message: `Type ${typeA} in A, ${typeB} in B` });
    return;
  }

  if (typeA === 'object') {
    const objA = a as Record<string, unknown>;
    const objB = b as Record<string, unknown>;
    const keys = new Set([...Object.keys(objA), ...Object.keys(objB)]);
    for (const key of keys) walk(objA[key], objB[key], hasOwn(objA, key), hasOwn(objB, key), [...path, key], ignore, out);
    return;
  }

  if (typeA === 'array') {
    const arrA = a as unknown[];
    const arrB = b as unknown[];
    if (arrA.length !== arrB.length) {
      out.add({
        path: p,
        kind: 'ARRAY_LENGTH_MISMATCH',
        typeA,
        typeB,
        valueA: arrA.length,
        valueB: arrB.length,
        message: `Array length ${arrA.length} in A, ${arrB.length} in B`,
      });
    }
    // Order is significant: element i is compared with element i.
    const length = Math.max(arrA.length, arrB.length);
    for (let i = 0; i < length; i++) walk(arrA[i], arrB[i], i < arrA.length, i < arrB.length, [...path, i], ignore, out);
    return;
  }

  if (a !== b) {
    out.add({ path: p, kind: 'VALUE_MISMATCH', typeA, typeB, valueA: a, valueB: b, message: 'Values differ' });
  }
}

/** Deep, order-preserving structural comparison of two JSON values with exact paths. */
export function compareJson(a: unknown, b: unknown, options: JsonDiffOptions = {}): JsonDiffResult {
  const collector = new Collector(options.maxDifferences ?? 1000);
  walk(a, b, a !== undefined, b !== undefined, [], createPathMatcher(options.ignoredPaths ?? []), collector);
  return { differences: collector.differences, truncated: collector.truncated };
}
