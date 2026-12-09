import { formatMs } from '../services/results';
import type { ExecutionSummary } from '../types';

export function SummaryCards({ summary, nameA, nameB }: { summary: ExecutionSummary; nameA: string; nameB: string }) {
  const cards: Array<[string, string | number, string]> = [
    ['Executed', `${summary.completed} / ${summary.total}`, ''],
    ['Match', summary.match, 'tone-MATCH'],
    ['Mismatch', summary.mismatch, 'tone-MISMATCH'],
    ['Request failed', summary.requestFailed, 'tone-REQUEST_FAILED'],
    ['Timeout', summary.timeout, 'tone-TIMEOUT'],
    [`Avg ${nameA}`, formatMs(summary.avgResponseTimeA), ''],
    [`Avg ${nameB}`, formatMs(summary.avgResponseTimeB), ''],
  ];
  return (
    <div className="cards">
      {cards.map(([label, value, tone]) => (
        <div className={`card ${tone}`} key={label}>
          <span className="card-label">{label}</span>
          <span className="card-value">{value}</span>
        </div>
      ))}
    </div>
  );
}
