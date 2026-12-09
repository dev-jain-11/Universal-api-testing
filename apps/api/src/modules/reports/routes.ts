import type { FastifyInstance } from 'fastify';
import { buildJsonReport, renderHtmlReport } from '@uatp/report-engine';
import { HttpError } from '../../http.ts';
import type { ExecutionStore } from '../executions/execution-store.ts';

export function registerReportRoutes(app: FastifyInstance, store: ExecutionStore): void {
  const load = (id: string) => {
    const execution = store.get(id);
    if (!execution) throw new HttpError(404, 'Execution not found');
    if (execution.status !== 'COMPLETED') throw new HttpError(409, 'Execution is still running');
    return execution;
  };
  const fileName = (id: string, ext: string) => `uatp-report-${id.slice(0, 8)}.${ext}`;

  app.get<{ Params: { id: string } }>('/api/executions/:id/report.json', async (req, reply) => {
    const report = buildJsonReport(load(req.params.id));
    return reply
      .header('content-disposition', `attachment; filename="${fileName(req.params.id, 'json')}"`)
      .type('application/json')
      .send(JSON.stringify(report, null, 2));
  });

  app.get<{ Params: { id: string } }>('/api/executions/:id/report.html', async (req, reply) => {
    const html = renderHtmlReport(buildJsonReport(load(req.params.id)));
    return reply
      .header('content-disposition', `attachment; filename="${fileName(req.params.id, 'html')}"`)
      .type('text/html; charset=utf-8')
      .send(html);
  });
}
