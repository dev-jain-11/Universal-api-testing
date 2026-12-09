import type { FastifyInstance } from 'fastify';
import { CollectionParseError, parsePostmanCollection } from '@uatp/collection-parser';
import { isSensitivePath, isWriteMethod } from '@uatp/security';
import { HttpError } from '../../http.ts';

export function registerCollectionRoutes(app: FastifyInstance, maxBytes: number): void {
  /** Parses a Postman v2.1 collection. Nothing is executed here. */
  app.post('/api/collections/parse', { bodyLimit: maxBytes }, async (req) => {
    try {
      const parsed = parsePostmanCollection(req.body);
      return {
        ...parsed,
        requests: parsed.requests.map((r) => ({ ...r, isWrite: isWriteMethod(r.method), sensitive: isSensitivePath(r.path) })),
      };
    } catch (err) {
      if (err instanceof CollectionParseError) throw new HttpError(400, err.message);
      throw err;
    }
  });
}
