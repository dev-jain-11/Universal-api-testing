import { describe, expect, it } from 'vitest';
import { dynamicVariables, findUnresolved, mergeVariables, resolveTemplate } from '@uatp/collection-parser';

describe('variable resolution', () => {
  it('substitutes known variables and leaves unknown ones', () => {
    expect(resolveTemplate('/v1/{{ id }}/{{missing}}', { id: '42' })).toBe('/v1/42/{{missing}}');
    expect(findUnresolved('/v1/{{a}}/x/{{ b }}')).toEqual(['a', 'b']);
  });

  it('resolves nested references with a bounded number of passes (no infinite loop)', () => {
    expect(resolveTemplate('{{a}}', { a: '{{b}}', b: 'done' })).toBe('done');
    expect(resolveTemplate('{{a}}', { a: '{{a}}' })).toBe('{{a}}');
  });

  it('applies encoding to substituted values only', () => {
    expect(resolveTemplate('note={{n}}&x=a%20b', { n: 'a&b c' }, encodeURIComponent)).toBe('note=a%26b%20c&x=a%20b');
  });

  it('later scopes take precedence', () => {
    expect(mergeVariables({ a: '1', b: '1' }, undefined, { b: '2' })).toEqual({ a: '1', b: '2' });
  });

  it('provides dynamic variables', () => {
    const vars = dynamicVariables(new Date('2026-01-01T00:00:00Z'));
    expect(vars.$timestamp).toBe('1767225600');
    expect(vars.$guid).toMatch(/^[0-9a-f-]{36}$/);
  });
});
