import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@lovable.dev/mcp-js", () => ({ defineTool: (tool: unknown) => tool }));
vi.mock("../supabase", () => ({
  supabaseForUser: vi.fn(), requireAuth: vi.fn(() => null),
  errorResult: (message: string) => ({ isError: true, message }),
  textResult: (data: unknown) => ({ data }),
  resolveStageInput: vi.fn(), withStageLabels: vi.fn(async (_sb: unknown, rows: unknown[]) => rows),
}));
vi.mock("../statusNotes", () => ({ writeDealStatusNote: vi.fn() }));
import { DEFAULT_DEAL_TYPES } from "../../deals/dealOptions";
import { z } from "zod";
import { coerceDealTypeInput, coerceUpdatesInput, planDealTypeChange, resolveDealTypeList } from "../dealTypeWrites";
import updateDeal from "../tools/update-deal";
import bulkTool from "../tools/bulk-set-deal-types";
import { requireAuth, supabaseForUser } from "../supabase";

const TYPES = DEFAULT_DEAL_TYPES;
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const MISSING = "33333333-3333-4333-8333-333333333333";

describe("deal type resolution and planning", () => {
  it("resolves labels and ids case-insensitively without duplicates", () => {
    expect(resolveDealTypeList(["ABL", "Growth Capital", "abl"], TYPES)).toEqual({ ids: ["abl", "growth-capital"] });
  });
  it("rejects unknown types and lists the valid values", () => {
    const res = resolveDealTypeList(["Not A Type"], TYPES) as { error: string };
    expect(res.error).toContain('"Not A Type"');
    for (const t of TYPES) expect(res.error).toContain(t.id);
  });
  it("replace stores exactly the list as the app does, and [] clears to null", () => {
    expect(planDealTypeChange('["refinancing"]', ["abl", "growth-capital"], "replace", TYPES)).toEqual({ next: ["abl", "growth-capital"], stored: '["abl","growth-capital"]', changed: true });
    expect(planDealTypeChange('["refinancing"]', [], "replace", TYPES)).toEqual({ next: [], stored: null, changed: true });
  });
  it("reports no change when the deal already holds the same list or is already empty", () => {
    expect(planDealTypeChange('["abl"]', ["abl"], "replace", TYPES).changed).toBe(false);
    expect(planDealTypeChange(null, [], "replace", TYPES).changed).toBe(false);
    expect(planDealTypeChange('["abl","refinancing"]', ["refinancing"], "add", TYPES).changed).toBe(false);
  });
  it("add merges without duplicates and keeps the existing order", () => {
    expect(planDealTypeChange('["refinancing"]', ["abl", "refinancing"], "add", TYPES)).toMatchObject({ next: ["refinancing", "abl"], stored: '["refinancing","abl"]', changed: true });
  });
  it("add treats free text that is not a Deal Type as empty and says so", () => {
    const plan = planDealTypeChange("Mezzanine / sub debt w/ warrants", ["abl"], "add", TYPES);
    expect(plan.next).toEqual(["abl"]);
    expect(plan.note).toContain("treated as empty");
  });
  it("rewrites a free-text label into the stored list format", () => {
    expect(planDealTypeChange("Refinancing", ["refinancing"], "replace", TYPES)).toMatchObject({ stored: '["refinancing"]', changed: true });
  });
});

