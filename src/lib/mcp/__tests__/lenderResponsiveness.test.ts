import { describe, expect, it, vi } from "vitest";
import { fetchLenderResponsiveness, lenderResponsivenessTiles } from "../../dashboardTiles/lenderResponsiveness";

const row = {
  lenders_emailed: 4, emails_sent: 10, emails_replied: 6, reply_rate_pct: "60.0", avg_reply_rate_pct_per_lender: "55.0",
  median_response_hours: "4.00", avg_response_hours: "9.00", avg_of_lender_median_hours: "12.50", lenders_unresponsive: 1,
  deals_sent: 3, median_days_to_first_response: "2.00", pct_responded_within_7_days: "66.7", pct_backfilled: "100.0",
};

describe("lender responsiveness tiles", () => {
  it("shows the average of lender medians and of lender reply rates, with the back-filled marker", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [row], error: null });
    const [time, rate] = lenderResponsivenessTiles(await fetchLenderResponsiveness({ rpc } as never, "c1", "2026-04-01", "2026-06-30"));
    expect(rpc).toHaveBeenCalledWith("lender_responsiveness_period", { p_company_id: "c1", p_from: "2026-04-01", p_to: "2026-06-30" });
    expect(time).toMatchObject({ tile_key: "avg_lender_response_time", value: 12.5, includes_backfilled: true });
    expect(time.subtitle).toContain("median 4h");
    expect(rate).toMatchObject({ tile_key: "lender_reply_rate", value: 55, subtitle: "4 lenders emailed · 1 unresponsive" });
  });

  it("shows no value and no marker when nothing was recorded", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [{ pct_backfilled: 0 }], error: null });
    const [time, rate] = lenderResponsivenessTiles(await fetchLenderResponsiveness({ rpc } as never, "c1", "2025-05-01", "2025-05-31"));
    expect(time.value).toBeNull();
    expect(rate.value).toBeNull();
    expect(time.includes_backfilled).toBe(false);
  });
});
