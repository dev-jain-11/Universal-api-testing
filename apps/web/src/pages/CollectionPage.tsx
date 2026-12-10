import { useMemo, useState } from 'react';
import { ApprovalDialog } from '../components/ApprovalDialog';
import { MethodBadge } from '../components/Badges';
import { RequestEditor } from '../components/RequestEditor';
import { api, ApiError } from '../services/api';
import { groupByFolder } from '../services/results';
import { replaceRequest, resetRequest, toSpec } from '../services/request-editor';
import { applyApprovals } from '../services/run-plan';
import { missingVariables } from '../services/variables';
import type { ParsedCollectionView, ParsedRequestView, PublicAppSettings, WriteApprovalIssue } from '../types';

interface Props {
  settings: PublicAppSettings;
  collection: ParsedCollectionView | null;
  onCollection: (c: ParsedCollectionView | null) => void;
  onExecutionStarted: (id: string) => void;
}

export function CollectionPage({ settings, collection, onCollection, onExecutionStarted }: Props) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [runVariables, setRunVariables] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingIssues, setPendingIssues] = useState<WriteApprovalIssue[] | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const editing = collection?.requests.find((r) => r.id === editingId) ?? null;
  const baseUrls = useMemo(() => [settings.environmentA.baseUrl, settings.environmentB.baseUrl], [settings]);

  const updateRequest = (updated: ParsedRequestView) => {
    if (collection) onCollection({ ...collection, requests: replaceRequest(collection.requests, updated) });
    setEditingId(null);
  };

  const groups = useMemo(() => (collection ? groupByFolder(collection.requests, search) : []), [collection, search]);
  const selectedRequests = useMemo(() => collection?.requests.filter((r) => selected.has(r.id)) ?? [], [collection, selected]);
  const missing = useMemo(
    () => missingVariables(selectedRequests, runVariables, settings.environmentA.variables, settings.environmentB.variables),
    [selectedRequests, runVariables, settings],
  );

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      const json: unknown = JSON.parse(await file.text());
      const parsed = await api.parseCollection(json);
      onCollection(parsed);
      setSelected(new Set());
      setRunVariables({});
    } catch (err) {
      setError(err instanceof SyntaxError ? 'File is not valid JSON' : err instanceof ApiError ? err.describe() : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const toggle = (ids: string[], on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) if (on) next.add(id); else next.delete(id);
      return next;
    });

  const start = async (approvedIds: string[], issues: WriteApprovalIssue[]) => {
    const requests = applyApprovals(selectedRequests, issues, approvedIds).map(toSpec);
    if (requests.length === 0) return setError('Nothing to run: all selected requests were write requests and none were approved.');
    const { id } = await api.startExecution({ requests, variables: runVariables, approvedWriteRequestIds: approvedIds });
    onExecutionStarted(id);
  };

  const run = async () => {
    setError(null);
    setBusy(true);
    try {
      const input = { requests: selectedRequests.map(toSpec), variables: runVariables, approvedWriteRequestIds: [] };
      const { issues } = await api.preflight(input);
      if (issues.length > 0) setPendingIssues(issues);
      else await start([], []);
    } catch (err) {
      setError(err instanceof ApiError ? err.describe() : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <section className="panel">
        <h3>Import Postman collection (v2.1)</h3>
        <input type="file" accept=".json,application/json" onChange={(e) => void onFile(e.target.files?.[0])} disabled={busy} />
        <p className="muted small">
          The file is parsed only — nothing is executed until you select requests and run them. Hosts in the collection are ignored; requests are sent to the
          configured environment base URLs. Pre-request and test scripts are not executed.
        </p>
        {error && <div className="error-box">{error}</div>}
      </section>

      {collection && (
        <section className="panel">
          <div className="toolbar">
            <h3 className="grow">{collection.name} <span className="muted">({collection.requests.length} requests)</span></h3>
            <input placeholder="Filter…" value={search} onChange={(e) => setSearch(e.target.value)} />
            <button type="button" onClick={() => toggle(groups.flatMap((g) => g.requests.map((r) => r.id)), true)}>Select visible</button>
            <button type="button" onClick={() => setSelected(new Set())}>Clear</button>
          </div>
          {collection.warnings.length > 0 && (
            <details className="warnings">
              <summary>{collection.warnings.length} import warning(s)</summary>
              <ul>{collection.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
            </details>
          )}
          {groups.map((group) => (
            <div className="folder" key={group.folder}>
              <label className="folder-title">
                <input
                  type="checkbox"
                  checked={group.requests.every((r) => selected.has(r.id))}
                  onChange={(e) => toggle(group.requests.map((r) => r.id), e.target.checked)}
                />
                📁 {group.folder}
              </label>
              {group.requests.map((r) => (
                <label className="request-row" key={r.id}>
                  <input type="checkbox" checked={selected.has(r.id)} onChange={(e) => toggle([r.id], e.target.checked)} />
                  <MethodBadge method={r.method} />
                  <span className="grow">{r.name}</span>
                  <code className="muted">{r.path}</code>
                  {r.original && <span className="flag flag-info">edited</span>}
                  {r.isWrite && <span className={`flag ${r.sensitive ? 'flag-danger' : 'flag-warn'}`}>{r.sensitive ? 'sensitive write' : 'write'}</span>}
                  <button
                    type="button"
                    className="edit-btn"
                    onClick={(e) => {
                      e.preventDefault();
                      setEditingId(r.id);
                    }}
                  >
                    Edit
                  </button>
                </label>
              ))}
            </div>
          ))}

          {missing.length > 0 && (
            <div className="variables">
              <h4>Variables needed by the selection</h4>
              <p className="muted small">Shared by both environments. For per-environment values (e.g. tokens) use Environment variables instead.</p>
              {missing.concat(Object.keys(runVariables).filter((k) => !missing.includes(k))).map((name) => (
                <div className="kv-row" key={name}>
                  <code className="var-name">{name}</code>
                  <input value={runVariables[name] ?? ''} onChange={(e) => setRunVariables((v) => ({ ...v, [name]: e.target.value }))} />
                </div>
              ))}
            </div>
          )}

          <div className="toolbar">
            <button className="primary" type="button" disabled={busy || selected.size === 0} onClick={run}>
              Compare {selected.size} selected API{selected.size === 1 ? '' : 's'}
            </button>
            {missing.length > 0 && <span className="warn small">Unresolved variables will make those APIs fail: {missing.join(', ')}</span>}
          </div>
        </section>
      )}

      {editing && (
        <RequestEditor
          key={editing.id}
          request={editing}
          baseUrls={baseUrls}
          onSave={updateRequest}
          onReset={() => updateRequest(resetRequest(editing))}
          onCancel={() => setEditingId(null)}
        />
      )}

      {pendingIssues && (
        <ApprovalDialog
          issues={pendingIssues}
          envNames={[settings.environmentA.name, settings.environmentB.name]}
          onCancel={() => setPendingIssues(null)}
          onConfirm={(ids) => {
            const issues = pendingIssues;
            setPendingIssues(null);
            start(ids, issues).catch((err: unknown) => setError(err instanceof ApiError ? err.describe() : (err as Error).message));
          }}
        />
      )}
    </div>
  );
}
