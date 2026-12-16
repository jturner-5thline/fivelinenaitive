/**
 * Monthly Cash Balance by Entity: each QuickBooks entity's "Total Bank
 * Accounts" on its stored month-end Balance Sheet. Shared by the Controller
 * Dashboard card and the read-only connector tool. Read-only and import-safe
 * (relative imports only); nothing here estimates, carries forward or
 * interpolates a missing month.
 */
import type { AnySupabase } from "./stageQueries";
import { QBO_ENTITY_BY_KEY } from "../../config/qboEntities";

/* eslint-disable @typescript-eslint/no-explicit-any */

export const CASH_HISTORY_START_MONTH = "2025-01";
/** Same zone the balance-sheet job uses to decide that a month has closed. */
export const CASH_TIME_ZONE = "America/Chicago";

export const NO_SHEET_NOTE = "No QBO balance sheet for this month-end";
export const NO_BANK_TOTAL_NOTE = "QBO balance sheet for this month-end has no Total Bank Accounts line";
export const NO_MTD_SHEET_NOTE = "No QBO balance sheet synced yet this month";

export interface CashEntity {
  realmId: string;
  name: string;
  color: string;
}

/** Display names and fixed colors, in the order the chart stacks them. */
export const CASH_ENTITIES: CashEntity[] = [
  { realmId: QBO_ENTITY_BY_KEY.capital.realmId, name: "5th Line Capital", color: "#21C3C2" },
  { realmId: QBO_ENTITY_BY_KEY.debt.realmId, name: "5th Line Capital Advisors", color: "#5B8DEF" },
  { realmId: QBO_ENTITY_BY_KEY.tech.realmId, name: "5th Line Technologies", color: "#A78BFA" },
  { realmId: QBO_ENTITY_BY_KEY.finserv.realmId, name: "5th Line Financial Services", color: "#E8B04A" },
];

export interface CashPoint {
  realmId: string;
  entityName: string;
  /** Total Bank Accounts, or null when there is no usable balance sheet. */
  cash: number | null;
  /** period_end of the balance sheet the figure came from. */
  sourcePeriodEnd: string | null;
  syncedAt: string | null;
  reportBasis: string | null;
  /** Why `cash` is null. */
  note: string | null;
}

export interface CashMonth {
  /** YYYY-MM */
  month: string;
  monthEnd: string;
  /** "Jan 2025", or "Dec 2026 (as of Dec 16)" for the open month. */
  label: string;
  isMonthToDate: boolean;
  /** Latest balance-sheet date used for the open month. */
  asOf: string | null;
  points: CashPoint[];
}

export interface CashSeries {
  today: string;
  lastSyncedAt: string | null;
  months: CashMonth[];
}

export interface BalanceSheetMeta {
  id: string;
  realm_id: string;
  period_end: string | null;
  synced_at: string | null;
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Calendar date (YYYY-MM-DD) of `at` in the business time zone. */
export function cashLocalDate(at: Date, timeZone: string = CASH_TIME_ZONE): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

/** Last calendar day of a YYYY-MM month. */
export function cashMonthEnd(month: string): string {
  const [year, m] = month.split("-").map(Number);
  return new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10);
}

/** Every YYYY-MM from `first` through `last`, inclusive. */
export function cashMonths(first: string, last: string): string[] {
  const out: string[] = [];
  let [year, m] = first.split("-").map(Number);
  for (;;) {
    const key = `${year}-${String(m).padStart(2, "0")}`;
    if (key > last) return out;
    out.push(key);
    m += 1;
    if (m > 12) { m = 1; year += 1; }
  }
}

