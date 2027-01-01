import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadLatestPlReports } from './latestPlReports';

type Row = { id: string; realm_id: string; period_start: string; period_end: string; report_data: string };

/** Serves `rows` (already newest first) and caps every response at 1,000 rows. */
function cappedDb(rows: Row[]) {
  const query = () => {
    let matched = rows;
    let window: [number, number] = [0, 999];
    const q = {
      select: () => q,
      eq: () => q,
      gte: (_: string, v: string) => { matched = matched.filter((r) => r.period_end >= v); return q; },
      lte: (_: string, v: string) => { matched = matched.filter((r) => r.period_start <= v); return q; },
      in: (col: 'id' | 'realm_id', values: string[]) => { matched = matched.filter((r) => values.includes(r[col])); return q; },
      order: () => q,
      range: (a: number, b: number) => { window = [a, b]; return q; },
      then: (resolve: (v: unknown) => void) => resolve({ data: matched.slice(window[0], window[1] + 1).slice(0, 1000), error: null }),
    };
    return q;
  };
  return { from: query } as unknown as SupabaseClient;
}

describe('loadLatestPlReports', () => {
  it('still finds an older month behind more than 1,000 newer refreshes, and keeps the newest copy', async () => {
    const refreshed = Array.from({ length: 1500 }, (_, i) => ({
      id: `new-${i}`, realm_id: 'a', period_start: '2026-12-01', period_end: '2026-12-31', report_data: `dec-${i}`,
    }));
    const march = { id: 'march', realm_id: 'a', period_start: '2026-03-01', period_end: '2026-03-31', report_data: 'march' };

    const found = await loadLatestPlReports(cappedDb([...refreshed, march]), ['a'], '2026-01-01', '2026-12-31');

    expect(found.map((r) => r.report_data).sort()).toEqual(['dec-0', 'march']);
  });
});
