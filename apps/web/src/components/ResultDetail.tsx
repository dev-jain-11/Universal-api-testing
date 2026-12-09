import { useMemo } from 'react';
import { formatBytes, formatMs, highlightPaths } from '../services/results';
import type { ApiResult, ResponseCapture } from '../types';
import { MethodBadge, OutcomeBadge, StatusCode } from './Badges';
import { DiffTable } from './DiffTable';
import { JsonView } from './JsonView';

function Metadata({ name, capture }: { name: string; capture: ResponseCapture }) {
  return (
    <div className="metadata">
      <div className="metadata-title">
        <strong>{name}</strong> <StatusCode status={capture.status} />
        <span className="muted">{formatMs(capture.durationMs)} · {formatBytes(capture.sizeBytes)}</span>
      </div>
      <div className="small mono break">{capture.method} {capture.url}</div>
      {capture.redirects.length > 0 && <div className="small muted">Redirects: {capture.redirects.join(' → ')}</div>}
      {capture.error && <div className="error-box">{capture.error.kind}: {capture.error.message}</div>}
      <details className="small">
        <summary>Headers</summary>
        <div className="muted">Sent: {capture.requestHeaderNames.join(', ') || 'none'} (values hidden)</div>
        <table className="table compact">
          <tbody>
            {Object.entries(capture.headers).map(([k, v]) => (
              <tr key={k}><td className="mono">{k}</td><td className="mono break">{v}</td></tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

export function ResultDetail({ result, nameA, nameB }: { result: ApiResult; nameA: string; nameB: string }) {
  const highlights = useMemo(() => highlightPaths(result), [result]);
  return (
    <div className="result-detail">
      <div className="detail-head">
        <MethodBadge method={result.method} />
        <h3>{result.name}</h3>
        <OutcomeBadge outcome={result.comparison.outcome} />
        <span className="muted">{result.comparison.differenceCount} difference(s)</span>
      </div>
      <div className="mono small muted">{result.path}</div>
      <h4>Field-level differences</h4>
      <DiffTable result={result} nameA={nameA} nameB={nameB} />
      <div className="split">
        <div>
          <Metadata name={nameA} capture={result.responseA} />
          <JsonView capture={result.responseA} highlights={highlights.a} />
        </div>
        <div>
          <Metadata name={nameB} capture={result.responseB} />
          <JsonView capture={result.responseB} highlights={highlights.b} />
        </div>
      </div>
    </div>
  );
}
