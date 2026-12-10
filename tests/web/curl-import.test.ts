import { describe, expect, it } from 'vitest';
import { parseCurl } from '@uatp/collection-parser/curl';
import { curlToEditForm, curlToManualForm } from '../../apps/web/src/services/curl-import';
import { applyEdit, toEditForm } from '../../apps/web/src/services/request-editor';
import { buildManualSpec } from '../../apps/web/src/services/request-form';
import type { ParsedRequestView } from '../../apps/web/src/types';

const bases = ['https://api-dev.rapimoney.com/k8s', 'https://api-dev.rapimoney.com/kjs'];
const parse = (cmd: string) => {
  const r = parseCurl(cmd, { baseUrls: bases });
  if (!r.ok) throw new Error(r.error);
  return r.request;
};

describe('cURL → manual request', () => {
  it('produces a valid spec for a JSON POST', () => {
    const form = curlToManualForm(parse(`curl -X POST 'https://api-dev.rapimoney.com/k8s/v1/customer/search?src=web' -H 'Content-Type: application/json' -d '{"mobile":"9876543210"}'`));
    const built = buildManualSpec(form);
    if (!built.ok) throw new Error(built.error);
    expect(built.spec).toMatchObject({ method: 'POST', path: '/v1/customer/search', query: [{ key: 'src', value: 'web' }], body: { mode: 'json' } });
  });

  it('keeps urlencoded bodies without JSON validation errors', () => {
    const built = buildManualSpec(curlToManualForm(parse(`curl https://h.com/v1/token -d grant_type=client_credentials -d scope=read`)));
    if (!built.ok) throw new Error(built.error);
    expect(built.spec.body).toEqual({ mode: 'urlencoded', content: 'grant_type=client_credentials&scope=read' });
  });

  it('uses JSON as the default body mode for GET', () => {
    expect(curlToManualForm(parse(`curl https://h.com/v1/x`)).bodyMode).toBe('json');
  });
});

describe('cURL → imported request edit', () => {
  const imported: ParsedRequestView = {
    id: 'req-9', name: 'My API', method: 'GET', path: '/old', query: [], headers: [], body: { mode: 'none', content: '' },
    folder: ['F'], variables: { token: 't' }, isWrite: false, sensitive: false,
  };

  it('replaces the request but keeps name, id, folder and variables, and flags it edited', () => {
    const form = curlToEditForm(toEditForm(imported), parse(`curl -X PATCH https://api-dev.rapimoney.com/kjs/v1/profile -H 'Content-Type: application/json' --data '{"a":1}'`));
    const result = applyEdit(imported, form);
    if (!result.ok) throw new Error(result.error);
    expect(result.request).toMatchObject({ id: 'req-9', name: 'My API', folder: ['F'], variables: { token: 't' }, method: 'PATCH', path: '/v1/profile', isWrite: true });
    expect(result.request.original?.path).toBe('/old');
  });
});
