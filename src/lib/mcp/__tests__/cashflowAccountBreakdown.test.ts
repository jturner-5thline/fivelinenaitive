import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@lovable.dev/mcp-js", () => ({ defineTool: (tool: unknown) => tool }));
vi.mock("../supabase", () => ({
  supabaseForUser: vi.fn(), requireAuth: vi.fn(() => null),
  errorResult: (message: string) => ({ isError: true, message }),
  textResult: (data: unknown) => ({ data }),
}));
import tool from "../tools/get-cashflow-metrics";
import { supabaseForUser } from "../supabase";

const queried: string[] = [];
let bankError: { message: string } | null = null;
const rows: Record<string, unknown> = {
  company_members: [{ user_id: "u1", company_id: "co" }],
  quickbooks_accounts: [{ realm_id: "193514877331929", qb_id: "60", name: "Chase Checking #2681", account_type: "Bank", active: true, current_balance: 500, synced_at: "2026-12-26T17:00:00Z" }],
  scheduled_cash_flows: [], cashflow_cash_in_items: [], cashflow_deal_overrides: [], deals: [], system_settings: [],
  scheduled_account_transfers: [],
  cash_flow_imports: null,
};
const from = (table: string) => {
  queried.push(table);
  const result = () => table === "quickbooks_accounts" && bankError
    ? { data: null, error: bankError }
    : { data: rows[table], error: null };
  const query: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "order", "limit", "range"]) query[m] = () => query;
  query.maybeSingle = async () => ({ data: table === "company_members" ? { company_id: "co" } : rows[table], error: null });
  query.then = (resolve: (v: unknown) => unknown) => resolve(result());
  return query;
};
const ctx = { getUserId: () => "u1" } as unknown as Parameters<typeof tool.handler>[1];
interface Account { account: string; quickbooks_account: string | null; balance_now: number | null; weekly: unknown[] }
interface Payload {
  [key: string]: unknown;
  cash_in: number;
  by_account: { accounts: Account[]; total: { balance_now: number }; difference_from_combined_forecast: unknown[] };
}
const call = async (extra: Record<string, unknown>) =>
  ((await tool.handler({ as_of: "2026-12-20", include_weekly_breakdown: false, ...extra } as Parameters<typeof tool.handler>[0], ctx)) as unknown as { data: Payload }).data;

beforeEach(() => {
  queried.length = 0;
  bankError = null;
  vi.mocked(supabaseForUser).mockReturnValue({ from } as unknown as ReturnType<typeof supabaseForUser>);
});

describe("get_cashflow_metrics include_account_breakdown", () => {
  it("off: same response as before and no bank or transfer reads", async () => {
    const data = await call({});
    expect(Object.keys(data)).toEqual([
      "as_of", "weeks_future", "weeks_past", "cash_in", "cash_out", "net_change", "kpi_range",
      "peak_cash", "low_cash", "peak_low_range", "filters_applied",
    ]);
    expect(queried).not.toContain("quickbooks_accounts");
    expect(queried).not.toContain("scheduled_account_transfers");
  });

  it("on: adds by_account without changing the headline figures", async () => {
    const off = await call({});
    const { by_account, ...headline } = await call({ include_account_breakdown: true });
    expect(headline).toEqual(off);
    const lca = by_account.accounts.find((a) => a.account === "5LCA 2681");
    expect(lca).toMatchObject({ quickbooks_account: "Chase Checking #2681", balance_now: 500 });
    expect(lca.weekly[0]).toMatchObject({ ending_balance: 500, net_transfers: 0 });
    expect(by_account.accounts.find((a) => a.account === "5LT 3965").balance_now).toBeNull();
    expect(by_account.total.balance_now).toBe(500);
    expect(by_account.difference_from_combined_forecast.length).toBe(lca.weekly.length);
  });

  it("reports a bank read failure inside by_account only", async () => {
    bankError = { message: "permission denied" };
    const data = await call({ include_account_breakdown: true });
    expect(data.by_account).toEqual({ error: "permission denied" });
    expect(data.cash_in).toBe(0);
  });
});

describe("get_cashflow_metrics Off Track fees", () => {
  const set = (status: string) => {
    rows.deal_pipelines = [{ id: "active", is_default: true, off_track_rules: true }];
    rows.deals = [{ id: "gabb", company: "Gabb Wireless", status, pipeline_id: "active" }];
    rows.deal_aliases = [];
    rows.cashflow_cash_in_items = [{ id: "c1", deal_name: "Gabb Wireless", fee_type: "closing", amount: 45000, target_date: "2027-01-15", deal_id: "gabb" }];
  };
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-28T12:00:00Z")); });
  afterEach(() => {
    vi.useRealTimers();
    Object.assign(rows, { deal_pipelines: [], deals: [], deal_aliases: [], cashflow_cash_in_items: [] });
  });

  it("leaves them out, names the deal, and brings them back once it recovers", async () => {
    set("off-track");
    const excluded = await call({ as_of: "2026-12-28" });
    expect(excluded.cash_in).toBe(0);
    expect(excluded.excluded_off_track).toEqual(["Gabb Wireless"]);
    set("on-track");
    const included = await call({ as_of: "2026-12-28" });
    expect(included.cash_in).toBe(45000);
    expect(included).not.toHaveProperty("excluded_off_track");
  });
});
