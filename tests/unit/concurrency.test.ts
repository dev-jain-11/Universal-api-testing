import { describe, expect, it } from 'vitest';
import { mapWithConcurrency } from '@uatp/request-engine';

describe('mapWithConcurrency', () => {
  it('never exceeds the limit and preserves order', async () => {
    let inFlight = 0;
    let peak = 0;
    const results = await mapWithConcurrency([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 10 + (n % 3) * 5));
      inFlight--;
      return n * 10;
    });
    expect(peak).toBe(3);
    expect(results.map((r) => (r.status === 'fulfilled' ? r.value : null))).toEqual([10, 20, 30, 40, 50, 60, 70]);
  });

  it('isolates failures so other items still run', async () => {
    const results = await mapWithConcurrency(['a', 'boom', 'c'], 2, async (s) => {
      if (s === 'boom') throw new Error('fail');
      return s;
    });
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
  });

  it('handles an empty list', async () => {
    expect(await mapWithConcurrency([], 5, async () => 1)).toEqual([]);
  });
});