type Row = { id: string; company: string; pipeline_id: string | null; deal_type: string | null };
function fakeSb(deals: Row[]) {
  const rpc = vi.fn(async (_name: string, args: { p_items: Array<{ deal_id: string; deal_type: string | null }> }) => ({
    data: args.p_items.map((i) => ({ deal_id: i.deal_id, status: "changed", deal_type: i.deal_type })), error: null,
  }));
  const updates: unknown[] = [];
  const from = (table: string) => {
    let wanted: string[] | null = null;
    const b: Record<string, unknown> = {};
    b.select = () => b;
    b.limit = () => b;
    b.update = (patch: unknown) => { updates.push(patch); return b; };
    b.eq = (col: string, v: string) => { if (col === "id") wanted = [v]; return b; };
    b.in = (_col: string, v: string[]) => { wanted = v; return b; };
    const rows = () => table === "deals" ? deals.filter((d) => !wanted || wanted.includes(d.id))
      : table === "deal_pipelines" ? [{ id: "p1", name: "Active Deals", is_default: true }] : [];
    b.maybeSingle = async () => ({ data: rows()[0] ?? null, error: null });
    b.then = (resolve: (v: unknown) => unknown) => Promise.resolve(resolve({ data: rows(), error: null }));
    return b;
  };
  return { sb: { from, rpc }, rpc, updates };
}
const ctx = { getUserId: () => "user-1" } as never;
const deals: Row[] = [
  { id: A, company: "Alpha", pipeline_id: "p1", deal_type: null },
  { id: B, company: "Beta", pipeline_id: null, deal_type: '["abl"]' },
];
const use = (fake: ReturnType<typeof fakeSb>) => vi.mocked(supabaseForUser).mockReturnValue(fake.sb as never);
beforeEach(() => { vi.clearAllMocks(); vi.mocked(requireAuth).mockReturnValue(null as never); });

describe("bulk_set_deal_types", () => {
  const updates = [
    { deal_id: A, deal_type: ["ABL"], mode: "replace" },
    { deal_id: B, deal_type: ["abl"], mode: "replace" },
    { deal_id: MISSING, deal_type: ["abl"], mode: "replace" },
    { deal_id: A, deal_type: ["Not A Type"], mode: "replace" },
  ];
  it("dry run reports would_change, no_change and error and writes nothing", async () => {
    const fake = fakeSb(deals); use(fake);
    const res = (await bulkTool.handler({ updates: updates.slice(0, 3), dry_run: true } as never, ctx)) as { data: { summary: Record<string, unknown>; results: Array<Record<string, unknown>> } };
    expect(res.data.results.map((r) => r.status)).toEqual(["would_change", "no_change", "error"]);
    expect(res.data.results[0]).toEqual({ deal_id: A, company: "Alpha", old_deal_type: null, new_deal_type: ["abl"], status: "would_change" });
    expect(res.data.summary).toMatchObject({ would_change: 1, no_change: 1, errors: 1 });
    expect(fake.rpc).not.toHaveBeenCalled();
    expect(fake.updates).toEqual([]);
  });
  it("applies only the valid changing item and skips the rest", async () => {
    const fake = fakeSb(deals); use(fake);
    const res = (await bulkTool.handler({ updates: [updates[0], updates[1], updates[2]], dry_run: false } as never, ctx)) as { data: { results: Array<Record<string, unknown>> } };
    expect(res.data.results.map((r) => r.status)).toEqual(["changed", "no_change", "error"]);
    expect(fake.rpc).toHaveBeenCalledWith("mcp_set_deal_types", { p_items: [{ deal_id: A, expected: null, deal_type: '["abl"]' }], p_source: "mcp bulk_set_deal_types" });
  });
  it("an invalid deal type errors on its own item with the valid list", async () => {
    const fake = fakeSb(deals); use(fake);
    const res = (await bulkTool.handler({ updates: [{ deal_id: B, deal_type: ["Not A Type"], mode: "add" }, updates[0]], dry_run: false } as never, ctx)) as { data: { results: Array<Record<string, unknown>> } };
    expect(res.data.results[0]).toMatchObject({ status: "error" });
    expect(String(res.data.results[0].error)).toContain("growth-capital");
    expect(res.data.results[1].status).toBe("changed");
  });
});

describe("bulk result shape", () => {
  it("summary mode returns the counts and only the failed rows", async () => {
    const fake = fakeSb(deals); use(fake);
    const res = (await bulkTool.handler({ updates: [{ deal_id: A, deal_type: ["ABL"], mode: "replace" }, { deal_id: B, deal_type: ["abl"], mode: "replace" }, { deal_id: MISSING, deal_type: ["abl"], mode: "replace" }], dry_run: true, response_mode: "summary" } as never, ctx)) as { data: { summary: Record<string, unknown>; results: Array<Record<string, unknown>> } };
    expect(res.data.summary).toEqual({ dry_run: true, total: 3, would_change: 1, no_change: 1, errors: 1 });
    expect(res.data.results).toEqual([{ deal_id: MISSING, company: null, old_deal_type: null, status: "error", error: "Deal not found or not accessible." }]);
  });
});

