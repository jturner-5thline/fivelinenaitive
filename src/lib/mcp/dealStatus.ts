import { STATUS_CONFIG, type DealStatus } from "../../types/deal";

/** The statuses the app offers, from the same list its status menus use. */
const DEAL_STATUSES = Object.keys(STATUS_CONFIG) as DealStatus[];

export const DEAL_STATUS_CHOICES = `${DEAL_STATUSES.map((id) => `${id} ("${STATUS_CONFIG[id].label}")`).join(", ")}, or null to clear`;

export const STATUS_NOTE_REQUIRED =
  "A status change needs a fresh status note: pass notes in the same call. Nothing was changed.";

/** A status id or display label in any case → the stored id (null clears). */
export function resolveDealStatus(input: string | null): { status: DealStatus | null } | { error: string } {
  if (input === null) return { status: null };
  const wanted = input.trim().toLowerCase();
  const status = DEAL_STATUSES.find((id) => id === wanted || STATUS_CONFIG[id].label.toLowerCase() === wanted);
  return status
    ? { status }
    : { error: `status: "${input}" is not a deal status. Valid values: ${DEAL_STATUS_CHOICES}. Nothing was changed.` };
}
