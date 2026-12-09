import type { Execution, ExecutionListItem } from '@uatp/core';

/** In-memory store of recent executions (V1 has no database by design). */
export class ExecutionStore {
  readonly #items = new Map<string, Execution>();
  readonly #max: number;

  constructor(max: number) {
    this.#max = max;
  }

  save(execution: Execution): void {
    this.#items.set(execution.id, execution);
    while (this.#items.size > this.#max) {
      const oldest = [...this.#items.values()].find((e) => e.status === 'COMPLETED');
      if (!oldest) break;
      this.#items.delete(oldest.id);
    }
  }

  get(id: string): Execution | undefined {
    return this.#items.get(id);
  }

  list(): ExecutionListItem[] {
    return [...this.#items.values()]
      .reverse()
      .map(({ id, status, startedAt, finishedAt, summary }) => ({ id, status, startedAt, finishedAt, summary }));
  }
}
