/**
 * Lender Intelligence → "Avg. Lender Response Time" and "Lender Reply Rate".
 * Shared by the dashboard and the read-only MCP tile tool so both show the same
 * numbers. The figures are computed in the database from the stored email
 * events (`lender_responsiveness_period`), for emails SENT in the period, in
 * America/Chicago. Import-safe: no React, no browser globals. Never writes.
 */
import type { AnySb } from "./debtStageEntry";

export interface LenderResponsivenessFigures {
  lenders_emailed: number;
  emails_sent: number;
  emails_replied: number;
  reply_rate_pct: number | null;
  avg_reply_rate_pct_per_lender: number | null;
  median_response_hours: number | null;
  avg_response_hours: number | null;
  avg_of_lender_median_hours: number | null;
  lenders_unresponsive: number;
  deals_sent: number;
  median_days_to_first_response: number | null;
  pct_responded_within_7_days: number | null;
  pct_backfilled: number;
}

export interface LenderResponsivenessTile {
  tile_key: "avg_lender_response_time" | "lender_reply_rate";
  tile_label: string;
  value: number | null;
  unit: "hours" | "percent";
  subtitle: string;
  definition: string;
  includes_backfilled: boolean;
}

const numberOrNull = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export async function fetchLenderResponsiveness(sb: AnySb, companyId: string, from: string, to: string): Promise<LenderResponsivenessFigures> {
  const { data, error } = await sb.rpc("lender_responsiveness_period", { p_company_id: companyId, p_from: from, p_to: to });
  if (error) throw new Error(error.message);
  const row = ((Array.isArray(data) ? data[0] : data) ?? {}) as Record<string, unknown>;
  return {
    lenders_emailed: Number(row.lenders_emailed ?? 0),
    emails_sent: Number(row.emails_sent ?? 0),
    emails_replied: Number(row.emails_replied ?? 0),
    reply_rate_pct: numberOrNull(row.reply_rate_pct),
    avg_reply_rate_pct_per_lender: numberOrNull(row.avg_reply_rate_pct_per_lender),
    median_response_hours: numberOrNull(row.median_response_hours),
    avg_response_hours: numberOrNull(row.avg_response_hours),
    avg_of_lender_median_hours: numberOrNull(row.avg_of_lender_median_hours),
    lenders_unresponsive: Number(row.lenders_unresponsive ?? 0),
    deals_sent: Number(row.deals_sent ?? 0),
    median_days_to_first_response: numberOrNull(row.median_days_to_first_response),
    pct_responded_within_7_days: numberOrNull(row.pct_responded_within_7_days),
    pct_backfilled: Number(row.pct_backfilled ?? 0),
  };
}

export function lenderResponsivenessTiles(f: LenderResponsivenessFigures): LenderResponsivenessTile[] {
  const backfilled = f.pct_backfilled > 0;
  const median = f.median_response_hours;
  return [
    {
      tile_key: "avg_lender_response_time",
      tile_label: "Avg. Lender Response Time",
      value: f.avg_of_lender_median_hours,
      unit: "hours",
      subtitle: median === null ? "no replies in period" : `median ${median}h across replied emails`,
      definition: "Average of each lender's median hours to reply, for emails sent to funding-source contacts in the period.",
      includes_backfilled: backfilled,
    },
    {
      tile_key: "lender_reply_rate",
      tile_label: "Lender Reply Rate",
      value: f.avg_reply_rate_pct_per_lender,
      unit: "percent",
      subtitle: `${f.lenders_emailed} lenders emailed · ${f.lenders_unresponsive} unresponsive`,
      definition: "Average of each lender's share of emails replied to, for emails sent to funding-source contacts in the period.",
      includes_backfilled: backfilled,
    },
  ];
}
