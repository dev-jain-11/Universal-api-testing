import { useState } from 'react';
import { KeyValueEditor } from '../components/KeyValueEditor';
import { ResultDetail } from '../components/ResultDetail';
import { api, ApiError } from '../services/api';
import { buildManualSpec, emptyManualForm, type ManualRequestForm } from '../services/request-form';
import { HTTP_METHODS, type Execution, type HttpMethod, type PublicAppSettings } from '../types';

export function ManualPage({ settings, onExecuted }: { settings: PublicAppSettings; onExecuted: (id: string) => void }) {
  const [form, setForm] = useState<ManualRequestForm>(emptyManualForm);
  const [approveWrite, setApproveWrite] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [execution, setExecution] = useState<Execution | null>(null);
  const isWrite = form.method !== 'GET';
  const update = (patch: Partial<ManualRequestForm>) => setForm((f) => ({ ...f, ...patch }));

  const run = async () => {
    const built = buildManualSpec(form);
    if (!built.ok) return setError(built.error);
    setError(null);
    setRunning(true);
    try {
      const result = await api.compareManual(built.spec, {}, isWrite && approveWrite);
      setExecution(result);
      onExecuted(result.id);
    } catch (err) {
      setError(err instanceof ApiError ? (err.issues[0]?.reason ?? err.describe()) : (err as Error).message);
    } finally {
      setRunning(false);
      setApproveWrite(false);
    }
  };

  const result = execution?.results[0];
  return (
    <div>
      <section className="panel">
        <div className="request-line">
          <select value={form.method} onChange={(e) => update({ method: e.target.value as HttpMethod })}>
            {HTTP_METHODS.map((m) => <option key={m}>{m}</option>)}
          </select>
          <input className="grow mono" value={form.path} placeholder="/v1/customer/details" onChange={(e) => update({ path: e.target.value })} />
          <button className="primary" type="button" disabled={running || (isWrite && !approveWrite)} onClick={run}>
            {running ? 'Running…' : 'Send to both'}
          </button>
        </div>
        <div className="muted small">
          A: <code>{settings.environmentA.baseUrl}</code> · B: <code>{settings.environmentB.baseUrl}</code>
        </div>
        {isWrite && (
          <label className="warn approval-inline">
            <input type="checkbox" checked={approveWrite} onChange={(e) => setApproveWrite(e.target.checked)} />
            I approve sending this {form.method} request once to <b>{settings.environmentA.name}</b> and once to <b>{settings.environmentB.name}</b> (no retries).
          </label>
        )}
        {error && <div className="error-box">{error}</div>}
        <div className="grid-3">
          <div>
            <h4>Headers</h4>
            <KeyValueEditor rows={form.headers} onChange={(headers) => update({ headers })} keyPlaceholder="Header" />
          </div>
          <div>
            <h4>Query parameters</h4>
            <KeyValueEditor rows={form.query} onChange={(query) => update({ query })} />
          </div>
          <div>
            <h4>JSON body {form.method === 'GET' && <span className="muted small">(not sent for GET)</span>}</h4>
            <textarea className="mono" rows={8} value={form.body} disabled={form.method === 'GET'} placeholder='{ "customerId": "C-1001" }' onChange={(e) => update({ body: e.target.value })} />
          </div>
        </div>
      </section>
      {result && execution && (
        <section className="panel">
          <ResultDetail result={result} nameA={execution.environmentA.name} nameB={execution.environmentB.name} />
        </section>
      )}
    </div>
  );
}
