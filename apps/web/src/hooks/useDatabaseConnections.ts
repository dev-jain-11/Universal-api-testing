import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../services/api';
import type { PublicDatabaseConnection } from '../types';

export const describeError = (err: unknown): string => (err instanceof ApiError ? err.describe() : 'Cannot reach the UATP API. Is the server running?');

export function useDatabaseConnections() {
  const [connections, setConnections] = useState<PublicDatabaseConnection[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setConnections(await api.listDatabaseConnections());
      setError(null);
    } catch (err) {
      setError(describeError(err));
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  /** Replace or insert one connection after a save / re-test, keeping newest first. */
  const upsert = useCallback((c: PublicDatabaseConnection) => {
    setConnections((list) => {
      const rest = (list ?? []).filter((x) => x.id !== c.id);
      return [c, ...rest].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    });
  }, []);

  const remove = useCallback(async (id: string) => {
    await api.deleteDatabaseConnection(id);
    setConnections((list) => (list ?? []).filter((x) => x.id !== id));
  }, []);

  return { connections, error, reload, upsert, remove };
}
