/**
 * Sales & BD "Qualified Referral Sources" — shared by the Sales & BD tile and
 * the read-only get_dashboard_tile_values tool. Read-only, relative imports only.
 *
 * A referral source qualifies through the first deal it sent over that went on
 * the board (entered NDA / Needs List Sent on the Active Pipeline, else the
 * closest later stage). That deal must have been sent over (created) on or
 * after the source was added and no more than 90 days later. The selected
 * period contains the date the deal was sent over, not the date the source was
 * added. Deals that never reach the board are ignored.
 */
import type { AnySupabase } from "./stageQueries";
import { earliestNdaEntries, type NdaHistoryRow } from "../referralNdaEntry";
import { normalizeEntityName } from "../entityTitleMatch";
import { isExcludedDealName } from "../../utils/excludedDeals";

export const QUALIFIED_SOURCE_WINDOW_DAYS = 90;
const DAY_MS = 86_400_000;
const PAGE = 1000;
const ID_CHUNK = 40;

export interface QualifiedSourceRecord {
  id: string;
  name: string | null;
  contact_name: string | null;
  contact_id: string | null;
  company: string | null;
  channel: string | null;
  created_at: string;
}

export interface QualifiedSourceDeal {
  id: string;
  company: string | null;
  referred_by: string | null;
  referred_by_contact_id: string | null;
  created_at: string;
  pipeline_id?: string | null;
}

export interface QualifiedReferralInputs {
  sources: QualifiedSourceRecord[];
  deals: QualifiedSourceDeal[];
  /** deal id → date the deal went on the board. */
  boardAt: Map<string, string>;
}

export interface QualifiedReferralSource {
  id: string;
  name: string;
  company: string | null;
  channel: string | null;
  added_at: string;
  deal_id: string;
  deal_company: string | null;
  /** Date the qualifying deal was sent over (created). */
  first_referral_at: string;
  days_to_first_referral: number;
  /** Date that deal went on the board. */
  on_board_at: string;
}

export interface QualifiedReferralResult {
  qualified: QualifiedReferralSource[];
  /** Distinct sources added in the period. */
  sourcesAdded: number;
  /** Added in the period, no deal on the board yet, and still inside their 90 days. */
  stillInWindow: number;
}

async function readAll<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < 50000; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

/** Every referral source, referred deal and board-entry date for the workspace (period-independent). */
export async function fetchQualifiedReferralInputs(sb: AnySupabase, companyId: string): Promise<QualifiedReferralInputs> {
  const [sources, deals, pipelinesRes] = await Promise.all([
    readAll<QualifiedSourceRecord>((f, t) =>
      sb.from("referral_sources").select("id, name, contact_name, contact_id, company, channel, created_at")
        .eq("company_id", companyId).order("id", { ascending: true }).range(f, t)),
    readAll<QualifiedSourceDeal>((f, t) =>
      sb.from("deals").select("id, company, referred_by, referred_by_contact_id, created_at, pipeline_id")
        .eq("company_id", companyId)
        .or("referred_by.not.is.null,referred_by_contact_id.not.is.null")
        .order("id", { ascending: true }).range(f, t)),
    sb.from("deal_pipelines").select("id, is_default").eq("company_id", companyId),
  ]);
  if (pipelinesRes.error) throw new Error(pipelinesRes.error.message);
  const activeIds = new Set(
    ((pipelinesRes.data ?? []) as Array<{ id: string; is_default: boolean | null }>).filter((p) => p.is_default).map((p) => p.id),
  );
  const history: NdaHistoryRow[] = [];
  const ids = deals.map((d) => d.id);
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const chunk = ids.slice(i, i + ID_CHUNK);
    history.push(...await readAll<NdaHistoryRow>((f, t) =>
      sb.from("deal_stage_history").select("id, deal_id, changed_at, pipeline_id, to_stage_id, to_stage")
        .eq("event_type", "stage_enter").in("deal_id", chunk).order("id", { ascending: true }).range(f, t)));
  }
  const boardAt = earliestNdaEntries(history, activeIds, new Map(deals.map((d) => [d.id, d.pipeline_id ?? null])));
  return { sources, deals, boardAt };
}

