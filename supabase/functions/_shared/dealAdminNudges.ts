/**
 * Deal Admin · daily nudge and escalation rules (pure, no I/O).
 *
 * - The Deal Manager gets one advisory in-app digest per business day of
 *   overdue deal tasks and approval cards pending more than 2 business days.
 * - An item is shown to account admins only after 3 nudges with no action,
 *   or straight away when it is high-risk or urgent. The Deal Manager stays
 *   the assignee; admins who are that Deal Manager are skipped.
 */
import { businessDaysBetween } from "./businessDays.ts";

export const APPROVAL_PENDING_BUSINESS_DAYS = 2;
export const NUDGES_BEFORE_ESCALATION = 3;
export const NUDGE_TRIGGER_KEY = "admin_agent.manager_nudge";
export const ESCALATION_TRIGGER_KEY = "admin_agent.admin_escalation";

export type NudgeItemType = "task" | "approval";
export type EscalationReason = "three_nudges" | "high_risk" | "urgent";

export interface MemberName {
  user_id: string;
  names: string[];
}

export interface NudgeItem {
  item_type: NudgeItemType;
  item_id: string;
  deal_id: string;
  deal_name: string;
  title: string;
  manager_user_id: string;
  /** Fingerprint of the fields a person changes when they act on the item. */
  state: string;
  urgent: boolean;
  high_risk: boolean;
}

const CLOSED_TASK_STATUSES = new Set(["complete", "completed", "done", "cancelled", "canceled", "archived"]);

function norm(v: unknown): string {
  return typeof v === "string" ? v.trim().toLowerCase().replace(/\s+/g, " ") : "";
}

/** Deals that never count anywhere (project rule) plus archived deals. */
export function isExcludedDeal(deal: { company?: string | null; status?: string | null; stage?: string | null }): boolean {
  const name = norm(deal.company);
  const status = norm(deal.status);
  if (status === "archived" || status === "archive" || norm(deal.stage) === "archived") return true;
  return name === "test-niki's store" || name === "example deal" || name.startsWith("test ");
}

/**
 * The Deal Manager as a real workspace member: the deal's manager name
 * matched exactly against member names, else the stored owner id when it
 * is a member. Never returns an id that is not in `members`.
 */
export function resolveDealManager(
  deal: { manager?: string | null; deal_owner_user_id?: string | null },
  members: MemberName[],
): string | null {
  const manager = norm(deal.manager);
  if (manager) {
    const hits = members.filter((m) => m.names.some((n) => norm(n) === manager));
    if (hits.length === 1) return hits[0].user_id;
    if (hits.length > 1) return null;
  }
  const owner = deal.deal_owner_user_id;
  if (owner && members.some((m) => m.user_id === owner)) return owner;
  return null;
}

export function isTaskOverdue(
  task: { due_date?: string | null; status?: string | null; archived_at?: string | null; completed_at?: string | null },
  todayYmd: string,
): boolean {
  if (!task.due_date || task.archived_at || task.completed_at) return false;
  if (CLOSED_TASK_STATUSES.has(norm(task.status))) return false;
  return String(task.due_date).slice(0, 10) < todayYmd;
}

export function isApprovalWaitingTooLong(
  card: { status?: string | null; created_at: string },
  now: Date,
): boolean {
  if (norm(card.status) !== "pending") return false;
  return businessDaysBetween(new Date(card.created_at), now) > APPROVAL_PENDING_BUSINESS_DAYS;
}

export function taskState(t: { status?: string | null; due_date?: string | null; assigned_to?: string | null }): string {
  return ["task", norm(t.status), String(t.due_date ?? "").slice(0, 10), t.assigned_to ?? ""].join("|");
}

export function approvalState(c: {
  status?: string | null;
  assigned_to?: string | null;
  edited_before_approval?: boolean | null;
  more_context_requested_at?: string | null;
  reassigned_from?: string | null;
}): string {
  return [
    "approval",
    norm(c.status),
    c.assigned_to ?? "",
    c.edited_before_approval ? "edited" : "",
    c.more_context_requested_at ?? "",
    c.reassigned_from ?? "",
  ].join("|");
}

export function isTaskUrgent(t: { priority?: string | null }): boolean {
  return norm(t.priority) === "urgent";
}

export function approvalFlags(c: { priority?: string | null; risk_level?: string | null }) {
  return { urgent: norm(c.priority) === "urgent", high_risk: norm(c.risk_level) === "high" };
}

/**
 * Whether an item should be shown to account admins now.
 * `priorNudgesInState` counts earlier nudges recorded while the item was in
 * its current state, so any action by the manager restarts the count.
 */
export function escalationReason(
  item: Pick<NudgeItem, "urgent" | "high_risk">,
  priorNudgesInState: number,
): EscalationReason | null {
  if (item.high_risk) return "high_risk";
  if (item.urgent) return "urgent";
  if (priorNudgesInState >= NUDGES_BEFORE_ESCALATION) return "three_nudges";
  return null;
}

/** Account admins who get visibility: everyone except the item's Deal Manager. */
export function adminsToNotify(adminUserIds: string[], managerUserId: string): string[] {
  return Array.from(new Set(adminUserIds)).filter((id) => id && id !== managerUserId);
}

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

export function managerDigest(items: NudgeItem[]): { title: string; body: string } {
  const tasks = items.filter((i) => i.item_type === "task").length;
  const cards = items.filter((i) => i.item_type === "approval").length;
  const parts: string[] = [];
  if (tasks) parts.push(plural(tasks, "overdue task", "overdue tasks"));
  if (cards) parts.push(plural(cards, "approval waiting", "approvals waiting"));
  const deals = Array.from(new Set(items.map((i) => i.deal_name).filter(Boolean)));
  const shown = deals.slice(0, 4).join(", ");
  const more = deals.length > 4 ? ` and ${deals.length - 4} more` : "";
  return {
    title: `${parts.join(" and ")} on your deals`,
    body: `A quick reminder when you have a moment${shown ? `: ${shown}${more}` : ""}.`,
  };
}

export function adminDigest(items: Array<NudgeItem & { reason: EscalationReason }>): { title: string; body: string } {
  const deals = Array.from(new Set(items.map((i) => i.deal_name).filter(Boolean)));
  const shown = deals.slice(0, 4).join(", ");
  const more = deals.length > 4 ? ` and ${deals.length - 4} more` : "";
  return {
    title: `${plural(items.length, "deal item needs", "deal items need")} admin visibility`,
    body: `Still open after reminders, or marked urgent or high-risk${shown ? `: ${shown}${more}` : ""}. The Deal Manager remains the assignee.`,
  };
}

/** Group items by manager, preserving order. */
export function groupByManager(items: NudgeItem[]): Map<string, NudgeItem[]> {
  const out = new Map<string, NudgeItem[]>();
  for (const it of items) {
    const list = out.get(it.manager_user_id) ?? [];
    list.push(it);
    out.set(it.manager_user_id, list);
  }
  return out;
}
