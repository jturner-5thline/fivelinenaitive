import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@lovable.dev/mcp-js", () => ({ defineTool: (tool: unknown) => tool }));
vi.mock("../supabase", () => ({
  supabaseForUser: vi.fn(), requireAuth: vi.fn(() => null),
  errorResult: (message: string) => ({ isError: true, message }),
  textResult: (data: unknown) => ({ data }),
  resolveStageInput: vi.fn(), withStageLabels: vi.fn(),
}));
vi.mock("../statusNotes", () => ({ writeDealStatusNote: vi.fn() }));
vi.mock("../closingDateCheck", () => ({ closingDateBlocksUpdate: vi.fn(async () => null) }));
import { closingDateBlocksUpdate } from "../closingDateCheck";
import tool from "../tools/update-deal";
import { requireAuth, resolveStageInput, supabaseForUser, withStageLabels } from "../supabase";
import { writeDealStatusNote } from "../statusNotes";

const deal_id = "11111111-1111-4111-8111-111111111111";
const pipeline_id = "22222222-2222-4222-8222-222222222222";
const ctx = {} as Parameters<typeof tool.handler>[1];
const rpc = vi.fn();
const from = vi.fn();
const invoke = (input: Record<string, unknown>) => tool.handler(input as Parameters<typeof tool.handler>[0], ctx);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(supabaseForUser).mockReturnValue({ rpc, from } as unknown as ReturnType<typeof supabaseForUser>);
});
describe("update_deal Distressed Debt fields", () => {
  const dealRow = (deal_class: string) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { deal_class, pipeline_id: "current" }, error: null }) }) }) });
  it("rejects Our Fee and dd_ fields on a deal outside the Distressed Debt pipeline without writing", async () => {
    from.mockReturnValue(dealRow("standard"));
    const res = (await invoke({ deal_id, success_fee_percent: 4, dd_arr: 100 })) as { isError: boolean; message: string };
    expect(res.isError).toBe(true);
    expect(res.message).toContain("Distressed Debt pipeline: dd_arr, success_fee_percent");
    expect(from).toHaveBeenCalledTimes(1);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("writes only the passed fields on a Distressed Debt deal, with null clearing a value", async () => {
    const update = vi.fn(() => ({ eq: () => ({ select: () => ({ maybeSingle: async () => ({ data: { id: deal_id }, error: null }) }) }) }));
    from.mockReturnValueOnce(dealRow("distressed")).mockReturnValue({ update });
    vi.mocked(withStageLabels).mockImplementation(async (_sb, rows) => rows as never);
    await invoke({ deal_id, success_fee_percent: 4, dd_ebitda: -5000, dd_sale_type: null });
    expect(update).toHaveBeenCalledWith({ success_fee_percent: 4, dd_ebitda: -5000, dd_sale_types: null });
  });
});
describe("update_deal target pipeline", () => {
  it("requires stage before any write, including notes", async () => {
    expect(await invoke({ deal_id, pipeline_id, notes: "not written" })).toEqual({ isError: true, message: "stage is required when pipeline_id is passed." });
    expect(rpc).not.toHaveBeenCalled();
    expect(writeDealStatusNote).not.toHaveBeenCalled();
  });
  it("refuses a move without a closing date before writing anything, notes included", async () => {
    vi.mocked(closingDateBlocksUpdate).mockResolvedValueOnce("Add a closing date before moving to this stage.");
    expect(await invoke({ deal_id, stage: "Proposal Issued", notes: "not written", channel_partner_id: null }))
      .toEqual({ isError: true, message: "Add a closing date before moving to this stage." });
    expect(rpc).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
    expect(writeDealStatusNote).not.toHaveBeenCalled();
  });
  it("passes label to the atomic target-pipeline resolver, not current-pipeline resolution", async () => {
    const updated = { id: deal_id, pipeline_id, pipeline_name: "In Development", stage: "on-hold", stage_label: "Benched" };
    rpc.mockResolvedValue({ data: updated, error: null });
    expect(await invoke({ deal_id, pipeline_id, stage: "Benched", value: 200 })).toEqual({ data: updated });
    expect(rpc).toHaveBeenCalledWith("mcp_update_deal_pipeline", { p_deal_id: deal_id, p_pipeline_id: pipeline_id, p_patch: { stage: "Benched", value: 200 } });
    expect(resolveStageInput).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
  });
  it.each(["Target pipeline not found or you do not have access", "Stage does not exist in target pipeline", "Deals cannot be moved into or out of the Distressed Debt pipeline"])("rejects %s without writing notes", async (message) => {
    rpc.mockResolvedValue({ data: null, error: { message } });
    expect(await invoke({ deal_id, pipeline_id, stage: "on-hold", notes: "not written" })).toEqual({ isError: true, message });
    expect(writeDealStatusNote).not.toHaveBeenCalled();
  });
  it("keeps omitted-pipeline stage resolution and direct update unchanged", async () => {
    const current = { pipeline_id: "current" };
    const updated = { id: deal_id, pipeline_id: "current", stage: "resolved-current" };
    const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), update: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValueOnce({ data: current }).mockResolvedValueOnce({ data: updated }) };
    from.mockReturnValue(query);
    vi.mocked(resolveStageInput).mockResolvedValue("resolved-current");
    vi.mocked(withStageLabels).mockResolvedValue([{ ...updated, stage_label: "Current label", pipeline_name: "Current" }]);
    await invoke({ deal_id, stage: "Current label" });
    expect(resolveStageInput).toHaveBeenCalledWith(expect.anything(), "current", "Current label");
    expect(query.update).toHaveBeenCalledWith({ stage: "resolved-current" });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("rejects unauthenticated callers", async () => {
    vi.mocked(requireAuth).mockReturnValueOnce({ content: [{ type: "text", text: "Not authenticated" }], isError: true });
    expect(await invoke({ deal_id, pipeline_id, stage: "on-hold" })).toHaveProperty("isError", true);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("validates pipeline UUIDs", () => {
    expect(tool.inputSchema.pipeline_id.safeParse("not-a-uuid").success).toBe(false);
    expect(tool.inputSchema.pipeline_id.safeParse(pipeline_id).success).toBe(true);
  });
});
describe("update_deal source and intro links", () => {
  const CONTACT = "44444444-4444-4444-8444-444444444444";
  const tableMocks = (opts: { contactFound: boolean; update: ReturnType<typeof vi.fn> }) => (table: string) => {
    if (table === "contacts") return { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: opts.contactFound ? { id: CONTACT } : null, error: null }) }) }) }) };
    if (table === "company_settings") return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { deal_sourced_via_options: ["Referral", "Channel Partner"] }, error: null }) }) }) };
    return {
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: deal_id, company_id: "ws-1", sourced_via: "Channel Partner", channel_partner_id: null }, error: null }) }) }),
      update: opts.update,
    };
  };
  const okUpdate = () => vi.fn(() => ({ eq: () => ({ select: () => ({ maybeSingle: async () => ({ data: { id: deal_id }, error: null }) }) }) }));
  it("rejects an intro contact from another workspace without writing", async () => {
    const update = okUpdate();
    from.mockImplementation(tableMocks({ contactFound: false, update }));
    const res = (await invoke({ deal_id, referred_by_contact_id: CONTACT })) as { isError: boolean; message: string };
    expect(res.isError).toBe(true);
    expect(res.message).toContain("referred_by_contact_id: contact not found in this deal's workspace");
    expect(update).not.toHaveBeenCalled();
  });
  it("rejects a Sourced Via value that is not a workspace option", async () => {
    const update = okUpdate();
    from.mockImplementation(tableMocks({ contactFound: true, update }));
    const res = (await invoke({ deal_id, sourced_via: "Carrier pigeon" })) as { isError: boolean; message: string };
    expect(res.message).toContain("is not a Sourced Via option");
    expect(update).not.toHaveBeenCalled();
  });
  it("corrects Sourced Via to the stored option label and sets the intro contact, and flags a missing partner", async () => {
    const update = okUpdate();
    from.mockImplementation(tableMocks({ contactFound: true, update }));
    vi.mocked(withStageLabels).mockImplementation(async (_sb, rows) => rows as never);
    const res = (await invoke({ deal_id, sourced_via: "channel partner", referred_by_contact_id: CONTACT })) as { data: { channel_partner_missing: boolean } };
    expect(update).toHaveBeenCalledWith({ sourced_via: "Channel Partner", referred_by_contact_id: CONTACT });
    expect(res.data.channel_partner_missing).toBe(true);
  });
});


