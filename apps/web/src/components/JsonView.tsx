import { useMemo } from 'react';
import { jsonToLines } from '../services/json-lines';
import type { ResponseCapture } from '../types';

export function JsonView({ capture, highlights }: { capture: ResponseCapture; highlights: ReadonlySet<string> }) {
  const view = useMemo(
    () => (capture.bodyType === 'json' ? jsonToLines(capture.body, highlights) : null),
    [capture, highlights],
  );
  if (capture.error) return <div className="json empty">No response body ({capture.error.kind})</div>;
  if (capture.bodyType === 'empty') return <div className="json empty">Empty body</div>;
  if (!view) return <pre className="json">{String(capture.body)}</pre>;
  return (
    <pre className="json">
      {view.lines.map((line, i) => (
        <div key={i} className={line.highlighted ? 'line diff' : 'line'} style={{ paddingLeft: `${line.indent * 14 + 6}px` }}>
          {line.text}
        </div>
      ))}
      {view.truncated && <div className="line muted">… output truncated</div>}
    </pre>
  );
}
