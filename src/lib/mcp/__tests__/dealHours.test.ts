import { describe, expect, it, vi, beforeEach } from "vitest";
vi.mock("@lovable.dev/mcp-js", async (importOriginal) => ({ ...(await importOriginal<typeof import("@lovable.dev/mcp-js")>()), defineTool: (t: unknown) => t, defineMcp: (c: unknown) => c }));
vi.mock("../supabase", () => ({
  supabaseForUser: vi.fn(), requireAuth: (ctx: { isAuthenticated: () => boolean }) => ctx.isAuthenticated() ? null : { isError: true },
  textResult: (payload: unknown) => ({ content: [{ type: "text", text: JSON.stringify(payload) }] }),
  errorResult: (error: string) => ({ isError: true, content: [{ type: "text", text: error }] }),
}));
import { mondayOf, toHoursRpcEntries, splitMissingHours, harvestNameMatches, rowOrNull } from "../dealHours";
import writeDealHours from "../tools/write-deal-hours";
import deleteDealHours from "../tools/delete-deal-hours";
import deleteTaskTime from "../tools/delete-task-time";
import logTaskTime from "../tools/log-task-time";
import updateSubmission from "../tools/update-weekly-hours-submission";
import recalc from "../tools/recalculate-deal-hours";
import mcp from "../index";
import { supabaseForUser } from "../supabase";

const D1 = "0d9e7ce7-3b8f-45aa-83b5-107c90817133";
const E1 = "563ce159-cb81-48c0-9ac4-c01bb65d1536";
const ctx = { isAuthenticated: () => true, getUserId: () => D1 };
type Result = { isError?: boolean; content: { text: string }[] };
type Tool = { name: string; annotations: { destructiveHint?: boolean; readOnlyHint?: boolean }; handler: (input: Record<string, unknown>, ctx: unknown) => Promise<Result>; inputSchema: Record<string, { parse: (v: unknown) => unknown; safeParse: (v: unknown) => { success: boolean } }> };
const t = (x: unknown) => x as Tool;
const rpc = vi.fn();
beforeEach(() => { rpc.mockReset(); rpc.mockResolvedValue({ data: { dry_run: true, entries: [] }, error: null }); vi.mocked(supabaseForUser).mockReturnValue({ rpc } as unknown as ReturnType<typeof supabaseForUser>); });

describe("week handling", () => {
  it("stores any day as that week's Monday, with Sunday belonging to the week before", () => {
    expect(mondayOf("2026-12-04")).toBe("2026-11-30");
    expect(mondayOf("2026-11-30")).toBe("2026-11-30");
    expect(mondayOf("2026-12-06")).toBe("2026-11-30");
    expect(mondayOf("2027-01-01")).toBe("2026-12-28");
    expect(() => mondayOf("2026-02-30")).toThrow();
  });
});

describe("write entries", () => {
  it("defaults to set and keeps add explicit", () => {
    expect(toHoursRpcEntries([
      { deal_id: D1, date: "2026-12-04", phase: "pre_signing", hours: 3 },
      { deal_id: D1, date: "2026-12-04", phase: "post_signing", hours: 1, mode: "add" },
    ])).toEqual([
      { op: "set", deal_id: D1, week_start_date: "2026-11-30", phase: "pre_signing", hours: 3 },
      { op: "add", deal_id: D1, week_start_date: "2026-11-30", phase: "post_signing", hours: 1 },
    ]);
  });
  it("edits an existing entry by id without allowing a phase or deal change", () => {
    expect(toHoursRpcEntries([{ entry_id: E1, hours: 2 }])).toEqual([{ op: "update", entry_id: E1, hours: 2 }]);
    expect(() => toHoursRpcEntries([{ entry_id: E1, hours: 2, phase: "post_signing" }])).toThrow(/phase/);
    expect(() => toHoursRpcEntries([{ entry_id: E1 }])).toThrow();
  });
  it("rejects the same deal, week and phase twice, missing fields and out-of-range hours", () => {
    const row = { deal_id: D1, date: "2026-12-01", phase: "pre_signing" as const, hours: 1 };
    expect(() => toHoursRpcEntries([row, { ...row, date: "2026-12-03" }])).toThrow(/duplicate/);
    expect(() => toHoursRpcEntries([{ deal_id: D1, hours: 1 }])).toThrow(/required/);
    expect(() => toHoursRpcEntries([{ ...row, hours: 169 }])).toThrow(/168/);
  });
  it("shows an empty row as null", () => {
    expect(rowOrNull({ id: null, hours: null })).toBeNull();
    expect(rowOrNull({ id: E1, hours: 2 })).toEqual({ id: E1, hours: 2 });
  });
});