describe("update_deal referring company", () => {
  const company = "55555555-5555-4555-8555-555555555555";
  const query = (found: boolean) => {
    const update = vi.fn().mockReturnThis();
    const b = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), update,
      maybeSingle: vi.fn(async () => ({ data: { id: deal_id, company_id: "ws-1" }, error: null })) };
    from.mockImplementation((table: string) => table === "crm_companies"
      ? { ...b, maybeSingle: vi.fn(async () => ({ data: found ? { id: company } : null, error: null })) } : b);
    vi.mocked(withStageLabels).mockImplementation(async (_sb, rows) => rows as never);
    return b;
  };
  it("validates and saves a same-workspace company", async () => {
    const b = query(true);
    await invoke({ deal_id, referred_by_crm_company_id: company });
    expect(b.eq).toHaveBeenCalledWith("org_company_id", "ws-1");
    expect(b.update).toHaveBeenCalledWith({ referred_by_crm_company_id: company });
  });
  it("rejects another workspace company without writing", async () => {
    const b = query(false);
    expect(await invoke({ deal_id, referred_by_crm_company_id: company })).toMatchObject({ isError: true, message: expect.stringContaining("company not found in this deal's workspace") });
    expect(b.update).not.toHaveBeenCalled();
  });
  it("allows an explicit null clear without a company lookup", async () => {
    const b = query(true);
    expect(tool.inputSchema.referred_by_crm_company_id.safeParse(null).success).toBe(true);
    await invoke({ deal_id, referred_by_crm_company_id: null });
    expect(b.update).toHaveBeenCalledWith({ referred_by_crm_company_id: null });
    expect(from).not.toHaveBeenCalledWith("crm_companies");
  });
});
