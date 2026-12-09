import type { FastifyInstance } from 'fastify';
import { executionRequestSchema } from '@uatp/core';
import { HttpError, parseOrThrow } from '../../http.ts';
import type { ExecutionService } from './execution-service.ts';
import type { ExecutionStore } from './execution-store.ts';

export function registerExecutionRoutes(app: FastifyInstance, service: ExecutionService, store: ExecutionStore): void {
  app.post('/api/executions/preflight', async (req) => {
    const input = parseOrThrow(executionRequestSchema, req.body);
    return { issues: service.preflight(input) };
  });

  app.post('/api/executions', async (req, reply) => {
    const input = parseOrThrow(executionRequestSchema, req.body);
    const execution = service.start(input);
    return reply.code(202).send({ id: execution.id, status: execution.status });
  });

  app.get('/api/executions', async () => store.list());

  app.get<{ Params: { id: string } }>('/api/executions/:id', async (req) => {
    const execution = store.get(req.params.id);
    if (!execution) throw new HttpError(404, 'Execution not found');
    return execution;
  });
}
