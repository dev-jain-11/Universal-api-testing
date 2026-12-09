import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { apiRequestSpecSchema } from '@uatp/core';
import { parseOrThrow } from '../../http.ts';
import type { ExecutionService } from '../executions/execution-service.ts';

const manualRequestSchema = z.object({
  request: apiRequestSpecSchema,
  variables: z.record(z.string().max(256), z.string().max(16_384)).default({}),
  /** Must be true to send a non-GET manual request. */
  approveWrite: z.boolean().default(false),
});

/** Manual testing: run one request against both environments and wait for the comparison. */
export function registerRequestRoutes(app: FastifyInstance, service: ExecutionService): void {
  app.post('/api/requests/compare', async (req) => {
    const input = parseOrThrow(manualRequestSchema, req.body);
    const execution = service.start({
      requests: [input.request],
      variables: input.variables,
      approvedWriteRequestIds: input.approveWrite ? [input.request.id] : [],
      overrides: {},
    });
    return service.waitFor(execution.id);
  });
}
