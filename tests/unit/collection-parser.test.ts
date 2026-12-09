import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CollectionParseError, parsePostmanCollection } from '@uatp/collection-parser';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/collection.v21.json', import.meta.url), 'utf8')) as unknown;

describe('parsePostmanCollection', () => {
  const parsed = parsePostmanCollection(fixture);
  const byName = (name: string) => parsed.requests.find((r) => r.name === name)!;

  it('reads collection name and enabled collection variables', () => {
    expect(parsed.name).toBe('Lending APIs');
    expect(parsed.variables).toEqual({ baseUrl: 'https://old.example.com', version: 'v1' });
  });

  it('flattens nested folders with breadcrumbs and skips unsupported requests', () => {
    expect(parsed.requests.map((r) => r.name)).toEqual(['Details', 'Update profile', 'Create loan', 'Basic auth', 'GraphQL']);
    expect(byName('Update profile').folder).toEqual(['Customer', 'Nested']);
    expect(parsed.warnings.some((w) => w.includes('Upload docs') && w.includes('form-data'))).toBe(true);
    expect(parsed.warnings.some((w) => w.includes('OPTIONS'))).toBe(true);
  });

  it('extracts the path without host, converts :params and keeps only enabled query/headers', () => {
    const r = byName('Details');
    expect(r.method).toBe('GET');
    expect(r.path).toBe('/{{version}}/customers/{{id}}');
    expect(r.query).toEqual([{ key: 'expand', value: 'true', enabled: true }]);
    expect(r.headers.map((h) => h.key)).toEqual(['Accept', 'Authorization']);
  });

  it('merges collection, folder and path variables into request variables', () => {
    expect(byName('Details').variables).toMatchObject({ version: 'v1', customerId: 'C-9', id: '{{customerId}}' });
  });

  it('applies inherited bearer auth, noauth overrides, and api-key auth', () => {
    expect(byName('Details').headers).toContainEqual({ key: 'Authorization', value: 'Bearer {{token}}', enabled: true });
    expect(byName('Update profile').headers.find((h) => h.key === 'Authorization')).toBeUndefined();
    expect(byName('Create loan').headers).toContainEqual({ key: 'X-Api-Key', value: '{{apiKey}}', enabled: true });
    expect(byName('Basic auth').headers).toContainEqual({ key: 'Authorization', value: `Basic ${Buffer.from('user:pass').toString('base64')}`, enabled: true });
  });

  it('parses raw JSON, urlencoded and GraphQL bodies', () => {
    expect(byName('Update profile').body).toEqual({ mode: 'json', content: '{"name":"{{name}}"}' });
    expect(byName('Create loan').body).toEqual({ mode: 'urlencoded', content: 'amount=1000&note=a%20b%26{{ref}}' });
    expect(JSON.parse(byName('GraphQL').body.content)).toEqual({ query: '{ loans { id } }', variables: { first: 2 } });
  });

  it('warns about literal hosts and scripts', () => {
    expect(parsed.warnings.some((w) => w.includes('legacy-host.example.com'))).toBe(true);
    expect(byName('Update profile').path).toBe('/v1/profile');
    expect(parsed.warnings.some((w) => w.includes('"Details"') && w.includes('scripts'))).toBe(true);
  });

  it('rejects non-collections and unsupported schemas', () => {
    expect(() => parsePostmanCollection({ foo: 1 })).toThrow(CollectionParseError);
    expect(() => parsePostmanCollection({ info: { name: 'x', schema: 'https://example.com/v9' }, item: [] })).toThrow(/v2.1/);
  });
});
