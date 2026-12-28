/**
 * Read-only load of what `excludeOffTrackFees` needs, shared by the Cash Flow
 * page and the connector. Takes the caller's client so row-level security applies.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { EMPTY_OFF_TRACK_CONTEXT, type OffTrackContext, type OffTrackDeal } from './offTrackExclusion';

const PAGE = 1000;

/** Reads every row; the data API returns at most one page per request. */
async function allRows<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<T[]> {
  const out: T[] = [];
  for (;;) {
    const { data, error } = await page(out.length, out.length + PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

export async function fetchOffTrackContext(client: SupabaseClient, companyId: string): Promise<OffTrackContext> {
  const { data, error } = await client
    .from('deal_pipelines')
    .select('id, is_default, off_track_rules')
    .eq('company_id', companyId);
  if (error) throw new Error(error.message);
  const pipelines = (data ?? []) as Array<{ id: string; is_default: boolean; off_track_rules: boolean }>;
  const pipelineIds = pipelines.filter((p) => p.off_track_rules).map((p) => p.id);
  // Other workspaces have no Off Track rules and need no further reads.
  if (!pipelineIds.length) return EMPTY_OFF_TRACK_CONTEXT;

  const [deals, aliases] = await Promise.all([
    allRows<OffTrackDeal>((from, to) => client
      .from('deals').select('id, company, status, pipeline_id')
      .eq('company_id', companyId).order('id').range(from, to)),
    allRows<{ deal_id: string; alias: string }>((from, to) => client
      .from('deal_aliases').select('deal_id, alias').order('id').range(from, to)),
  ]);
  const known = new Set(deals.map((d) => d.id));
  return {
    deals,
    aliases: aliases.filter((a) => known.has(a.deal_id)),
    pipelineIds,
    defaultPipelineId: pipelines.find((p) => p.is_default)?.id ?? null,
  };
}