const monthLabel = (month: string) => `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
const dayLabel = (date: string) => `${MONTH_NAMES[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8, 10))}`;

const norm = (value: unknown) => String(value ?? "").trim().toLowerCase();

/**
 * "Total Bank Accounts" from a stored QBO Balance Sheet. The section is found
 * anywhere in the report by its QBO group ("BankAccounts") or its labels
 * ("Bank Accounts" / "Total Bank Accounts"), never by position. Null when the
 * section or a numeric total is absent.
 */
export function extractTotalBankAccounts(report: unknown): number | null {
  const visit = (rows: unknown): number | null | undefined => {
    if (!Array.isArray(rows)) return undefined;
    for (const row of rows as any[]) {
      if (!row || typeof row !== "object") continue;
      const isBank =
        row.group === "BankAccounts" ||
        norm(row.Header?.ColData?.[0]?.value) === "bank accounts" ||
        norm(row.Summary?.ColData?.[0]?.value) === "total bank accounts";
      if (isBank) {
        const raw = row.Summary?.ColData?.[1]?.value;
        if (raw == null || String(raw).trim() === "") return null;
        const amount = Number(String(raw).replace(/,/g, ""));
        return Number.isFinite(amount) ? amount : null;
      }
      const nested = visit(row.Rows?.Row);
      if (nested !== undefined) return nested;
    }
    return undefined;
  };
  const found = visit((report as any)?.Rows?.Row);
  return found === undefined ? null : found;
}

const later = (a: BalanceSheetMeta, b: BalanceSheetMeta | undefined) =>
  !b || (a.period_end ?? "") > (b.period_end ?? "") ||
  ((a.period_end ?? "") === (b.period_end ?? "") && (a.synced_at ?? "") > (b.synced_at ?? ""));

/**
 * The balance sheet each entity/month reads, keyed `realm:YYYY-MM`.
 * - Closed month: the newest sheet dated that month-end and taken after the
 *   month closed (a sheet stored earlier is a forecast of the month-end, not it).
 * - Open month: the newest sheet dated within the month, not after its own sync date.
 */
export function pickCashSources(rows: BalanceSheetMeta[], now: Date, timeZone: string = CASH_TIME_ZONE): Map<string, BalanceSheetMeta> {
  const today = cashLocalDate(now, timeZone);
  const openMonth = today.slice(0, 7);
  const picked = new Map<string, BalanceSheetMeta>();
  for (const row of rows) {
    if (!row.period_end || !row.synced_at) continue;
    const synced = new Date(row.synced_at);
    if (Number.isNaN(synced.getTime())) continue;
    const syncedDay = cashLocalDate(synced, timeZone);
    const month = row.period_end.slice(0, 7);
    const key = `${row.realm_id}:${month}`;
    if (month === openMonth) {
      if (row.period_end > today || row.period_end > syncedDay) continue;
    } else if (row.period_end !== cashMonthEnd(month) || syncedDay <= row.period_end) {
      continue;
    }
    if (later(row, picked.get(key))) picked.set(key, row);
  }
  return picked;
}

export function buildCashSeries(
  sources: Map<string, BalanceSheetMeta>,
  reportsById: Map<string, unknown>,
  now: Date,
  options: { startMonth?: string; timeZone?: string } = {},
): CashSeries {
  const timeZone = options.timeZone ?? CASH_TIME_ZONE;
  const today = cashLocalDate(now, timeZone);
  const openMonth = today.slice(0, 7);
  let lastSyncedAt: string | null = null;

  const months = cashMonths(options.startMonth ?? CASH_HISTORY_START_MONTH, openMonth).map((month): CashMonth => {
    const isMonthToDate = month === openMonth;
    const points = CASH_ENTITIES.map((entity): CashPoint => {
      const source = sources.get(`${entity.realmId}:${month}`);
      const base = { realmId: entity.realmId, entityName: entity.name };
      if (!source || !reportsById.has(source.id)) {
        return { ...base, cash: null, sourcePeriodEnd: null, syncedAt: null, reportBasis: null, note: isMonthToDate ? NO_MTD_SHEET_NOTE : NO_SHEET_NOTE };
      }
      const report = reportsById.get(source.id) as any;
      const cash = extractTotalBankAccounts(report);
      if (source.synced_at && (!lastSyncedAt || source.synced_at > lastSyncedAt)) lastSyncedAt = source.synced_at;
      return {
        ...base,
        cash,
        sourcePeriodEnd: source.period_end,
        syncedAt: source.synced_at,
        reportBasis: report?.Header?.ReportBasis ?? null,
        note: cash == null ? NO_BANK_TOTAL_NOTE : null,
      };
    });
    const asOf = isMonthToDate
      ? points.reduce<string | null>((max, p) => (p.sourcePeriodEnd && (!max || p.sourcePeriodEnd > max) ? p.sourcePeriodEnd : max), null)
      : null;
    return {
      month,
      monthEnd: cashMonthEnd(month),
      label: isMonthToDate ? `${monthLabel(month)} (${asOf ? `as of ${dayLabel(asOf)}` : "month-to-date"})` : monthLabel(month),
      isMonthToDate,
      asOf,
      points,
    };
  });
  return { today, lastSyncedAt, months };
}

export interface CashTotal {
  /** Sum of the visible entities that have a figure; null when none has. */
  total: number | null;
  /** Visible entities without a figure for the month. */
  missing: string[];
  shown: number;
}

/** Total over the visible entities only; missing entities are never filled in. */
export function cashTotal(month: CashMonth, visibleRealmIds?: Iterable<string>): CashTotal {
  const visible = visibleRealmIds ? new Set(visibleRealmIds) : null;
  const points = month.points.filter((p) => !visible || visible.has(p.realmId));
  const withCash = points.filter((p) => p.cash != null);
  return {
    total: withCash.length ? Math.round(withCash.reduce((sum, p) => sum + (p.cash as number), 0) * 100) / 100 : null,
    missing: points.filter((p) => p.cash == null).map((p) => p.entityName),
    shown: points.length,
  };
}

const PAGE = 1000;
async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as T[]));
    if ((data ?? []).length < PAGE) return out;
  }
}

/** Reads the stored balance sheets under the caller's access and builds the series. Never writes. */
export async function fetchCashBalanceSeries(sb: AnySupabase, now: Date = new Date(), options: { startMonth?: string } = {}): Promise<CashSeries> {
  const startMonth = options.startMonth ?? CASH_HISTORY_START_MONTH;
  const today = cashLocalDate(now);
  const openMonth = today.slice(0, 7);
  const realmIds = CASH_ENTITIES.map((e) => e.realmId);
  const closedMonthEnds = cashMonths(startMonth, openMonth).filter((m) => m !== openMonth).map(cashMonthEnd);

  const meta = (apply: (q: any) => any) =>
    readAll<BalanceSheetMeta>((from, to) =>
      apply(sb.from("quickbooks_reports").select("id, realm_id, period_end, synced_at").eq("report_type", "balance_sheet").in("realm_id", realmIds))
        .order("id")
        .range(from, to));

  const [closed, open] = await Promise.all([
    closedMonthEnds.length ? meta((q) => q.in("period_end", closedMonthEnds)) : Promise.resolve([] as BalanceSheetMeta[]),
    meta((q) => q.gte("period_end", `${openMonth}-01`).lte("period_end", today)),
  ]);
  const sources = pickCashSources([...closed, ...open], now);

  const ids = [...new Set([...sources.values()].map((s) => s.id))];
  const reportsById = new Map<string, unknown>();
  for (let i = 0; i < ids.length; i += 20) {
    const { data, error } = await sb.from("quickbooks_reports").select("id, report_data").in("id", ids.slice(i, i + 20));
    if (error) throw new Error(error.message);
    for (const row of (data ?? []) as any[]) reportsById.set(row.id, row.report_data);
  }
  return buildCashSeries(sources, reportsById, now, { startMonth });
}
