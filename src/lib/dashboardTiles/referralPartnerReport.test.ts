import { describe, expect, it } from "vitest";
import { deriveSource, filterSources, perHour, pivotFirmView, sortSources, totalsRow, type ReportSourceRaw } from "./referralPartnerReport";

const raw = (over: Partial<ReportSourceRaw>): ReportSourceRaw => ({
  key: "k", type: "referral", name: "A", partner_id: null, contact_id: null, crm_company_id: null, company_name: null, stage: null,
  deals_added: 0, qualified: 0, signed: 0, invoiced_revenue: 0, qualified_pipeline: 0, open_qualified_deals: 0, deals_all_time: 0,
  bd_hours: 0, meetings: 0, last_touch_at: null, ...over,
});
const none = new Map<string, string>();

describe("referral & partner report", () => {
  it("revenue and pipeline per BD hour divide by hours, and show no number when there are no meetings", () => {
    expect(perHour(1000, 4)).toBe(250);
    expect(perHour(1000, 0)).toBeNull();
    const withHours = deriveSource(raw({ invoiced_revenue: 9000, qualified_pipeline: 3_000_000, bd_hours: 6 }), none, none);
    expect(withHours.revenue_per_bd_hour).toBe(1500);
    expect(withHours.pipeline_per_bd_hour).toBe(500_000);
    const noMeetings = deriveSource(raw({ invoiced_revenue: 9000, qualified_pipeline: 3_000_000, bd_hours: 0 }), none, none);
    expect(noMeetings.revenue_per_bd_hour).toBeNull();
    expect(noMeetings.pipeline_per_bd_hour).toBeNull();
  });

  it("shows the partner stage for channel partners and the referral tier for referrers", () => {
    expect(deriveSource(raw({ type: "channel_partner", stage: "trial" }), none, none).tier_or_stage).toBe("Trial");
    expect(deriveSource(raw({ contact_id: "c1" }), new Map([["c1", "Tier 2"]]), none).tier_or_stage).toBe("Tier 2");
    expect(deriveSource(raw({ contact_id: "c9" }), new Map([["c1", "Tier 2"]]), none).tier_or_stage).toBeNull();
  });

  it("keeps referral and channel partner deals separate by year, with a combined total", () => {
    const years = pivotFirmView([
      { year: 2026, type: "referral", deals_added: 82, qualified: 18, signed: 9, invoiced_revenue: 100 },
      { year: 2026, type: "channel_partner", deals_added: 4, qualified: 1, signed: 1, invoiced_revenue: 50 },
      { year: 2025, type: "referral", deals_added: 67, qualified: 21, signed: 17, invoiced_revenue: 0 },
    ]);
    expect(years.map((y) => y.year)).toEqual([2025, 2026]);
    expect(years[1].referral.deals_added).toBe(82);
    expect(years[1].channel_partner.deals_added).toBe(4);
    expect(years[1].combined).toEqual({ deals_added: 86, qualified: 19, signed: 10, invoiced_revenue: 150 });
    expect(years[0].channel_partner.deals_added).toBe(0);
  });

  it("filters by type and by tier or stage", () => {
    const rows = [
      deriveSource(raw({ name: "Ref", contact_id: "c1" }), new Map([["c1", "Tier 1"]]), none),
      deriveSource(raw({ name: "Partner", type: "channel_partner", stage: "engaged" }), none, none),
      deriveSource(raw({ name: "Untiered" }), none, none),
    ];
    expect(filterSources(rows, { type: "channel_partner" }).map((r) => r.name)).toEqual(["Partner"]);
    expect(filterSources(rows, { type: "all", tierOrStage: ["Tier 1", "Engaged"] }).map((r) => r.name)).toEqual(["Ref", "Partner"]);
    expect(filterSources(rows, { tierOrStage: ["(none)"] }).map((r) => r.name)).toEqual(["Untiered"]);
  });

  it("sorts either way and always puts 'no meetings' last", () => {
    const rows = [
      deriveSource(raw({ name: "None", invoiced_revenue: 500 }), none, none),
      deriveSource(raw({ name: "Low", invoiced_revenue: 100, bd_hours: 1 }), none, none),
      deriveSource(raw({ name: "High", invoiced_revenue: 900, bd_hours: 1 }), none, none),
    ];
    expect(sortSources(rows, "revenue_per_bd_hour", "desc").map((r) => r.name)).toEqual(["High", "Low", "None"]);
    expect(sortSources(rows, "revenue_per_bd_hour", "asc").map((r) => r.name)).toEqual(["Low", "High", "None"]);
  });

  it("totals the visible rows and recomputes the per-hour ratios from the totals", () => {
    const rows = [
      deriveSource(raw({ deals_added: 2, qualified: 1, signed: 1, invoiced_revenue: 3000, qualified_pipeline: 100_000, bd_hours: 2 }), none, none),
      deriveSource(raw({ deals_added: 1, invoiced_revenue: 1000, qualified_pipeline: 50_000, bd_hours: 0 }), none, none),
    ];
    const t = totalsRow(rows);
    expect(t).toMatchObject({ sources: 2, deals_added: 3, qualified: 1, signed: 1, invoiced_revenue: 4000, qualified_pipeline: 150_000, bd_hours: 2 });
    expect(t.revenue_per_bd_hour).toBe(2000);
    expect(t.pipeline_per_bd_hour).toBe(75_000);
    expect(totalsRow([rows[1]]).revenue_per_bd_hour).toBeNull();
  });
});
