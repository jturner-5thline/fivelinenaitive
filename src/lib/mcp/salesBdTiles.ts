/**
 * Sales & BD page tiles for the read-only get_dashboard_tile_values tool.
 *
 * Period-independent lookups (meeting filter context, manual exclusions,
 * referral-source classification, active pipelines) are loaded once per
 * request; referral sources, NDA entries and TTM deals are read once for the
 * whole span and bucketed per period in memory. Calendar meetings are still
 * fetched once per period with that period's exact bounds — calendar-meetings-all
 * merges recurring instances per request, so a wide request would not equal
 * the page's per-period figure — but with bounded concurrency and a time
 * budget, so a slow period is reported as incomplete instead of failing the call.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ResolvedPeriod } from "./dashboardPeriods";
import { zonedTime } from "./dashboardPeriods";
import type { AnySupabase } from "../dashboardTiles/stageQueries";
import {
  fetchReferralCalendarCandidates, filterReferralMeetings, loadReferralMeetingFilterContext,
  type MeetingRow, type ReferralMeetingFilterContext,
} from "../dashboardTiles/referralMeetings";
import {
  computeReferralDealsOnBoard, computeTtmConversion, dealsCreatedWithin, fetchActivePipelineIds,
  fetchReferralNdaEntryRowsPaged, fetchTtmActiveDealsPaged, ttmAnchorFromTimeframeEnd, ttmWindow,
  type ActiveTtmDeal,
} from "../dashboardTiles/referralDeals";
import { fetchAll, loadReferralClassification } from "./referralClassification";
import { normalizeEntityName } from "../entityTitleMatch";
import { computeQualifiedReferralSources, fetchQualifiedReferralInputs, QUALIFIED_SOURCE_WINDOW_DAYS, type QualifiedReferralInputs } from "../dashboardTiles/qualifiedReferralSources";

export const SALES_BD_TZ = "America/Chicago";
export const SALES_BD_TILE_KEYS = [
  "meetings_with_referral_sources",
  "new_referral_sources_added",
  "qualified_referral_sources",
  "deals_and_dollars_on_board",
  "conversion_rate",
  "referred_deals",
] as const;
export type SalesBdTileKey = (typeof SALES_BD_TILE_KEYS)[number];

export interface SalesBdTile {
  tile_key: string; tile_label: string; value: number | string | null; unit: string; subtitle: string;
  definition: string; no_data_reason?: string; details?: Record<string, unknown>; rows?: unknown[]; rows_total?: number;
}

export interface SalesBdOptions {
  tiles?: string[];
  includeRows: boolean;
  rowsOffset: number;
  rowsLimit: number;
  /** Wall-clock budget for the whole request; periods not done by then are reported as incomplete. */
  budgetMs?: number;
  /** Calendar periods fetched at the same time per request. */
  calendarConcurrency?: number;
  now?: () => number;
}

export interface SalesBdIncomplete { period: string; tiles: string[]; reason: string }

const DEFAULT_BUDGET_MS = 110_000;
const DEFAULT_CALENDAR_CONCURRENCY = 3;

/** Outcome of one lookup: value when ok, otherwise the reason it is unavailable. */
type Settled<T> = { ok: boolean; value?: T; reason?: string };
const errText = (e: unknown) => (e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e));
async function settle<T>(run: () => Promise<T>): Promise<Settled<T>> {
  try { return { ok: true, value: await run() }; } catch (e) { return { ok: false, reason: errText(e) }; }
}

/** Validates a requested tile list; returns the keys to compute or an error message. */
export function resolveSalesBdTiles(tiles?: string[]): { keys: SalesBdTileKey[] } | { error: string } {
  if (!tiles?.length) return { keys: [...SALES_BD_TILE_KEYS] };
  const unknown = tiles.filter((t) => !(SALES_BD_TILE_KEYS as readonly string[]).includes(t));
  if (unknown.length) return { error: `Unknown tile key(s) for sales-bd-page: ${unknown.join(", ")}. Valid keys: ${SALES_BD_TILE_KEYS.join(", ")}.` };
  return { keys: SALES_BD_TILE_KEYS.filter((k) => tiles.includes(k)) };
}

