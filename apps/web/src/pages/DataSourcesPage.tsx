import { useState, type ReactNode } from 'react';
import { describeError, useDatabaseConnections } from '../hooks/useDatabaseConnections';
import { api } from '../services/api';
import {
  EMPTY_DATABASE_FORM,
  formToDatabaseInput,
  maskUsername,
  SSL_MODE_LABELS,
  STATUS_LABELS,
  validateDatabaseForm,
  type DatabaseForm,
} from '../services/database-form';
import { formatMs } from '../services/results';
import { DATABASE_SSL_MODES, type DatabaseConnectionStatus, type DatabaseConnectionTestResult, type PublicDatabaseConnection } from '../types';

type Busy = 'test' | 'save' | null;
type Notice = { tone: 'ok' | 'error'; text: string } | null;

function StatusBadge({ status }: { status: DatabaseConnectionStatus }) {
  return <span className={`badge db-status-${status}`}>{STATUS_LABELS[status]}</span>;
}

function TestResultBox({ result }: { result: DatabaseConnectionTestResult }) {
  if (result.success) {
    return (
      <div className="curl-notice ok">
        <b>Connection successful</b> · {result.serverVersion} · {formatMs(result.durationMs)}
        {result.sshHostKeyFingerprint && (
          <div className="small">
            Jumpbox host key <code>{result.sshHostKeyFingerprint}</code>. It is pinned when you save, and later connections must present the same key.
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="error-box">
      <b>Connection failed</b> · {result.message} <span className="small">({result.errorCode} · {formatMs(result.durationMs)})</span>
    </div>
  );
}

function ConnectionDetail({ connection, onClose, onRetest, retesting }: {
  connection: PublicDatabaseConnection;
  onClose: () => void;
  onRetest: () => void;
  retesting: boolean;
}) {
  const rows: Array<[string, ReactNode]> = [
    ['Database type', 'PostgreSQL'],
    ['Host', <code key="h">{connection.host}:{connection.port}</code>],
    ['Database', <code key="d">{connection.database}</code>],
    ['Username', <code key="u">{connection.username}</code>],
    ['Password', <span key="p" className="muted">•••••••• stored encrypted, never shown</span>],
    ['SSL mode', SSL_MODE_LABELS[connection.sslMode]],
    ...(connection.sshTunnel
      ? ([
          ['SSH jumpbox', <code key="j">{connection.sshTunnel.username}@{connection.sshTunnel.host}:{connection.sshTunnel.port}</code>],
          ['Jumpbox password', <span key="jp" className="muted">•••••••• stored encrypted, never shown</span>],
          ['Jumpbox host key', connection.sshTunnel.hostKeyFingerprint ? <code key="jk">{connection.sshTunnel.hostKeyFingerprint}</code> : <span key="jk" className="muted">pinned on first successful connection</span>],
        ] as Array<[string, ReactNode]>)
      : []),
    ['Status', <StatusBadge key="s" status={connection.status} />],
    ['Last tested', connection.lastTest ? new Date(connection.lastTest.testedAt).toLocaleString() : '—'],
    ['Created', new Date(connection.createdAt).toLocaleString()],
  ];
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>{connection.name}</h3>
        <table className="table">
          <tbody>
            {rows.map(([label, value]) => (
              <tr key={label}><th>{label}</th><td>{value}</td></tr>
            ))}
          </tbody>
        </table>
        {connection.lastTest && <TestResultBox result={connection.lastTest} />}
        <div className="actions">
          <button type="button" disabled={retesting} onClick={onRetest}>{retesting ? 'Testing…' : 'Test again'}</button>
          <button type="button" className="primary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

export function DataSourcesPage() {
  const { connections, error, reload, upsert, remove } = useDatabaseConnections();
  const [form, setForm] = useState<DatabaseForm>(EMPTY_DATABASE_FORM);
  const [busy, setBusy] = useState<Busy>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [testResult, setTestResult] = useState<DatabaseConnectionTestResult | null>(null);
  const [viewing, setViewing] = useState<PublicDatabaseConnection | null>(null);
  const [retesting, setRetesting] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const set = <K extends keyof DatabaseForm>(key: K, value: DatabaseForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setTestResult(null);
  };

  const validated = () => {
    const errors = validateDatabaseForm(form);
    if (errors.length) setNotice({ tone: 'error', text: errors.join('; ') });
    return errors.length === 0;
  };

  const testConnection = async () => {
    setNotice(null);
    setTestResult(null);
    if (!validated()) return;
    setBusy('test');
    try {
      setTestResult(await api.testDatabaseConnection(formToDatabaseInput(form)));
    } catch (err) {
      setNotice({ tone: 'error', text: describeError(err) });
    } finally {
      setBusy(null);
    }
  };

  const saveConnection = async () => {
    setNotice(null);
    if (!validated()) return;
    setBusy('save');
    try {
      const { connection, test } = await api.saveDatabaseConnection(formToDatabaseInput(form));
      upsert(connection);
      // The password is never kept in the browser once the server has it.
      setForm(EMPTY_DATABASE_FORM);
      setTestResult(null);
      setNotice(
        test.success
          ? { tone: 'ok', text: `Saved "${connection.name}". Connection test passed.` }
          : { tone: 'error', text: `Saved "${connection.name}", but the connection test failed: ${test.message}` },
      );
    } catch (err) {
      setNotice({ tone: 'error', text: describeError(err) });
    } finally {
      setBusy(null);
    }
  };

  const resetForm = () => {
    setForm(EMPTY_DATABASE_FORM);
    setNotice(null);
    setTestResult(null);
  };

  const deleteConnection = async (c: PublicDatabaseConnection) => {
    if (!window.confirm(`Delete the connection "${c.name}"? Its stored credentials will be removed.`)) return;
    setListError(null);
    try {
      await remove(c.id);
      if (viewing?.id === c.id) setViewing(null);
    } catch (err) {
      setListError(describeError(err));
    }
  };

  const retest = async (c: PublicDatabaseConnection) => {
    setRetesting(true);
    try {
      const { connection } = await api.retestDatabaseConnection(c.id);
      upsert(connection);
      setViewing(connection);
    } catch (err) {
      setListError(describeError(err));
    } finally {
      setRetesting(false);
    }
  };

  return (
    <div>
      <section className="panel">
        <h3>New PostgreSQL connection</h3>
        <p className="muted small">
          Passwords are encrypted on the server (AES-256-GCM) and are never sent back to the browser. Only hosts in <code>DB_ALLOWED_HOSTS</code> can be reached.
        </p>
        <form
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            void saveConnection();
          }}
        >
          <div className="grid-3">
            <label className="field">Connection name<input value={form.name} maxLength={64} placeholder="Lending DB (UAT)" onChange={(e) => set('name', e.target.value)} /></label>
            <label className="field">
              {form.useJumpbox ? 'Host (as seen from the jumpbox)' : 'Host'}
              <input value={form.host} placeholder="db-uat.internal.example.com" onChange={(e) => set('host', e.target.value)} />
            </label>
            <label className="field">Port<input type="number" min={1} max={65535} value={form.port} onChange={(e) => set('port', e.target.value)} /></label>
            <label className="field">Database name<input value={form.database} maxLength={63} placeholder="lending" onChange={(e) => set('database', e.target.value)} /></label>
            <label className="field">Username<input value={form.username} maxLength={63} autoComplete="off" onChange={(e) => set('username', e.target.value)} /></label>
            <label className="field">
              Password
              <input type="password" value={form.password} autoComplete="new-password" onChange={(e) => set('password', e.target.value)} />
            </label>
            <label className="field">
              SSL mode
              <select value={form.ssl} onChange={(e) => set('ssl', e.target.value as DatabaseForm['ssl'])}>
                {DATABASE_SSL_MODES.map((m) => <option key={m} value={m}>{SSL_MODE_LABELS[m]}</option>)}
              </select>
            </label>
          </div>
          <label className="inline">
            <input type="checkbox" checked={form.useJumpbox} onChange={(e) => set('useJumpbox', e.target.checked)} /> Connect via SSH jumpbox (bastion)
          </label>
          {form.useJumpbox && (
            <div className="jumpbox">
              <p className="muted small">
                UATP opens an SSH tunnel to the jumpbox for each test and closes it afterwards. Use the jumpbox login here, and the database login above.
              </p>
              <div className="grid-3">
                <label className="field">Jumpbox host<input value={form.sshHost} placeholder="bastion.example.com" onChange={(e) => set('sshHost', e.target.value)} /></label>
                <label className="field">SSH port<input type="number" min={1} max={65535} value={form.sshPort} onChange={(e) => set('sshPort', e.target.value)} /></label>
                <label className="field">Jumpbox username<input value={form.sshUsername} autoComplete="off" onChange={(e) => set('sshUsername', e.target.value)} /></label>
                <label className="field">
                  Jumpbox password
                  <input type="password" value={form.sshPassword} autoComplete="new-password" onChange={(e) => set('sshPassword', e.target.value)} />
                </label>
              </div>
            </div>
          )}
          <div className="toolbar">
            <button type="button" disabled={busy !== null} onClick={() => void testConnection()}>{busy === 'test' ? 'Testing…' : 'Test connection'}</button>
            <button type="submit" className="primary" disabled={busy !== null}>{busy === 'save' ? 'Saving…' : 'Save connection'}</button>
            <button type="button" disabled={busy !== null} onClick={resetForm}>Reset form</button>
            {notice && <span className={notice.tone === 'ok' ? 'ok-text' : 'error-text'}>{notice.text}</span>}
          </div>
        </form>
        {testResult && <TestResultBox result={testResult} />}
      </section>

      <section className="panel">
        <div className="toolbar">
          <h3 className="grow">Saved connections</h3>
          <button type="button" onClick={() => void reload()}>Refresh</button>
        </div>
        {(error ?? listError) && <div className="error-box">{error ?? listError}</div>}
        {connections === null && !error && <p className="muted">Loading…</p>}
        {connections && (
          <table className="table">
            <thead>
              <tr>
                <th>Connection name</th><th>Database type</th><th>Host</th><th>Database name</th><th>Username</th><th>Status</th><th>Created</th><th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {connections.map((c) => (
                <tr key={c.id}>
                  <td>{c.name}</td>
                  <td>PostgreSQL</td>
                  <td className="mono small">
                    {c.host}:{c.port}
                    {c.sshTunnel && <div className="muted">via {c.sshTunnel.host}</div>}
                  </td>
                  <td className="mono small">{c.database}</td>
                  <td className="mono small" title="Open the connection to see the full username">{maskUsername(c.username)}</td>
                  <td><StatusBadge status={c.status} /></td>
                  <td className="small">{new Date(c.createdAt).toLocaleString()}</td>
                  <td className="inline">
                    <button type="button" className="edit-btn" onClick={() => setViewing(c)}>View</button>
                    <button type="button" className="edit-btn danger" onClick={() => void deleteConnection(c)}>Delete</button>
                  </td>
                </tr>
              ))}
              {connections.length === 0 && (
                <tr><td colSpan={8} className="muted">No saved connections yet.</td></tr>
              )}
            </tbody>
          </table>
        )}
      </section>

      {viewing && <ConnectionDetail connection={viewing} retesting={retesting} onClose={() => setViewing(null)} onRetest={() => void retest(viewing)} />}
    </div>
  );
}
