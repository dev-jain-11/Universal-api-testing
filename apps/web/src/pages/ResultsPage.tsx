import { useMemo, useState } from 'react';
import { MethodBadge, OutcomeBadge, StatusCode } from '../components/Badges';
import { ResultDetail } from '../components/ResultDetail';
import { SummaryCards } from '../components/SummaryCards';
import { useExecution, useExecutionList } from '../hooks/useExecution';
import { api } from '../services/api';
import { filterResults, formatMs, type OutcomeFilter } from '../services/results';
import { COMPARISON_OUTCOMES } from '../types';

export function ResultsPage({ executionId, onSelect }: { executionId: string | null; onSelect: (id: string) => void }) {
  const { execution, error } = useExecution(executionId);
  const history = useExecutionList(execution?.status);
  const [filter, setFilter] = useState<OutcomeFilter>('ALL');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  const rows = useMemo(() => (execution ? filterResults(execution.results, filter, search) : []), [execution, filter, search]);
  const open = execution?.results.find((r) => r.requestId === openId) ?? null;
  const nameA = execution?.environmentA.name ?? 'A';
  const nameB = execution?.environmentB.name ?? 'B';

  return (
    <div className="results-layout">
      <aside className="panel history">
        <h4>Recent runs</h4>
        {history.length === 0 && <p className="muted small">No runs yet.</p>}
        {history.map((h) => (
          <button type="button" key={h.id} className={`history-item ${h.id === executionId ? 'active' : ''}`} onClick={() => { setOpenId(null); onSelect(h.id); }}>
            <span>{new Date(h.startedAt).toLocaleTimeString()}</span>
            <span className="small muted">
              {h.status === 'RUNNING' ? 'running…' : `${h.summary.match}✓ ${h.summary.mismatch}✗ ${h.summary.requestFailed + h.summary.timeout}!`} · {h.summary.total} APIs
            </span>
          </button>
        ))}
      </aside>

      <div className="results-main">
        {!executionId && <section className="panel muted">Run a manual request or a collection to see results here.</section>}
        {error && <div className="error-box">{error}</div>}
        {execution && (
          <>
            <section className="panel">
              <div className="toolbar">
                <div className="grow">
                  <h3>
                    {nameA} <span className="muted">vs</span> {nameB}
                    {execution.status === 'RUNNING' && <span className="spinner"> running…</span>}
                  </h3>
                  <div className="small muted">
                    <code>{execution.environmentA.baseUrl}</code> vs <code>{execution.environmentB.baseUrl}</code> · started {new Date(execution.startedAt).toLocaleString()}
                  </div>
                </div>
                {execution.status === 'COMPLETED' && (
                  <>
                    <a className="button" href={api.reportUrl(execution.id, 'html')} download>HTML report</a>
                    <a className="button" href={api.reportUrl(execution.id, 'json')} download>JSON report</a>
                  </>
                )}
              </div>
              <SummaryCards summary={execution.summary} nameA={nameA} nameB={nameB} />
            </section>

            <section className="panel">
              <div className="toolbar">
                <div className="chips">
                  {(['ALL', ...COMPARISON_OUTCOMES] as OutcomeFilter[]).map((f) => (
                    <button type="button" key={f} className={`chip ${filter === f ? 'active' : ''}`} onClick={() => setFilter(f)}>
                      {f.replace('_', ' ')}
                    </button>
                  ))}
                </div>
                <input placeholder="Search name or path…" value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
              <table className="table results-table">
                <thead>
                  <tr>
                    <th>API</th><th>Method</th><th>Endpoint</th><th>{nameA}</th><th>{nameB}</th><th>Time {nameA}</th><th>Time {nameB}</th><th>Result</th><th>Diffs</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.requestId} className={r.requestId === openId ? 'selected' : ''} onClick={() => setOpenId(r.requestId === openId ? null : r.requestId)}>
                      <td>{r.name}</td>
                      <td><MethodBadge method={r.method} /></td>
                      <td className="mono small">{r.path}</td>
                      <td><StatusCode status={r.responseA.status} /></td>
                      <td><StatusCode status={r.responseB.status} /></td>
                      <td>{formatMs(r.responseA.durationMs)}</td>
                      <td>{formatMs(r.responseB.durationMs)}</td>
                      <td><OutcomeBadge outcome={r.comparison.outcome} /></td>
                      <td>{r.comparison.differenceCount}</td>
                    </tr>
                  ))}
                  {rows.length === 0 && (
                    <tr><td colSpan={9} className="muted">{execution.status === 'RUNNING' && execution.results.length === 0 ? 'Waiting for first results…' : 'No results match the filter.'}</td></tr>
                  )}
                </tbody>
              </table>
            </section>

            {open && (
              <section className="panel">
                <ResultDetail result={open} nameA={nameA} nameB={nameB} />
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
