import { describe, expect, it } from 'vitest';
import { compareJson, createPathMatcher, formatPath, parsePattern } from '@uatp/comparison-engine';

const kinds = (a: unknown, b: unknown, ignoredPaths: string[] = []) =>
  compareJson(a, b, { ignoredPaths }).differences.map((d) => `${d.kind} ${d.path}`);

describe('compareJson', () => {
  it('returns no differences for deep-equal values', () => {
    expect(kinds({ a: [1, { b: null }], c: 'x' }, { c: 'x', a: [1, { b: null }] })).toEqual([]);
  });

  it('reports value mismatches with exact paths', () => {
    const { differences } = compareJson({ data: { customer: { status: 'ACTIVE' } } }, { data: { customer: { status: 'INACTIVE' } } });
    expect(differences).toEqual([
      { path: 'data.customer.status', kind: 'VALUE_MISMATCH', typeA: 'string', typeB: 'string', valueA: 'ACTIVE', valueB: 'INACTIVE', message: 'Values differ' },
    ]);
  });

  it('detects missing and additional fields', () => {
    expect(kinds({ a: 1, b: 2 }, { a: 1, c: 3 })).toEqual(['MISSING_FIELD b', 'ADDITIONAL_FIELD c']);
  });

  it('detects type mismatches including number vs string and object vs array', () => {
    expect(kinds({ n: 1, o: {} }, { n: '1', o: [] })).toEqual(['TYPE_MISMATCH n', 'TYPE_MISMATCH o']);
  });

  it('distinguishes null from missing', () => {
    expect(kinds({ a: null }, {})).toEqual(['NULL_VS_MISSING a']);
    expect(kinds({}, { a: null })).toEqual(['NULL_VS_MISSING a']);
    expect(kinds({ a: null }, { a: 0 })).toEqual(['TYPE_MISMATCH a']);
  });

  it('compares arrays in order and reports length differences', () => {
    expect(kinds({ items: [1, 2, 3] }, { items: [1, 3] })).toEqual([
      'ARRAY_LENGTH_MISMATCH items',
      'VALUE_MISMATCH items[1]',
      'MISSING_FIELD items[2]',
    ]);
    expect(kinds([1, 2], [2, 1])).toEqual(['VALUE_MISMATCH [0]', 'VALUE_MISMATCH [1]']);
  });

  it('honours ignored path patterns', () => {
    const a = { meta: { requestId: 'x', ts: 1 }, items: [{ id: 1, at: 't1' }, { id: 2, at: 't2' }], deep: { x: { timestamp: 1 } } };
    const b = { meta: { requestId: 'y', ts: 2 }, items: [{ id: 1, at: 't3' }, { id: 2, at: 't4' }], deep: { x: { timestamp: 2 } } };
    expect(kinds(a, b, ['meta.requestId', 'items[*].at', '**.timestamp'])).toEqual(['VALUE_MISMATCH meta.ts']);
    expect(kinds(a, b, ['meta', 'items', 'deep'])).toEqual([]);
  });

  it('does not ignore business fields unless configured', () => {
    expect(kinds({ amount: 100 }, { amount: 200 }, ['**.timestamp'])).toEqual(['VALUE_MISMATCH amount']);
  });

  it('formats unusual keys with bracket notation', () => {
    expect(kinds({ 'x-trace.id': 1 }, { 'x-trace.id': 2 })).toEqual(['VALUE_MISMATCH ["x-trace.id"]']);
    expect(kinds({ 'x-trace.id': 1 }, { 'x-trace.id': 2 }, ['["x-trace.id"]'])).toEqual([]);
  });

  it('caps the number of differences', () => {
    const a = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`k${i}`, i]));
    const result = compareJson(a, {}, { maxDifferences: 10 });
    expect(result.differences).toHaveLength(10);
    expect(result.truncated).toBe(true);
  });

  it('compares root primitives and text bodies', () => {
    expect(kinds('ok', 'ok')).toEqual([]);
    expect(kinds('ok', 'nope')).toEqual(['VALUE_MISMATCH ']);
  });
});

describe('path patterns', () => {
  it('formats paths', () => {
    expect(formatPath(['data', 'items', 0, 'id'])).toBe('data.items[0].id');
    expect(formatPath([])).toBe('');
  });

  it('matches wildcards', () => {
    const m = createPathMatcher(['a.*.c', 'list[*]', '**.ts', 'x[2]']);
    expect(m.matches(['a', 'b', 'c'])).toBe(true);
    expect(m.matches(['list', 4])).toBe(true);
    expect(m.matches(['list', 'key'])).toBe(false);
    expect(m.matches(['ts'])).toBe(true);
    expect(m.matches(['p', 'q', 'ts'])).toBe(true);
    expect(m.matches(['x', 2])).toBe(true);
    expect(m.matches(['x', 3])).toBe(false);
  });

  it('rejects malformed patterns', () => {
    expect(() => parsePattern('a[')).toThrow();
    expect(() => parsePattern('a[foo]')).toThrow();
  });
});