describe("update_deal deal_type_updates (bulk route)", () => {
  const input = z.object(updateDeal.inputSchema as z.ZodRawShape);
  const items = [{ deal_id: A, deal_type: "ABL" }, { deal_id: B, deal_type: ["Not A Type"] }, { deal_id: B, deal_type: ["abl"], mode: "add" }];
  it("a JSON string with dry_run omitted previews the same compact result as the bulk tool and writes nothing", async () => {
    const fake = fakeSb(deals); use(fake);
    const viaUpdate = (await updateDeal.handler(input.parse({ deal_id: A, deal_type_updates: JSON.stringify(items) }) as never, ctx)) as { data: Record<string, unknown> };
    const viaBulk = (await bulkTool.handler({ ...z.object(bulkTool.inputSchema as z.ZodRawShape).parse({ updates: items }) } as never, ctx)) as { data: Record<string, unknown> };
    expect(viaUpdate.data).toEqual(viaBulk.data);
    expect((viaUpdate.data.results as Array<{ status: string }>).map((r) => r.status)).toEqual(["would_change", "error", "error"]);
    expect((viaUpdate.data.summary as Record<string, unknown>).dry_run).toBe(true);
    expect(fake.rpc).not.toHaveBeenCalled();
    expect(fake.updates).toEqual([]);
  });
  it("dry_run false saves the valid item through the audited routine, skips the bad one and ignores every other field", async () => {
    const fake = fakeSb(deals); use(fake);
    const res = (await updateDeal.handler(input.parse({ deal_id: B, value: 9, stage: "closed", deal_type_updates: items.slice(0, 2), dry_run: false }) as never, ctx)) as { data: { summary: Record<string, unknown>; results: Array<Record<string, unknown>>; ignored_fields: string[] } };
    expect(res.data.results.map((r) => r.status)).toEqual(["changed", "error"]);
    expect(String(res.data.results[1].error)).toContain('"Not A Type"');
    expect(res.data.summary).toEqual({ dry_run: false, total: 2, changed: 1, no_change: 0, errors: 1 });
    expect(res.data.ignored_fields).toEqual(["stage", "value"]);
    expect(fake.rpc).toHaveBeenCalledTimes(1);
    expect(fake.rpc).toHaveBeenCalledWith("mcp_set_deal_types", { p_items: [{ deal_id: A, expected: null, deal_type: '["abl"]' }], p_source: "mcp update_deal" });
    expect(fake.updates).toEqual([]);
  });
  it("rejects more than 200 items", () => {
    const many = Array.from({ length: 201 }, () => ({ deal_id: A, deal_type: ["abl"] }));
    expect(input.safeParse({ deal_id: A, deal_type_updates: many }).success).toBe(false);
  });
});

describe("update_deal response_mode", () => {
  it("summary returns only the short row", async () => {
    const fake = fakeSb(deals); use(fake);
    const res = (await updateDeal.handler({ deal_id: A, deal_type: ["ABL"], response_mode: "summary" } as never, ctx)) as { data: Record<string, unknown> };
    expect(Object.keys(res.data).sort()).toEqual(["company", "deal_type", "deal_type_change", "id", "pipeline_name", "stage_label", "status"]);
    expect(res.data).toMatchObject({ id: A, company: "Alpha", deal_type: ["abl"], deal_type_change: { status: "changed" } });
  });
  it("dry_run alone has no effect on a single-deal call", async () => {
    const fake = fakeSb(deals); use(fake);
    await updateDeal.handler({ deal_id: A, value: 5, dry_run: true } as never, ctx);
    expect(fake.updates).toEqual([{ value: 5 }]);
  });
});