/** Runs tasks with at most `limit` in flight; a task that cannot start before `deadline` gets `skipped`. */
export async function runPool<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>, skipped: (item: T) => R, deadline: number, now: () => number): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = now() >= deadline ? skipped(items[i]) : await task(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}

function page<T>(rows: T[], include: boolean, offset: number, limit: number) {
  return include ? { rows: rows.slice(offset, offset + limit), rows_total: rows.length } : {};
}

const inRange = (iso: string | null | undefined, start: Date, end: Date) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) && t >= start.getTime() && t <= end.getTime();
};

type NewSourceRow = { id: string; name: string | null; contact_name: string | null; company: string | null; channel?: string | null; created_at: string };

export async function salesBdTiles(
  sb: AnySupabase, userId: string, companyId: string, periods: ResolvedPeriod[], opts: SalesBdOptions,
): Promise<{ periods: Array<{ period: string; start: string; end: string; tiles: SalesBdTile[] }>; incomplete: SalesBdIncomplete[] }> {
  const now = opts.now ?? (() => Date.now());
  const deadline = now() + (opts.budgetMs ?? DEFAULT_BUDGET_MS);
  const resolvedTiles = resolveSalesBdTiles(opts.tiles);
  if ("error" in resolvedTiles) throw new Error(resolvedTiles.error);
  const want = new Set<SalesBdTileKey>(resolvedTiles.keys);
  const { includeRows: inc, rowsOffset: off, rowsLimit: lim } = opts;

  const windows = periods.map((p) => ({
    p, start: zonedTime(p.start, "00:00:00", SALES_BD_TZ), end: zonedTime(p.end, "23:59:59", SALES_BD_TZ),
  }));
  const spanStart = new Date(Math.min(...windows.map((w) => w.start.getTime())));
  const spanEnd = new Date(Math.max(...windows.map((w) => w.end.getTime())));
  const ttm = windows.map((w) => ttmWindow(ttmAnchorFromTimeframeEnd(w.p.end)));

  const needMeetings = want.has("meetings_with_referral_sources");
  const needSources = want.has("new_referral_sources_added");
  const needQualified = want.has("qualified_referral_sources");
  const needOnBoard = want.has("deals_and_dollars_on_board");
  const needConv = want.has("conversion_rate");

  const skippedShared = <T,>(): Promise<Settled<T>> => Promise.resolve({ ok: false, reason: "not_requested" });

  const calendarTask = async (w: (typeof windows)[number]): Promise<Settled<MeetingRow[]>> => {
    const remaining = deadline - now();
    if (remaining <= 0) return { ok: false, reason: "time_budget_exceeded: the request ran out of time before this period's calendar meetings were read" };
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(new Error("timed_out: calendar meetings for this period did not load within the request's time budget")); }, remaining);
    });
    try {
      return { ok: true, value: await Promise.race([fetchReferralCalendarCandidates(sb, companyId, w.start.toISOString(), w.end.toISOString(), controller.signal), timeout]) };
    } catch (e) {
      return { ok: false, reason: errText(e) };
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  const [calendarByPeriod, filterCtx, exclusions, newSourcesRows, classification, ndaRows, convDeals, qualifiedInputs] = await Promise.all([
    needMeetings
      ? runPool(windows, opts.calendarConcurrency ?? DEFAULT_CALENDAR_CONCURRENCY, calendarTask,
          () => ({ ok: false, reason: "time_budget_exceeded: the request ran out of time before this period's calendar meetings were read" }) as Settled<MeetingRow[]>, deadline, now)
      : Promise.resolve(windows.map(() => ({ ok: false, reason: "not_requested" }) as Settled<MeetingRow[]>)),
    needMeetings ? settle<ReferralMeetingFilterContext>(() => loadReferralMeetingFilterContext(sb, companyId)) : skippedShared<ReferralMeetingFilterContext>(),
    needMeetings ? settle(async () => {
      const { data, error } = await sb.from("referral_meeting_exclusions").select("meeting_id").eq("company_id", companyId);
      if (error) throw new Error(error.message);
      return new Set(((data ?? []) as Array<{ meeting_id: string }>).map((r) => r.meeting_id));
    }) : skippedShared<Set<string>>(),
    needSources ? settle(() => fetchAll<NewSourceRow>((f, t) =>
      sb.from("referral_sources").select("id, name, contact_name, company, channel, created_at").eq("company_id", companyId)
        .gte("created_at", spanStart.toISOString()).lte("created_at", spanEnd.toISOString())
        .order("created_at", { ascending: false }).order("id", { ascending: true }).range(f, t))) : skippedShared<NewSourceRow[]>(),
    needSources ? settle(() => loadReferralClassification(sb as unknown as SupabaseClient, companyId, userId)) : skippedShared<Awaited<ReturnType<typeof loadReferralClassification>>>(),
    needOnBoard ? settle(() => fetchReferralNdaEntryRowsPaged(sb, companyId, spanStart, spanEnd)) : skippedShared<unknown[]>(),
    needConv ? settle(async () => {
      const pipelineIds = await fetchActivePipelineIds(sb, companyId);
      if (!pipelineIds.length) return [] as ActiveTtmDeal[];
      const since = new Date(Math.min(...ttm.map((x) => x.since.getTime())));
      const until = new Date(Math.max(...ttm.map((x) => x.until.getTime())));
      return fetchTtmActiveDealsPaged(sb, companyId, pipelineIds, since.toISOString(), until.toISOString());
    }) : skippedShared<ActiveTtmDeal[]>(),
    needQualified ? settle(() => fetchQualifiedReferralInputs(sb, companyId)) : skippedShared<QualifiedReferralInputs>(),
  ]);

  // Meetings per period (filter context applied once per period's candidates).
  const meetingsByPeriod: Array<Settled<{ visible: MeetingRow[]; removed: number }>> = windows.map((_, i) => {
    if (!needMeetings) return { ok: false, reason: "not_requested" };
    const cal = calendarByPeriod[i];
    if (!cal.ok) return { ok: false, reason: cal.reason };
    if (!filterCtx.ok) return { ok: false, reason: `meeting_filters_unavailable: ${filterCtx.reason}` };
    if (!exclusions.ok) return { ok: false, reason: `manual_exclusions_unavailable: ${exclusions.reason}` };
    const meetings = cal.value.length ? filterReferralMeetings(cal.value, filterCtx.value) : [];
    const visible = meetings.filter((m) => !exclusions.value.has(m.id)).sort((a, b) => (b.started_at || "").localeCompare(a.started_at || ""));
    return { ok: true, value: { visible, removed: meetings.length - visible.length } };
  });

  const contactNames = new Map<string, string>();
  if (inc && needMeetings) {
    const ids = [...new Set(meetingsByPeriod.flatMap((m) => (m.ok ? m.value.visible.map((v) => v.matched_contact_id) : [])).filter((v): v is string => !!v))];
    for (let i = 0; i < ids.length && now() < deadline; i += 100) {
      const { data } = await sb.from("contacts").select("id, full_name, email").in("id", ids.slice(i, i + 100));
      for (const c of (data ?? []) as Array<{ id: string; full_name: string | null; email: string | null }>) contactNames.set(c.id, c.full_name || c.email || c.id);
    }
  }

  const tiered = classification.ok
    ? new Set(classification.value.classified.filter((s) => s.stage !== "Nurturing").map((s) => normalizeEntityName(s.name || "")))
    : null;

  const incomplete: SalesBdIncomplete[] = [];
  const out = windows.map((w, i) => {
    const TZ = `Period boundaries are ${w.p.start} 00:00:00 → ${w.p.end} 23:59:59 ${SALES_BD_TZ} (the dashboard uses the viewer's browser time zone).`;
    const failed: Array<{ key: string; reason: string }> = [];
    const notComputed = (key: string, reason: string) => { failed.push({ key, reason }); return { value: null, no_data_reason: `not_computed: ${reason}` }; };
    const tiles: SalesBdTile[] = [];

    if (needMeetings) {
      const base = {
        tile_key: "meetings_with_referral_sources", tile_label: "Meetings w/ Existing Referral Sources", unit: "count",
        subtitle: "meetings held in selected timeframe",
        definition: `Synced calendar meetings (calendar-meetings-all, approved team calendars) in the period, excluding sales calls ("<> 5th Line"), deal syncs, blocks, attendee-less holds, internal-only meetings, meetings whose title names a client deal, meetings with client attendee domains, and manual removals in referral_meeting_exclusions. Includes lender/funding-source BD calls only when title and description/notes contain neither the whole word deal/deals nor a deal name from any workspace pipeline; details separate BD Calls and Lender BD Calls. ${TZ}`,
      };
      const m = meetingsByPeriod[i];
      if (m.ok) {
        tiles.push({ ...base, value: m.value.visible.length, details: { removed_by_exclusion: m.value.removed, bd_calls_count: m.value.visible.filter((v) => v.call_type === "bd").length, lender_bd_calls_count: m.value.visible.filter((v) => v.call_type === "lender_bd").length },
          ...page(m.value.visible.map((v) => ({
            id: v.id, title: v.title, call_type: v.call_type, start: v.started_at, organizer: v.organizer_email ?? null, internal_attendees: v.internal_emails ?? [],
            matched_contact_id: v.matched_contact_id, matched_contact: v.matched_contact_id ? contactNames.get(v.matched_contact_id) ?? null : null,
            matched_crm_company_id: v.matched_crm_company_id,
          })), inc, off, lim) });
      } else tiles.push({ ...base, ...notComputed(base.tile_key, m.reason) });
    }

    if (needSources) {
      const base = {
        tile_key: "new_referral_sources_added", tile_label: "New Referral Sources Added", unit: "count", subtitle: "added in selected timeframe",
        definition: `referral_sources rows for the company with created_at in the period, keeping only sources still in the Nurturing stage (names already at Tier 3/2/1 are excluded). "Added" = referral_sources.created_at. ${TZ}`,
      };
      if (newSourcesRows.ok && tiered) {
        const rows = newSourcesRows.value
          .filter((s) => inRange(s.created_at, w.start, w.end))
          .filter((s) => { const n = normalizeEntityName(s.name || s.contact_name || ""); return !!n && !tiered.has(n); });
        tiles.push({ ...base, value: rows.length,
          ...page(rows.map((s) => ({ id: s.id, name: s.name || s.contact_name, company: s.company, added_at: s.created_at })), inc, off, lim) });
      } else tiles.push({ ...base, ...notComputed(base.tile_key, !newSourcesRows.ok ? newSourcesRows.reason : !classification.ok ? `classification_unavailable: ${classification.reason}` : "unavailable") });
    }

    if (needQualified) {
      const base = {
        tile_key: "qualified_referral_sources", tile_label: "Qualified Referral Sources", unit: "count",
        subtitle: `deal on the board · sent within ${QUALIFIED_SOURCE_WINDOW_DAYS} days of addition`,
        definition: `Referral sources (referral_sources rows for the company, one per name, added at the earliest created_at) qualified by the first deal they sent over that went on the board (first entry into NDA / Needs List Sent on the Active Pipeline, else the closest later stage). That deal must have been created (sent over) on or after the source was added and no more than ${QUALIFIED_SOURCE_WINDOW_DAYS} days later, and the source counts in the period containing the deal's creation date. Deals that never reached the board are ignored; an earlier on-the-board deal cannot be replaced by a later one. A deal belongs to a source when its Referred by contact or name matches; test deals are excluded. Tiered sources are included. Rows carry first_referral_at (sent over) and on_board_at. details.sources_added counts sources added in the period; details.still_in_window counts those with no deal on the board yet and time remaining in their ${QUALIFIED_SOURCE_WINDOW_DAYS} days. ${TZ}`,
      };
      if (qualifiedInputs.ok) {
        const q = computeQualifiedReferralSources(qualifiedInputs.value, w.start, w.end, new Date(now()));
        tiles.push({ ...base, value: q.qualified.length,
          details: { sources_added: q.sourcesAdded, still_in_window: q.stillInWindow, window_days: QUALIFIED_SOURCE_WINDOW_DAYS },
          ...page(q.qualified, inc, off, lim) });
      } else tiles.push({ ...base, ...notComputed(base.tile_key, qualifiedInputs.reason) });
    }

    if (needOnBoard) {
      const base = {
        tile_key: "deals_and_dollars_on_board", tile_label: "Deals & Dollars on the Board", unit: "count",
        definition: `Referral-sourced deals (Referred by set, or Sourced Via starts with "Referral") with a stage_enter into ndaneeds-list-sent on the Active Pipeline in the period, excluding John Moffitt-owned/authored entries and test deals, deduped by deal and company name. ${TZ}`,
      };
      if (ndaRows.ok) {
        const onBoard = computeReferralDealsOnBoard((ndaRows.value as Array<{ changed_at: string }>).filter((r) => inRange(r.changed_at, w.start, w.end)));
        const totalValue = onBoard.reduce((s, d) => s + (Number(d.value) || 0), 0);
        tiles.push({ ...base, value: onBoard.length, subtitle: `entered NDA / Needs List Sent · $${Math.round(totalValue).toLocaleString("en-US")}`,
          details: { dollars: totalValue },
          ...page(onBoard.map((d) => ({ deal_id: d.id, company: d.company, value: d.value, stage: d.stage, referred_by: d.referred_by, entered_at: d.created_at })), inc, off, lim) });
      } else tiles.push({ ...base, subtitle: "entered NDA / Needs List Sent", ...notComputed(base.tile_key, ndaRows.reason) });
    }

    if (needConv) {
      const win = ttm[i];
      const base = {
        tile_key: "conversion_rate", tile_label: "Conversion Rate", unit: "percent", subtitle: "trailing 12 months",
        definition: "Active-pipeline deals (default pipeline or name containing \"active\") created in the 12 months ending at the period end (capped at now) with Sourced Via starting \"Referral\"; numerator = those whose current stage is Final Credit Items or later. Independent of the period start.",
      };
      if (convDeals.ok) {
        const conv = computeTtmConversion(dealsCreatedWithin(convDeals.value, win.since, win.until), "referral");
        tiles.push({ ...base, value: conv.rate == null ? null : Math.round(conv.rate * 1000) / 10,
          ...(conv.rate == null ? { no_data_reason: "no_referral_deals_in_ttm" } : {}),
          details: { numerator: conv.numerator, denominator: conv.denominator, window: { since: win.since.toISOString(), until: win.until.toISOString() } } });
      } else tiles.push({ ...base, ...notComputed(base.tile_key, convDeals.reason), details: { window: { since: win.since.toISOString(), until: win.until.toISOString() } } });
    }

    if (want.has("referred_deals")) {
      tiles.push({ tile_key: "referred_deals", tile_label: "Referred Deals", value: null, unit: "count", subtitle: "by referral source",
        definition: "Deal count and volume attributed to referral sources by the app's referral-source hook (effective-activity-date attribution).",
        no_data_reason: "not_yet_exposed: this tile's calculation lives only in the browser hook and has not been shared with the connector; use list_referral_partners or the dashboard." });
    }

    if (failed.length) {
      const reasons = [...new Set(failed.map((f) => f.reason))];
      incomplete.push({ period: w.p.period, tiles: failed.map((f) => f.key), reason: reasons.join("; ") });
    }
    return { period: w.p.period, start: w.p.start, end: w.p.end, tiles };
  });

  return { periods: out, incomplete };
}
