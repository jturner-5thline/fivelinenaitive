/**
 * "Distressed Debt" — a 5th Line-only, fully isolated pipeline. Deals can
 * never move into or out of it (enforced in the UI here and by a database
 * trigger), and its deals are excluded from Debt / Sales & BD metrics via
 * deal_class = 'distressed'.
 */
import type { DealStageOption } from '@/contexts/DealStagesContext';

export const DISTRESSED_DEBT_PIPELINE_NAME = 'Distressed Debt';
export const DISTRESSED_DEAL_CLASS = 'distressed' as const;

export const DISTRESSED_DEBT_STAGES: DealStageOption[] = [
  { id: 'dd-on-hold', label: 'On Hold', color: 'bg-gray-500' },
  { id: 'dd-initial-review', label: 'Initial Review', color: 'bg-slate-500' },
  { id: 'dd-preview', label: 'Preview', color: 'bg-blue-500' },
  { id: 'dd-nda-materials', label: 'NDA & Materials', color: 'bg-indigo-500' },
  { id: 'dd-offer-bid', label: 'Offer / Bid', color: 'bg-purple-500' },
  { id: 'dd-diligence-docs', label: 'Diligence & Docs', color: 'bg-amber-500' },
  { id: 'dd-closing', label: 'Closing', color: 'bg-teal-500' },
  { id: 'dd-closed-won', label: 'Closed Won', color: 'bg-green-500' },
  { id: 'dd-closed-lost', label: 'Closed Lost', color: 'bg-red-500' },
];

/** Stage a new Distressed Debt deal starts in (never On Hold, which is listed first). */
export const DISTRESSED_DEFAULT_STAGE_ID = 'dd-initial-review';

/**
 * Distressed Debt stages that mean the same as a generic stage. Closed and
 * on-hold checks compare against the generic ids, so they go through
 * genericStageId() to treat these stages the same way.
 */
const DISTRESSED_STAGE_EQUIVALENTS: Record<string, string> = {
  'dd-on-hold': 'on-hold',
  'dd-closed-won': 'closed-won',
  'dd-closed-lost': 'closed-lost',
};

export const DISTRESSED_ON_HOLD_STAGE_ID = 'dd-on-hold';
export const DISTRESSED_SUPPRESSED_STAGE_IDS = Object.keys(DISTRESSED_STAGE_EQUIVALENTS);

/** Maps a Distressed Debt closed / on-hold stage id to its generic id; any other id is returned unchanged. */
export function genericStageId<T extends string | null | undefined>(stage: T): T | string {
  if (!stage) return stage;
  return DISTRESSED_STAGE_EQUIVALENTS[stage.toLowerCase()] ?? stage;
}

export function isDistressedDebtPipeline(p?: { name?: string | null } | null): boolean {
  return (p?.name || '').trim().toLowerCase() === DISTRESSED_DEBT_PIPELINE_NAME.toLowerCase();
}

/**
 * Which pipelines a deal may be moved to. A Distressed Debt deal may only
 * "move" within its own pipeline; any other deal never sees Distressed Debt.
 */
export function allowedMoveTargets<P extends { id: string; name: string }>(
  pipelines: P[],
  currentPipelineId: string | null | undefined,
): P[] {
  const current = pipelines.find((p) => p.id === currentPipelineId);
  if (isDistressedDebtPipeline(current)) return pipelines.filter((p) => p.id === current!.id);
  return pipelines.filter((p) => !isDistressedDebtPipeline(p));
}
