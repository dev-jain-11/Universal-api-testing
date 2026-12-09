import { useEffect, useState } from 'react';
import { api } from '../services/api';
import type { Execution, ExecutionListItem } from '../types';

/** Loads an execution and polls until it completes. */
export function useExecution(id: string | null) {
  const [execution, setExecution] = useState<Execution | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setExecution(null);
    setError(null);
    if (!id) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const next = await api.getExecution(id);
        if (cancelled) return;
        setExecution(next);
        if (next.status === 'RUNNING') timer = setTimeout(tick, 800);
      } catch (err) {
        if (!cancelled) setError((err as Error).message);
      }
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [id]);

  return { execution, error };
}

export function useExecutionList(refreshKey: unknown) {
  const [items, setItems] = useState<ExecutionListItem[]>([]);
  useEffect(() => {
    let cancelled = false;
    api
      .listExecutions()
      .then((list) => !cancelled && setItems(list))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);
  return items;
}
