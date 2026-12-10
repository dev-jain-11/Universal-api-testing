import { useCallback, useState } from 'react';
import type { CurlRequest } from '@uatp/collection-parser/curl';
import { useCurlImport } from '../hooks/useCurlImport';
import { curlToEditForm } from '../services/curl-import';
import { CurlImport } from './CurlImport';
import { applyEdit, toEditForm, type EditableBodyMode, type RequestEditForm } from '../services/request-editor';
import { HTTP_METHODS, type HttpMethod, type ParsedRequestView } from '../types';
import { KeyValueEditor } from './KeyValueEditor';

interface Props {
  request: ParsedRequestView;
  /** Environment base URLs, used to strip a matching base path from pasted cURL URLs. */
  baseUrls: readonly string[];
  onSave: (updated: ParsedRequestView) => void;
  onReset: () => void;
  onCancel: () => void;
}

const BODY_MODES: Array<[EditableBodyMode, string]> = [
  ['none', 'None'],
  ['json', 'JSON'],
  ['text', 'Text'],
  ['urlencoded', 'URL-encoded'],
];

/** Edits an imported request before it is sent for comparison. Edits stay in the browser. */
export function RequestEditor({ request, baseUrls, onSave, onReset, onCancel }: Props) {
  const [form, setForm] = useState<RequestEditForm>(() => toEditForm(request));
  const [error, setError] = useState<string | null>(null);
  const update = (patch: Partial<RequestEditForm>) => setForm((f) => ({ ...f, ...patch }));
  const applyCurl = useCallback((curl: CurlRequest) => {
    setForm((f) => curlToEditForm(f, curl));
    setError(null);
  }, []);
  const curl = useCurlImport(baseUrls, applyCurl);

  const save = () => {
    const result = applyEdit(request, form);
    if (!result.ok) return setError(result.error);
    onSave(result.request);
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Edit request">
      <div className="modal modal-wide">
        <div className="toolbar">
          <h3 className="grow">Edit request</h3>
          {request.original && <span className="flag flag-warn">edited</span>}
        </div>
        <label className="field">
          Name
          <input value={form.name} onChange={(e) => update({ name: e.target.value })} />
        </label>
        <div className="request-line">
          <select value={form.method} onChange={(e) => update({ method: e.target.value as HttpMethod })}>
            {HTTP_METHODS.map((m) => <option key={m}>{m}</option>)}
          </select>
          <input
            className="grow mono"
            value={form.path}
            placeholder="/v1/customer/details — or paste a cURL command"
            onPaste={curl.onPaste}
            onChange={(e) => update({ path: e.target.value })}
          />
        </div>
        <CurlImport notice={curl.notice} onImport={curl.importText} onDismiss={curl.clearNotice} />
        <p className="muted small">
          Path is relative to each environment's base URL. Use <code>{'{{name}}'}</code> for variables.
          {form.method !== 'GET' && ' Write methods still require approval before they run.'}
        </p>

        <div className="grid-2">
          <div>
            <h4>Query parameters</h4>
            <KeyValueEditor rows={form.query} onChange={(query) => update({ query })} />
          </div>
          <div>
            <h4>Headers</h4>
            <KeyValueEditor rows={form.headers} onChange={(headers) => update({ headers })} keyPlaceholder="Header" />
          </div>
        </div>

        <h4>
          Body{' '}
          <select value={form.bodyMode} onChange={(e) => update({ bodyMode: e.target.value as EditableBodyMode })}>
            {BODY_MODES.map(([mode, label]) => <option key={mode} value={mode}>{label}</option>)}
          </select>
          {form.method === 'GET' && form.bodyMode !== 'none' && <span className="muted small"> (not sent for GET)</span>}
        </h4>
        {form.bodyMode !== 'none' && (
          <textarea
            className="mono"
            rows={8}
            value={form.body}
            placeholder={form.bodyMode === 'urlencoded' ? 'amount=1000&note=hello%20world' : '{ "customerId": "{{customerId}}" }'}
            onChange={(e) => update({ body: e.target.value })}
          />
        )}

        <h4>Request variables</h4>
        <p className="muted small">Used for this request only. Run variables and environment variables take precedence.</p>
        <KeyValueEditor rows={form.variables} onChange={(variables) => update({ variables })} keyPlaceholder="name" valuePlaceholder="value" />

        {error && <div className="error-box">{error}</div>}
        <div className="actions">
          {request.original && (
            <button type="button" className="grow-left" onClick={onReset}>
              Reset to imported
            </button>
          )}
          <button type="button" onClick={onCancel}>Cancel</button>
          <button type="button" className="primary" onClick={save}>Save changes</button>
        </div>
      </div>
    </div>
  );
}
