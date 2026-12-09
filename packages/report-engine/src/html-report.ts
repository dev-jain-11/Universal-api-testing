import type { ComparisonReport, ReportEntry } from './json-report.ts';

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (value: unknown): string => String(value ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);

const fmtValue = (v: unknown): string => {
  if (v === undefined) return '<span class="muted">—</span>';
  const text = typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v, null, 1);
  const short = text.length > 400 ? `${text.slice(0, 400)}…` : text;
  return `<code>${escapeHtml(short)}</code>`;
};
const ms = (v: number | null): string => (v === null ? '—' : `${v} ms`);

function entrySection(e: ReportEntry, index: number): string {
  const diffs = e.bodyDifferences
    .map(
      (d) => `<tr><td><code>${escapeHtml(d.path || '(root)')}</code></td><td>${escapeHtml(d.kind)}</td><td>${fmtValue(d.valueA)}</td><td>${fmtValue(d.valueB)}</td></tr>`,
    )
    .join('');
  const headers = e.headerDifferences
    .map((h) => `<tr><td><code>header: ${escapeHtml(h.header)}</code></td><td>HEADER_MISMATCH</td><td>${fmtValue(h.valueA ?? undefined)}</td><td>${fmtValue(h.valueB ?? undefined)}</td></tr>`)
    .join('');
  const status = e.statusMatch
    ? ''
    : `<tr><td><code>status</code></td><td>STATUS_MISMATCH</td><td>${escapeHtml(e.environmentA.status)}</td><td>${escapeHtml(e.environmentB.status)}</td></tr>`;
  const errors = [e.environmentA.error && `A: ${e.environmentA.error.kind} — ${e.environmentA.error.message}`, e.environmentB.error && `B: ${e.environmentB.error.kind} — ${e.environmentB.error.message}`]
    .filter(Boolean)
    .map((t) => `<p class="error">${escapeHtml(t)}</p>`)
    .join('');
  const table = status || headers || diffs
    ? `<table class="diffs"><thead><tr><th>Path</th><th>Kind</th><th>Environment A</th><th>Environment B</th></tr></thead><tbody>${status}${headers}${diffs}</tbody></table>${e.truncated ? '<p class="muted">Difference list truncated.</p>' : ''}`
    : '<p class="muted">No differences.</p>';

  return `<details id="r${index}" ${e.outcome === 'MATCH' ? '' : 'open'}>
<summary><span class="badge ${e.outcome}">${e.outcome}</span> <b>${escapeHtml(e.method)}</b> ${escapeHtml(e.name)} <span class="muted">${escapeHtml(e.path)}</span></summary>
<div class="meta"><div><b>A</b> ${escapeHtml(e.environmentA.url)}<br>status ${escapeHtml(e.environmentA.status ?? '—')} · ${ms(e.environmentA.durationMs)} · ${e.environmentA.sizeBytes} B</div>
<div><b>B</b> ${escapeHtml(e.environmentB.url)}<br>status ${escapeHtml(e.environmentB.status ?? '—')} · ${ms(e.environmentB.durationMs)} · ${e.environmentB.sizeBytes} B</div></div>
${errors}${table}
</details>`;
}

/** Self-contained HTML report (inline CSS, no scripts, all content escaped). */
export function renderHtmlReport(report: ComparisonReport): string {
  const s = report.summary;
  const rows = report.results
    .map(
      (e, i) => `<tr><td><a href="#r${i}">${escapeHtml(e.name)}</a></td><td>${escapeHtml(e.method)}</td><td><code>${escapeHtml(e.path)}</code></td><td>${escapeHtml(e.environmentA.status ?? '—')}</td><td>${escapeHtml(e.environmentB.status ?? '—')}</td><td>${ms(e.environmentA.durationMs)}</td><td>${ms(e.environmentB.durationMs)}</td><td><span class="badge ${e.outcome}">${e.outcome}</span></td><td>${e.differenceCount}</td></tr>`,
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>UATP comparison report — ${escapeHtml(report.environments.a.name)} vs ${escapeHtml(report.environments.b.name)}</title>
<style>
body{font:14px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;margin:0;padding:32px;color:#1d2433;background:#f6f7f9}
h1{margin:0 0 4px;font-size:22px}h2{font-size:17px;margin:28px 0 10px}.muted{color:#6b7280}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px;margin-top:16px}
.card{background:#fff;border:1px solid #e3e6eb;border-radius:8px;padding:12px 14px}.card b{display:block;font-size:22px}
table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #e3e6eb;border-radius:8px;overflow:hidden}
th,td{text-align:left;padding:7px 10px;border-bottom:1px solid #eef0f3;vertical-align:top}th{background:#f1f3f6;font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.03em}
code{font:12px ui-monospace,SFMono-Regular,Menlo,monospace;word-break:break-all;white-space:pre-wrap}
.badge{display:inline-block;padding:1px 8px;border-radius:999px;font-size:11px;font-weight:700}
.MATCH{background:#dcfce7;color:#166534}.MISMATCH{background:#fee2e2;color:#991b1b}.REQUEST_FAILED{background:#fef3c7;color:#92400e}.TIMEOUT{background:#e0e7ff;color:#3730a3}
details{background:#fff;border:1px solid #e3e6eb;border-radius:8px;margin:10px 0;padding:10px 14px}summary{cursor:pointer}
.meta{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:10px 0;font-size:12px;word-break:break-all}.error{color:#991b1b}
</style></head><body>
<h1>UATP comparison report</h1>
<div class="muted">Generated ${escapeHtml(report.generatedAt)} · Execution ${escapeHtml(report.execution.id)} · started ${escapeHtml(report.execution.startedAt)}</div>
<table style="margin-top:16px"><thead><tr><th></th><th>Name</th><th>Base URL</th></tr></thead><tbody>
<tr><td>A</td><td>${escapeHtml(report.environments.a.name)}</td><td><code>${escapeHtml(report.environments.a.baseUrl)}</code></td></tr>
<tr><td>B</td><td>${escapeHtml(report.environments.b.name)}</td><td><code>${escapeHtml(report.environments.b.baseUrl)}</code></td></tr></tbody></table>
<div class="cards">
<div class="card">Total<b>${s.total}</b></div><div class="card">Match<b>${s.match}</b></div><div class="card">Mismatch<b>${s.mismatch}</b></div>
<div class="card">Request failed<b>${s.requestFailed}</b></div><div class="card">Timeout<b>${s.timeout}</b></div>
<div class="card">Avg time A<b>${ms(s.avgResponseTimeA)}</b></div><div class="card">Avg time B<b>${ms(s.avgResponseTimeB)}</b></div>
<div class="card">Faster in A / B<b>${s.responseTime.fasterInA} / ${s.responseTime.fasterInB}</b></div>
</div>
<p class="muted">Ignored paths: ${report.settings.ignoredPaths.length ? report.settings.ignoredPaths.map((p) => `<code>${escapeHtml(p)}</code>`).join(', ') : 'none'} · Compared headers: ${escapeHtml(report.settings.compareHeaders.join(', ') || 'none')} · Response time does not affect the outcome. Sensitive values are masked.</p>
<h2>Results</h2>
<table><thead><tr><th>API</th><th>Method</th><th>Endpoint</th><th>A status</th><th>B status</th><th>A time</th><th>B time</th><th>Result</th><th>Diffs</th></tr></thead><tbody>${rows}</tbody></table>
<h2>Details</h2>
${report.results.map(entrySection).join('\n')}
</body></html>`;
}