describe("missing hours", () => {
  it("lists open deals with no entry from the caller and leaves out test deals", () => {
    const deals = [
      { id: "a", company: "Acme", stage: "x" },
      { id: "b", company: "Beta", stage: "x" },
      { id: "c", company: "Example Deal", stage: "x" },
      { id: "d", company: "test deal", stage: "x" },
    ];
    const r = splitMissingHours(deals, [{ deal_id: "a", phase: "pre_signing", hours: 2 }, { deal_id: "a", phase: "post_signing", hours: 1 }]);
    expect(r.missing.map((d) => d.id)).toEqual(["b"]);
    expect(r.logged).toEqual([{ id: "a", company: "Acme", stage: "x", hours: { pre_signing: 2, post_signing: 1 } }]);
  });
});

describe("harvest name matching", () => {
  it("matches whole names only", () => {
    expect(harvestNameMatches("Otto", "Otto, Inc.", null)).toBe(true);
    expect(harvestNameMatches("Otto", null, "Otto - Debt Advisory")).toBe(true);
    expect(harvestNameMatches("Otto", "Elliotto", null)).toBe(false);
    expect(harvestNameMatches("", "Anything", null)).toBe(false);
  });
});

describe("hours tools", () => {
  const names = (mcp as unknown as { tools: { name: string }[] }).tools.map((x) => x.name);
  it("are registered", () => {
    for (const n of ["get_deal_hours", "write_deal_hours", "delete_deal_hours", "log_task_time", "delete_task_time", "get_weekly_hours_submission", "update_weekly_hours_submission", "recalculate_deal_hours", "list_deals_missing_hours"]) expect(names).toContain(n);
  });
  it("every write previews by default", () => {
    for (const tool of [writeDealHours, deleteDealHours, logTaskTime, deleteTaskTime, updateSubmission, recalc]) expect(t(tool).inputSchema.dry_run.parse(undefined)).toBe(true);
  });
  it("write_deal_hours passes the preview flag, key and normalized week through", async () => {
    await t(writeDealHours).handler({ entries: [{ deal_id: D1, date: "2026-12-04", phase: "pre_signing", hours: 3 }], dry_run: true, acknowledge_total_mismatch: false, idempotency_key: "retry-key-1" }, ctx);
    expect(rpc).toHaveBeenCalledWith("mcp_write_deal_hours", {
      p_entries: [{ op: "set", deal_id: D1, week_start_date: "2026-11-30", phase: "pre_signing", hours: 3 }],
      p_dry_run: true, p_idempotency_key: "retry-key-1", p_allow_total_mismatch: false,
    });
  });
  it("write_deal_hours rejects bad input before reaching the database", async () => {
    const r = await t(writeDealHours).handler({ entries: [{ deal_id: D1, hours: 1 }], dry_run: false, acknowledge_total_mismatch: false }, ctx);
    expect(r.isError).toBe(true);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("deletes are destructive and refuse to run without confirm", async () => {
    for (const [tool, input] of [[deleteDealHours, { entry_ids: [E1] }], [deleteTaskTime, { entry_id: E1 }]] as const) {
      expect(t(tool).annotations.destructiveHint).toBe(true);
      const r = await t(tool).handler({ ...input, dry_run: false, acknowledge_total_mismatch: false }, ctx);
      expect(r.isError).toBe(true);
    }
    expect(rpc).not.toHaveBeenCalled();
  });
  it("a delete preview needs no confirm; a confirmed delete runs", async () => {
    await t(deleteDealHours).handler({ entry_ids: [E1, E1], dry_run: true, acknowledge_total_mismatch: false }, ctx);
    expect(rpc).toHaveBeenLastCalledWith("mcp_write_deal_hours", expect.objectContaining({ p_entries: [{ op: "delete", entry_id: E1 }], p_dry_run: true }));
    await t(deleteDealHours).handler({ entry_ids: [E1], dry_run: false, confirm: true, acknowledge_total_mismatch: false }, ctx);
    expect(rpc).toHaveBeenLastCalledWith("mcp_write_deal_hours", expect.objectContaining({ p_dry_run: false }));
  });
  it("limits batch size and task minutes", () => {
    expect(t(writeDealHours).inputSchema.entries.safeParse(Array.from({ length: 101 }, () => ({ entry_id: E1, hours: 1 }))).success).toBe(false);
    expect(t(writeDealHours).inputSchema.entries.safeParse([{ entry_id: E1, hours: 1, notes: "x" }]).success).toBe(false);
    expect(t(logTaskTime).inputSchema.duration_minutes.safeParse(0).success).toBe(false);
    expect(t(logTaskTime).inputSchema.duration_minutes.safeParse(1441).success).toBe(false);
  });
  it("marks a week complete for the Monday of the given date", async () => {
    await t(updateSubmission).handler({ week: "2026-12-04", action: "complete", dry_run: false }, ctx);
    expect(rpc).toHaveBeenCalledWith("mcp_update_weekly_hours_submission", { p_week: "2026-11-30", p_action: "complete", p_dry_run: false });
  });
  it("surfaces database refusals such as editing someone else's hours", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "Entry 0: only the person who logged these hours can change them" } });
    const r = await t(writeDealHours).handler({ entries: [{ entry_id: E1, hours: 1 }], dry_run: false, acknowledge_total_mismatch: false }, ctx);
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/only the person/);
  });
});