describe("update_deal deal_type", () => {
  it("returns the ids and saves through the audited routine", async () => {
    const fake = fakeSb(deals); use(fake);
    const res = (await updateDeal.handler({ deal_id: A, deal_type: ["ABL", "Growth Capital"] } as never, ctx)) as { data: Record<string, unknown> };
    expect(res.data.deal_type).toEqual(["abl", "growth-capital"]);
    expect(fake.rpc).toHaveBeenCalledWith("mcp_set_deal_types", { p_items: [{ deal_id: A, expected: null, deal_type: '["abl","growth-capital"]' }], p_source: "mcp update_deal" });
    expect(fake.updates).toEqual([]);
  });
  it("rejects an unknown type with the valid values and writes nothing", async () => {
    const fake = fakeSb(deals); use(fake);
    const res = (await updateDeal.handler({ deal_id: A, deal_type: ["Not A Type"], value: 5 } as never, ctx)) as { isError: boolean; message: string };
    expect(res.isError).toBe(true);
    expect(res.message).toContain("micro-debt");
    expect(fake.rpc).not.toHaveBeenCalled();
    expect(fake.updates).toEqual([]);
  });
  it("add mode merges into the current types", async () => {
    const fake = fakeSb(deals); use(fake);
    const res = (await updateDeal.handler({ deal_id: B, deal_type: ["Refinancing"], deal_type_mode: "add" } as never, ctx)) as { data: Record<string, unknown> };
    expect(res.data.deal_type).toEqual(["abl", "refinancing"]);
  });
  it("omitting deal_type leaves it untouched", async () => {
    const fake = fakeSb(deals); use(fake);
    await updateDeal.handler({ deal_id: A, value: 5 } as never, ctx);
    expect(fake.rpc).not.toHaveBeenCalled();
    expect(fake.updates).toEqual([{ value: 5 }]);
  });
});

describe("tolerant deal type input (older client schemas)", () => {
  const updateDealInput = z.object(updateDeal.inputSchema as z.ZodRawShape);
  const bulkInput = z.object(bulkTool.inputSchema as z.ZodRawShape);

  it("uses a real array as is", () => {
    expect(coerceDealTypeInput(["growth-capital", "abl"])).toEqual(["growth-capital", "abl"]);
  });
  it("parses a JSON array string, including curly quotes", () => {
    expect(coerceDealTypeInput('["growth-capital","abl"]')).toEqual(["growth-capital", "abl"]);
    expect(coerceDealTypeInput("[\u201Cgrowth-capital\u201D,\u201Cabl\u201D]")).toEqual(["growth-capital", "abl"]);
  });
  it("splits a single or comma-separated string and trims it", () => {
    expect(coerceDealTypeInput("growth-capital")).toEqual(["growth-capital"]);
    expect(coerceDealTypeInput(" growth-capital,  ABL ")).toEqual(["growth-capital", "ABL"]);
  });
  it("never reads a blank string as a request to clear", () => {
    expect(updateDealInput.safeParse({ deal_id: A, deal_type: "  " }).success).toBe(false);
  });
  it("update_deal gives the same input for a string as for the array", () => {
    const fromArray = updateDealInput.parse({ deal_id: A, deal_type: ["growth-capital"] });
    expect(updateDealInput.parse({ deal_id: A, deal_type: '["growth-capital"]' })).toEqual(fromArray);
    expect(updateDealInput.parse({ deal_id: A, deal_type: "growth-capital" })).toEqual(fromArray);
  });
  it("bulk_set_deal_types accepts updates as a JSON string and string deal types per item", () => {
    const expected = { updates: [{ deal_id: A, deal_type: ["growth-capital", "abl"], mode: "replace" }], dry_run: true, response_mode: "compact" };
    expect(bulkInput.parse({ updates: JSON.stringify([{ deal_id: A, deal_type: "growth-capital, abl" }]) })).toEqual(expected);
    expect(coerceUpdatesInput("not json")).toBe("not json");
    expect(bulkInput.safeParse({ updates: "not json" }).success).toBe(false);
  });
  it("an unknown value sent as a string is still rejected by name", () => {
    const parsed = updateDealInput.parse({ deal_id: A, deal_type: "Not A Type" });
    const resolved = resolveDealTypeList(parsed.deal_type as string[], TYPES);
    expect("error" in resolved && resolved.error).toContain('"Not A Type"');
  });
});
