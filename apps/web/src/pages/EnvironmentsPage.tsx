import { useEffect, useState } from 'react';
import { ApiError } from '../services/api';
import { formToSettings, settingsToForm, type EnvForm, type SettingsForm } from '../services/settings-form';
import type { PublicAppSettings, SettingsInput } from '../types';

function EnvCard({ label, env, onChange }: { label: string; env: EnvForm; onChange: (env: EnvForm) => void }) {
  const setHeader = (i: number, patch: Partial<EnvForm['headers'][number]>) =>
    onChange({ ...env, headers: env.headers.map((h, j) => (j === i ? { ...h, ...patch } : h)) });
  const setVar = (i: number, patch: Partial<EnvForm['variables'][number]>) =>
    onChange({ ...env, variables: env.variables.map((v, j) => (j === i ? { ...v, ...patch } : v)) });
  return (
    <section className="panel">
      <h3>{label}</h3>
      <label className="field">Name<input value={env.name} onChange={(e) => onChange({ ...env, name: e.target.value })} /></label>
      <label className="field">
        Base URL
        <input value={env.baseUrl} placeholder="https://api-dev.example.com/k8s" onChange={(e) => onChange({ ...env, baseUrl: e.target.value })} />
      </label>
      <h4>Default & authentication headers</h4>
      <p className="muted small">Override request headers with the same name. Secret values are write-only: leave blank to keep the stored value.</p>
      {env.headers.map((h, i) => (
        <div className="kv-row" key={i}>
          <input placeholder="Header" value={h.key} onChange={(e) => setHeader(i, { key: e.target.value })} />
          <input
            placeholder={h.stored ? '•••••• stored (leave blank to keep)' : 'Value'}
            type={h.secret ? 'password' : 'text'}
            autoComplete="off"
            value={h.value}
            onChange={(e) => setHeader(i, { value: e.target.value })}
          />
          <label className="inline small" title="Never returned by the API or shown in reports">
            <input type="checkbox" checked={h.secret} onChange={(e) => setHeader(i, { secret: e.target.checked })} /> secret
          </label>
          <button type="button" className="icon" onClick={() => onChange({ ...env, headers: env.headers.filter((_, j) => j !== i) })}>×</button>
        </div>
      ))}
      <button type="button" className="link" onClick={() => onChange({ ...env, headers: [...env.headers, { key: '', value: '', secret: true, stored: false }] })}>
        + Add header
      </button>
      <h4>Environment variables</h4>
      <p className="muted small">Fill <code>{'{{name}}'}</code> placeholders for this environment only (highest precedence).</p>
      {env.variables.map((v, i) => (
        <div className="kv-row" key={i}>
          <input placeholder="name" value={v.key} onChange={(e) => setVar(i, { key: e.target.value })} />
          <input placeholder="value" value={v.value} onChange={(e) => setVar(i, { value: e.target.value })} />
          <button type="button" className="icon" onClick={() => onChange({ ...env, variables: env.variables.filter((_, j) => j !== i) })}>×</button>
        </div>
      ))}
      <button type="button" className="link" onClick={() => onChange({ ...env, variables: [...env.variables, { key: '', value: '' }] })}>
        + Add variable
      </button>
    </section>
  );
}

export function EnvironmentsPage({ settings, onSave }: { settings: PublicAppSettings; onSave: (input: SettingsInput) => Promise<PublicAppSettings> }) {
  const [form, setForm] = useState<SettingsForm>(() => settingsToForm(settings));
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => setForm(settingsToForm(settings)), [settings]);

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      await onSave(formToSettings(form));
      setMessage({ tone: 'ok', text: 'Settings saved.' });
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof ApiError ? err.describe() : (err as Error).message });
    } finally {
      setSaving(false);
    }
  };
  const set = <K extends keyof SettingsForm>(key: K, value: SettingsForm[K]) => setForm((f) => ({ ...f, [key]: value }));

  return (
    <div>
      <div className="grid-2">
        <EnvCard label="Environment A (baseline)" env={form.a} onChange={(a) => set('a', a)} />
        <EnvCard label="Environment B (candidate)" env={form.b} onChange={(b) => set('b', b)} />
      </div>
      <div className="grid-2">
        <section className="panel">
          <h3>Comparison</h3>
          <label className="field">
            Ignored JSON paths (one per line)
            <textarea rows={6} value={form.ignoredPaths} onChange={(e) => set('ignoredPaths', e.target.value)} />
          </label>
          <p className="muted small">
            Use for dynamic fields only. Syntax: <code>meta.requestId</code>, <code>items[*].updatedAt</code>, <code>**.timestamp</code>. Business fields are never
            ignored automatically.
          </p>
          <label className="field">
            Compared response headers (comma-separated)
            <input value={form.compareHeaders} onChange={(e) => set('compareHeaders', e.target.value)} />
          </label>
        </section>
        <section className="panel">
          <h3>Execution & safety</h3>
          <div className="grid-3">
            <label className="field">Concurrency (pairs)<input type="number" min={1} max={20} value={form.concurrency} onChange={(e) => set('concurrency', Number(e.target.value))} /></label>
            <label className="field">Timeout (ms)<input type="number" min={100} max={120000} value={form.timeoutMs} onChange={(e) => set('timeoutMs', Number(e.target.value))} /></label>
            <label className="field">Max redirects (GET)<input type="number" min={0} max={5} value={form.maxRedirects} onChange={(e) => set('maxRedirects', Number(e.target.value))} /></label>
          </div>
          <label className="field">
            Write allowlist (one per line, e.g. <code>POST /v1/customer/search</code>)
            <textarea rows={4} value={form.writeAllowlist} onChange={(e) => set('writeAllowlist', e.target.value)} />
          </label>
          <p className="muted small">
            Allowlisted writes run without per-run approval. Loan, KYC, consent, payment, mandate and disbursement paths always need explicit approval.
          </p>
        </section>
      </div>
      <div className="toolbar">
        <button className="primary" type="button" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save settings'}</button>
        {message && <span className={message.tone === 'ok' ? 'ok-text' : 'error-text'}>{message.text}</span>}
      </div>
    </div>
  );
}
