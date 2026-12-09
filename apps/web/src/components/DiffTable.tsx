import { displayValue } from '../services/results';
import type { ApiResult } from '../types';

export function DiffTable({ result, nameA, nameB }: { result: ApiResult; nameA: string; nameB: string }) {
  const { comparison, responseA, responseB } = result;
  const empty = comparison.statusMatch && comparison.headerDifferences.length === 0 && comparison.bodyDifferences.length === 0;
  if (comparison.outcome === 'REQUEST_FAILED' || comparison.outcome === 'TIMEOUT') return null;
  if (empty) return <p className="muted">No differences{comparison.ignoredPaths.length ? ' (after ignored paths)' : ''}.</p>;
  return (
    <table className="table diff-table">
      <thead>
        <tr>
          <th>JSON path</th>
          <th>Difference</th>
          <th>{nameA}</th>
          <th>{nameB}</th>
        </tr>
      </thead>
      <tbody>
        {!comparison.statusMatch && (
          <tr>
            <td><code>HTTP status</code></td>
            <td>STATUS_MISMATCH</td>
            <td>{responseA.status}</td>
            <td>{responseB.status}</td>
          </tr>
        )}
        {comparison.headerDifferences.map((h) => (
          <tr key={`h-${h.header}`}>
            <td><code>header: {h.header}</code></td>
            <td>HEADER_MISMATCH</td>
            <td><code>{h.valueA ?? '—'}</code></td>
            <td><code>{h.valueB ?? '—'}</code></td>
          </tr>
        ))}
        {comparison.bodyDifferences.map((d, i) => (
          <tr key={i}>
            <td><code>{d.path || '(root)'}</code></td>
            <td>
              <span className={`kind kind-${d.kind}`}>{d.kind}</span>
              <div className="muted small">{d.message}</div>
            </td>
            <td><code>{displayValue(d.valueA)}</code></td>
            <td><code>{displayValue(d.valueB)}</code></td>
          </tr>
        ))}
      </tbody>
      {comparison.truncated && (
        <tfoot>
          <tr><td colSpan={4} className="muted">Difference list truncated.</td></tr>
        </tfoot>
      )}
    </table>
  );
}
