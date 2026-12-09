import { describe, expect, it } from 'vitest';
import { applyEdit, isSameRequest, replaceRequest, resetRequest, toEditForm, toSpec } from '../../apps/web/src/services/request-editor';
import type { ParsedRequestView } from '../../apps/web/src/types';

const imported: ParsedRequestView = {
  id: 'req-1',
  name: 'Customer details',
  method: 'GET',
  path: '/v1/customer/{{id}}',
  query: [{ key: 'expand', value: 'true', enabled: true }],
  headers: [{ key: 'Accept', value: 'application/json', enabled: true }],
  body: { mode: 'none', content: '' },
  folder: ['Customer'],
  variables: { id: 'C-1' },
  isWrite: false,
  sensitive: false,
};

describe('request editor', () => {
  it('round-trips an unchanged request without marking it edited', () => {
    const result = applyEdit(imported, toEditForm(imported));
    expect(result.ok && result.request.original).toBeUndefined();
  });

  it('applies edits, keeps id and folder, and remembers the imported original', () => {
    const form = { ...toEditForm(imported), path: 'v2/customer/{{id}}', variables: [{ key: 'id', value: 'C-2', enabled: true }] };
    const result = applyEdit(imported, form);
    if (!result.ok) throw new Error(result.error);
    expect(result.request).toMatchObject({ id: 'req-1', folder: ['Customer'], path: '/v2/customer/{{id}}', variables: { id: 'C-2' } });
    expect(result.request.original?.path).toBe('/v1/customer/{{id}}');
  });

  it('keeps the first original across repeated edits and resets to it', () => {
    const first = applyEdit(imported, { ...toEditForm(imported), name: 'Edited once' });
    if (!first.ok) throw new Error(first.error);
    const second = applyEdit(first.request, { ...toEditForm(first.request), name: 'Edited twice' });
    if (!second.ok) throw new Error(second.error);
    expect(second.request.original?.name).toBe('Customer details');
    const reset = resetRequest(second.request);
    expect(reset.original).toBeUndefined();
    expect(isSameRequest(toSpec(reset), toSpec(imported))).toBe(true);
  });

  it('clears the edited marker when edits are reverted by hand', () => {
    const edited = applyEdit(imported, { ...toEditForm(imported), name: 'Other' });
    if (!edited.ok) throw new Error(edited.error);
    const reverted = applyEdit(edited.request, { ...toEditForm(edited.request), name: 'Customer details' });
    expect(reverted.ok && reverted.request.original).toBeUndefined();
  });

  it('recomputes write and sensitive flags from the edited method and path', () => {
    const result = applyEdit(imported, { ...toEditForm(imported), method: 'POST', path: '/v1/loan/disburse', bodyMode: 'json', body: '{"amount": {{amount}}}' });
    if (!result.ok) throw new Error(result.error);
    expect(result.request).toMatchObject({ isWrite: true, sensitive: true, body: { mode: 'json', content: '{"amount": {{amount}}}' } });
  });

  it('validates name, path and JSON body', () => {
    const form = toEditForm(imported);
    expect(applyEdit(imported, { ...form, name: ' ' })).toEqual({ ok: false, error: 'Name is required' });
    expect(applyEdit(imported, { ...form, path: 'https://evil.com/x' }).ok).toBe(false);
    expect(applyEdit(imported, { ...form, bodyMode: 'json', body: '{bad' })).toEqual({ ok: false, error: 'Body is not valid JSON' });
  });

  it('drops empty rows and treats an empty body as none', () => {
    const result = applyEdit(imported, { ...toEditForm(imported), headers: [{ key: ' ', value: 'x' }], bodyMode: 'text', body: '  ' });
    if (!result.ok) throw new Error(result.error);
    expect(result.request.headers).toEqual([]);
    expect(result.request.body).toEqual({ mode: 'none', content: '' });
  });

  it('sends only spec fields to the server and replaces by id', () => {
    const edited = applyEdit(imported, { ...toEditForm(imported), name: 'X' });
    if (!edited.ok) throw new Error(edited.error);
    expect(Object.keys(toSpec(edited.request))).not.toEqual(expect.arrayContaining(['isWrite', 'sensitive', 'original']));
    expect(replaceRequest([imported], edited.request)[0]?.name).toBe('X');
  });
});
