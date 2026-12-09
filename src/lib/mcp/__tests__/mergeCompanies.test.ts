import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@lovable.dev/mcp-js", () => ({ defineTool: (tool: unknown) => tool }));
vi.mock("../supabase", () => ({
  supabaseForUser: vi.fn(), requireAuth: vi.fn(() => null),
  errorResult: (message: string) => ({ isError: true, message }),
  textResult: (data: unknown) => ({ data }),
}));
import tool from "../tools/merge-companies";
import { requireAuth, supabaseForUser } from "../supabase";

const keep = "11111111-1111-4111-8111-111111111111";
const dupA = "22222222-2222-4222-8222-222222222222";
const dupB = "33333333-3333-4333-8333-333333333333";
const ctx = {} as Parameters<typeof tool.handler>[1];
const rpc = vi.fn();
const invoke = (input: Record<string, unknown>) => tool.handler(input as Parameters<typeof tool.handler>[0], ctx);

beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockResolvedValue({ data: { merged: false }, error: null });
  vi.mocked(supabaseForUser).mockReturnValue({ rpc } as unknown as ReturnType<typeof supabaseForUser>);
});

describe("merge_companies", () => {
  it("previews by default and never confirms on its own", async () => {
    await invoke({ keep_company_id: keep, merge_company_ids: [dupA] });
    expect(rpc).toHaveBeenCalledWith("merge_companies", expect.objectContaining({ p_keep_company_id: keep, p_merge_company_ids: [dupA], p_dry_run: true, p_confirm: false }));
  });
  it("still previews when confirm is passed without dry_run:false", async () => {
    await invoke({ keep_company_id: keep, merge_company_ids: [dupA], confirm: true });
    expect(rpc).toHaveBeenCalledWith("merge_companies", expect.objectContaining({ p_dry_run: true, p_confirm: false }));
  });
  it("refuses a real merge without confirm and writes nothing", async () => {
    const res = (await invoke({ keep_company_id: keep, merge_company_ids: [dupA], dry_run: false })) as { isError: boolean; message: string };
    expect(res.isError).toBe(true);
    expect(res.message).toContain("confirm: true is required");
    expect(rpc).not.toHaveBeenCalled();
  });
  it("runs the real merge only with dry_run:false and confirm:true, passing provenance", async () => {
    await invoke({ keep_company_id: keep, merge_company_ids: [dupA, dupB], dry_run: false, confirm: true, source: "claude", change_reason: "duplicates" });
    expect(rpc).toHaveBeenCalledWith("merge_companies", { p_keep_company_id: keep, p_merge_company_ids: [dupA, dupB], p_dry_run: false, p_confirm: true, p_source: "claude", p_change_reason: "duplicates" });
  });
  it("drops the kept company and repeats from the merge list, and rejects an empty result", async () => {
    await invoke({ keep_company_id: keep, merge_company_ids: [dupA, keep, dupA] });
    expect(rpc).toHaveBeenCalledWith("merge_companies", expect.objectContaining({ p_merge_company_ids: [dupA] }));
    rpc.mockClear();
    const res = (await invoke({ keep_company_id: keep, merge_company_ids: [keep] })) as { isError: boolean };
    expect(res.isError).toBe(true);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("stops unauthenticated callers before any database call", async () => {
    vi.mocked(requireAuth).mockReturnValueOnce({ isError: true } as never);
    await invoke({ keep_company_id: keep, merge_company_ids: [dupA], dry_run: false, confirm: true });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("returns the database error (e.g. another workspace) as a tool error", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "Not allowed to merge these companies" } });
    expect(await invoke({ keep_company_id: keep, merge_company_ids: [dupA] })).toEqual({ isError: true, message: "Not allowed to merge these companies" });
  });
});
