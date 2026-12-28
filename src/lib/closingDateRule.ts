/**
 * "A closing date is required from this stage onwards" (5th Line's Active Deals
 * pipeline: from Proposal Issued). The pipeline row carries the first stage in
 * `closing_date_required_from_stage`; the `trg_deals_require_closing_date`
 * database trigger enforces the same rule for every write path, so change both
 * together. Client-agnostic: used by the app and the connector.
 */
export const CLOSING_DATE_REQUIRED_MESSAGE = 'Add a closing date before moving to this stage.';

const EXEMPT_STAGE_IDS = ['on-hold', 'closed-won', 'closed-lost'];
const EXEMPT_STAGE_LABELS = ['deal/diligence paused/on hold', 'client paused deal', 'closed won', 'closed lost'];

export interface ClosingDatePipeline {
  id: string;
  isDefault?: boolean;
  stages: ReadonlyArray<{ id: string; label: string }>;
  closingDateRequiredFrom?: string | null;
}

export interface ClosingDateState {
  pipelineId?: string | null;
  stage?: string | null;
  closingDate?: string | null;
}

/** A deal without a pipeline counts as being in the default pipeline, as on the board. */
function pipelineFor(pipelines: ReadonlyArray<ClosingDatePipeline>, pipelineId: string | null | undefined) {
  return pipelines.find((p) => (pipelineId ? p.id === pipelineId : p.isDefault));
}

export function stageRequiresClosingDate(
  pipelines: ReadonlyArray<ClosingDatePipeline>,
  pipelineId: string | null | undefined,
  stage: string | null | undefined,
): boolean {
  const pipeline = pipelineFor(pipelines, pipelineId);
  if (!pipeline?.closingDateRequiredFrom || !stage) return false;
  const first = pipeline.stages.findIndex((s) => s.id === pipeline.closingDateRequiredFrom);
  const wanted = stage.trim().toLowerCase();
  const index = pipeline.stages.findIndex((s) => s.id === stage || s.label.trim().toLowerCase() === wanted);
  if (first < 0 || index < first) return false;
  const hit = pipeline.stages[index];
  return !EXEMPT_STAGE_IDS.includes(hit.id) && !EXEMPT_STAGE_LABELS.includes(hit.label.trim().toLowerCase());
}

/**
 * Whether saving `patch` must be refused. Pass `before = null` for a new deal.
 * Only the keys present in `patch` change. A deal that already sits in a
 * required stage without a date stays editable until it is moved.
 */
export function isClosingDateBlocked(
  pipelines: ReadonlyArray<ClosingDatePipeline>,
  before: ClosingDateState | null,
  patch: ClosingDateState,
): boolean {
  const pick = (key: keyof ClosingDateState) => (patch[key] !== undefined ? patch[key] : before?.[key]) || null;
  const stage = pick('stage');
  const pipelineId = pick('pipelineId');
  if (pick('closingDate')) return false;
  if (before && !before.closingDate && stage === (before.stage || null) && pipelineId === (before.pipelineId || null)) {
    return false;
  }
  return stageRequiresClosingDate(pipelines, pipelineId, stage);
}

export function isClosingDateError(error: unknown): boolean {
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' && message.includes(CLOSING_DATE_REQUIRED_MESSAGE);
}
