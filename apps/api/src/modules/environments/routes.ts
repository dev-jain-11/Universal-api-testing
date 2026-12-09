import type { FastifyInstance } from 'fastify';
import { settingsInputSchema } from '@uatp/core';
import { parseOrThrow } from '../../http.ts';
import type { SettingsStore } from './settings-store.ts';

export function registerEnvironmentRoutes(app: FastifyInstance, store: SettingsStore): void {
  app.get('/api/settings', async () => store.getPublic());
  app.put('/api/settings', async (req) => store.update(parseOrThrow(settingsInputSchema, req.body)));
}