/** Sources whose first on-the-board deal was sent over between start and end (null = unbounded). Pure. */
export function computeQualifiedReferralSources(
  inputs: QualifiedReferralInputs, start: Date | null, end: Date | null, now: Date = new Date(),
): QualifiedReferralResult {
  // One source per name: the earliest record is the date it was added.
  const byName = new Map<string, { first: QualifiedSourceRecord; contactIds: Set<string> }>();
  for (const s of inputs.sources) {
    const key = normalizeEntityName(s.name || s.contact_name || "");
    if (!key || !s.created_at) continue;
    const entry = byName.get(key) ?? { first: s, contactIds: new Set<string>() };
    if (s.created_at < entry.first.created_at) entry.first = s;
    if (s.contact_id) entry.contactIds.add(s.contact_id);
    byName.set(key, entry);
  }

  const dealsByName = new Map<string, QualifiedSourceDeal[]>();
  const dealsByContact = new Map<string, QualifiedSourceDeal[]>();
  const push = (m: Map<string, QualifiedSourceDeal[]>, k: string, d: QualifiedSourceDeal) => { const l = m.get(k); if (l) l.push(d); else m.set(k, [d]); };
  for (const d of inputs.deals) {
    // Only deals that went on the board can qualify a source.
    const boardMs = Date.parse(inputs.boardAt.get(d.id) ?? "");
    if (isExcludedDealName(d.company) || !Number.isFinite(Date.parse(d.created_at))) continue;
    if (!Number.isFinite(boardMs) || boardMs > now.getTime()) continue;
    const key = normalizeEntityName(d.referred_by || "");
    if (key) push(dealsByName, key, d);
    if (d.referred_by_contact_id) push(dealsByContact, d.referred_by_contact_id, d);
  }

  const qualified: QualifiedReferralSource[] = [];
  let sourcesAdded = 0;
  let stillInWindow = 0;
  for (const [key, { first, contactIds }] of byName) {
    const addedMs = Date.parse(first.created_at);
    if (!Number.isFinite(addedMs)) continue;
    const addedInPeriod = (!start || addedMs >= start.getTime()) && (!end || addedMs <= end.getTime());
    if (addedInPeriod) sourcesAdded += 1;
    const deadline = addedMs + QUALIFIED_SOURCE_WINDOW_DAYS * DAY_MS;
    const candidates = new Map<string, QualifiedSourceDeal>();
    for (const d of dealsByName.get(key) ?? []) candidates.set(d.id, d);
    for (const cid of contactIds) for (const d of dealsByContact.get(cid) ?? []) candidates.set(d.id, d);
    let best: { deal: QualifiedSourceDeal; at: string; ms: number } | null = null;
    for (const d of candidates.values()) {
      const at = d.created_at;
      const ms = Date.parse(at);
      if (!Number.isFinite(ms) || ms > now.getTime()) continue;
      if (!best || ms < best.ms) best = { deal: d, at, ms };
    }
    const qualifies = best && best.ms >= addedMs && best.ms <= deadline;
    if (qualifies && (!start || best.ms >= start.getTime()) && (!end || best.ms <= end.getTime())) {
      qualified.push({
        id: first.id, name: (first.name || first.contact_name || "").trim(), company: first.company, channel: first.channel,
        added_at: first.created_at, deal_id: best.deal.id, deal_company: best.deal.company, first_referral_at: best.at,
        days_to_first_referral: Math.floor((best.ms - addedMs) / DAY_MS),
        on_board_at: inputs.boardAt.get(best.deal.id)!,
      });
    } else if (!best && addedInPeriod && now.getTime() >= addedMs && now.getTime() <= deadline) stillInWindow += 1;
  }
  qualified.sort((a, b) => b.first_referral_at.localeCompare(a.first_referral_at));
  return { qualified, sourcesAdded, stillInWindow };
}
