// The stored P&L reports behind the income series: the freshest copy of every
// period that overlaps the one on screen. Every refresh adds new report rows, so
// a single "newest 1,000" read would drop older months.
import type { SupabaseClient } from '@supabase/supabase-js';

const PAGE = 1000;
const REPORT_CHUNK = 200;

interface ReportKey {
  id: string;
  realm_id: string;
  period_start: string | null;
  period_end: string | null;
}

export interface LatestPlReport {
  realm_id: string;
  period_start: string | null;
  period_end: string | null;
  report_data: unknown;
}

export async function loadLatestPlReports(
  sb: SupabaseClient,
  realmIds: string[],
  start: string,
  end: string,
): Promise<LatestPlReport[]> {
  // Keys first (small), newest first, so only the winning report bodies are read.
  const latest = new Map<string, ReportKey>();
  for (let from = 0; ; ) {
    const { data, error } = await sb
      .from('quickbooks_reports')
      .select('id, realm_id, period_start, period_end')
      .eq('report_type', 'profit_and_loss')
      .in('realm_id', realmIds)
      .gte('period_end', start)
      .lte('period_start', end)
      .order('synced_at', { ascending: false })
      .order('id')
      .range(from, from + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as ReportKey[];
    if (rows.length === 0) break;
    for (const row of rows) {
      const key = `${row.realm_id}|${row.period_start}|${row.period_end}`;
      if (!latest.has(key)) latest.set(key, row);
    }
    from += rows.length;
  }

  const ids = [...latest.values()].map((row) => row.id);
  const out: LatestPlReport[] = [];
  for (let i = 0; i < ids.length; i += REPORT_CHUNK) {
    const { data, error } = await sb
      .from('quickbooks_reports')
      .select('realm_id, period_start, period_end, report_data')
      .in('id', ids.slice(i, i + REPORT_CHUNK));
    if (error) throw error;
    out.push(...((data ?? []) as LatestPlReport[]));
  }
  return out;
}
