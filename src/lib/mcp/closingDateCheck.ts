import type { SupabaseClient } from "@supabase/supabase-js";
import { closingDateBlockMessage, type ClosingDatePipeline } from "../closingDateRule";

/**
 * The closing-date rule's message when an update_deal call would break it, else
 * null. Reads only; a deal the caller cannot see is left to the normal "not
 * found" path.
 */
export async function closingDateBlocksUpdate(
  sb: SupabaseClient,
  dealId: string,
  input: { pipeline_id?: string; stage?: string; closing_date?: string | null; status?: string | null },
): Promise<string | null> {
  const { data: deal, error } = await sb.from("deals")
    .select("company_id, pipeline_id, stage, status, closing_date").eq("id", dealId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!deal) return null;
  const { data: rows, error: pipelineError } = await sb.from("deal_pipelines")
    .select("id, is_default, stages, closing_date_required_from_stage").eq("company_id", deal.company_id);
  if (pipelineError) throw new Error(pipelineError.message);
  const pipelines: ClosingDatePipeline[] = (rows ?? []).map((p) => ({
    id: p.id,
    isDefault: p.is_default,
    stages: Array.isArray(p.stages) ? p.stages : [],
    closingDateRequiredFrom: p.closing_date_required_from_stage,
  }));
  // A stage may be passed as its label; compare by id so re-saving the current stage is not a "move".
  const targetId = input.pipeline_id ?? deal.pipeline_id;
  const target = pipelines.find((p) => (targetId ? p.id === targetId : p.isDefault));
  const wanted = input.stage?.trim().toLowerCase();
  const stage = input.stage === undefined ? undefined
    : (target?.stages.find((s) => s.id === input.stage) ?? target?.stages.find((s) => s.label.trim().toLowerCase() === wanted))?.id ?? input.stage;
  return closingDateBlockMessage(
    pipelines,
    { pipelineId: deal.pipeline_id, stage: deal.stage, status: deal.status, closingDate: deal.closing_date },
    { pipelineId: input.pipeline_id, stage, status: input.status, closingDate: input.closing_date },
  );
}
