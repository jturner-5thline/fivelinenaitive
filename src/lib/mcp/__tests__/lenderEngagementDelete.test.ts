import { describe, expect, it, vi, beforeEach } from "vitest";
vi.mock("@lovable.dev/mcp-js", async (importOriginal) => ({ ...(await importOriginal<typeof import("@lovable.dev/mcp-js")>()), defineTool: (t: unknown) => t, defineMcp: (c: unknown) => c }));
vi.mock("../supabase", () => ({
  supabaseForUser: vi.fn(), requireAuth: (ctx: { isAuthenticated: () => boolean }) => ctx.isAuthenticated() ? null : { isError: true },
  textResult: (payload: unknown) => ({ content: [{ type: "text", text: JSON.stringify(payload) }] }),
  errorResult: (error: string) => ({ isError: true, content: [{ type: "text", text: error }] }),
}));
import deleteLenderEngagement from "../tools/delete-lender-engagement";
import updateDismissal from "../tools/update-lender-duplicate-dismissal";
import deleteDismissal from "../tools/delete-lender-duplicate-dismissal";
import mcp from "../index";
import { supabaseForUser } from "../supabase";

const a = "0d9e7ce7-3b8f-45aa-83b5-107c90817133";
const b = "563ce159-cb81-48c0-9ac4-c01bb65d1536";
const c = "d16030d3-4fa8-4083-930b-6832196b31f9";
const ctx = { isAuthenticated: () => true, getUserId: () => a };
type Result = { isError?: boolean; content: { text: string }[] };
type Tool = { name: string; annotations: { destructiveHint: boolean }; handler: (input: Record<string, unknown>, ctx: unknown) => Promise<Result>; inputSchema: Record<string, { parse: (v: unknown) => unknown; safeParse: (v: unknown) => { success: boolean } }> };
const tool = deleteLenderEngagement as unknown as Tool;
const rpc = vi.fn();
beforeEach(() => { rpc.mockReset(); vi.mocked(supabaseForUser).mockReturnValue({ rpc } as unknown as ReturnType<typeof supabaseForUser>); });

describe("delete_lender_engagement", () => {
  it("is registered and marked destructive", () => {
    expect((mcp as unknown as { tools: { name: string }[] }).tools.map((t) => t.name)).toContain("delete_lender_engagement");
    expect(tool.annotations.destructiveHint).toBe(true);
  });
  it("requires confirm to be exactly true", () => {
    expect(() => tool.inputSchema.confirm.parse(false)).toThrow();
    expect(() => tool.inputSchema.confirm.parse(undefined)).toThrow();
    expect(tool.inputSchema.confirm.parse(true)).toBe(true);
  });
  it("limits source, change_reason and the batch size", () => {
    expect(tool.inputSchema.source.safeParse("x".repeat(1001)).success).toBe(false);
    expect(tool.inputSchema.change_reason.safeParse("x".repeat(2001)).success).toBe(false);
    expect(tool.inputSchema.engagement_ids.safeParse(Array.from({ length: 50 }, () => a)).success).toBe(true);
    expect(tool.inputSchema.engagement_ids.safeParse(Array.from({ length: 51 }, () => a)).success).toBe(false);
    expect(tool.inputSchema.engagement_id.safeParse("not-a-uuid").success).toBe(false);
  });
  it("refuses neither or both id inputs without touching the database", async () => {
    expect((await tool.handler({ confirm: true }, ctx)).isError).toBe(true);
    expect((await tool.handler({ confirm: true, engagement_id: a, engagement_ids: [b] }, ctx)).isError).toBe(true);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("deletes one engagement and returns the deleted row", async () => {
    rpc.mockResolvedValue({ data: { deleted: true, count: 1, engagements: [{ id: a, subject: "Censys <> 5th Line Financing Review" }] } });
    const result = await tool.handler({ engagement_id: a, confirm: true, source: "calendar review", change_reason: "wrong funding source" }, ctx);
    expect(rpc).toHaveBeenCalledWith("mcp_delete_lender_engagements", { p_engagement_ids: [a], p_confirm: true, p_source: "calendar review", p_change_reason: "wrong funding source" });
    expect(JSON.parse(result.content[0].text)).toEqual({ deleted: true, engagement: { id: a, subject: "Censys <> 5th Line Financing Review" } });
  });
  it("deletes several in one all-or-nothing call", async () => {
    rpc.mockResolvedValue({ data: { deleted: true, count: 2, engagements: [{ id: a }, { id: b }] } });
    const result = await tool.handler({ engagement_ids: [a, b], confirm: true }, ctx);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][1].p_engagement_ids).toEqual([a, b]);
    expect(JSON.parse(result.content[0].text)).toEqual({ deleted: true, count: 2, engagements: [{ id: a }, { id: b }] });
  });
  it("reports a missing or inaccessible row as an error", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: `Record not found or access denied (engagement_id ${a})` } });
    const result = await tool.handler({ engagement_id: a, confirm: true }, ctx);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Record not found or access denied");
  });
  it("does not access the database for unauthenticated calls", async () => {
    expect((await tool.handler({ engagement_id: a, confirm: true }, { isAuthenticated: () => false })).isError).toBe(true);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("lender duplicate dismissal tools", () => {
  it("requires at least two lender ids on update", () => {
    const schema = (updateDismissal as unknown as Tool).inputSchema.lender_ids;
    expect(schema.safeParse([a]).success).toBe(false);
    expect(schema.safeParse([a, b, c]).success).toBe(true);
  });
  it("sends record_id as the lookup and lender_id as the membership check", async () => {
    rpc.mockResolvedValue({ data: { record: { id: c } } });
    await (updateDismissal as unknown as Tool).handler({ lender_id: a, record_id: c, lender_ids: [a, b, c], change_reason: "grow" }, ctx);
    expect(rpc).toHaveBeenCalledWith("mcp_write_lender_related", expect.objectContaining({ p_table: "lender_duplicate_dismissals", p_action: "update", p_lender_id: a, p_record_id: c, p_patch: { lender_ids: [a, b, c] }, p_change_reason: "grow" }));
    rpc.mockResolvedValue({ data: { deleted: true } });
    await (deleteDismissal as unknown as Tool).handler({ lender_id: b, record_id: c, confirm: true }, ctx);
    expect(rpc).toHaveBeenLastCalledWith("mcp_write_lender_related", expect.objectContaining({ p_action: "delete", p_lender_id: b, p_record_id: c, p_confirm: true }));
  });
  it("surfaces the non-member refusal", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "lender_id is not part of this dismissal" } });
    const result = await (deleteDismissal as unknown as Tool).handler({ lender_id: a, record_id: c, confirm: true }, ctx);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("lender_id is not part of this dismissal");
  });
});
