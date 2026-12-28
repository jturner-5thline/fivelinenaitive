import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@lovable.dev/mcp-js", () => ({ defineTool: (tool: unknown) => tool }));
vi.mock("../supabase", () => ({
  supabaseForUser: vi.fn(), requireAuth: vi.fn(() => null),
  errorResult: (message: string) => ({ isError: true, message }),
  textResult: (data: unknown) => ({ data }),
  resolveStageInput: vi.fn(async (_sb, _pipeline, stage: string) => (stage === "Terms Issued" ? "terms-issued" : stage)),
  withStageLabels: vi.fn(async (_sb, rows) => rows),
}));
vi.mock("../../deals/lifecycleFollowUpCore", () => ({ runLifecycleFollowUp: vi.fn() }));
import tool from "../tools/update-deal";
import { supabaseForUser } from "../supabase";
import { runLifecycleFollowUp } from "../../deals/lifecycleFollowUpCore";
import { STATUS_NOTE_REQUIRED } from "../dealStatus";

const deal_id = "11111111-1111-4111-8111-111111111111";
const pipeline_id = "22222222-2222-4222-8222-222222222222";
const ctx = { getUserId: () => "user-1" } as unknown as Parameters<typeof tool.handler>[1];
type Result = { isError?: boolean; message?: string; data?: Record<string, unknown> };
const invoke = (input: Record<string, unknown>) =>
  tool.handler(input as Parameters<typeof tool.handler>[0], ctx) as Promise<Result>;

const pipelines = [{
  id: pipeline_id, is_default: true, closing_date_required_from_stage: "proposal-issued",
  stages: [{ id: "pre-credit-needs", label: "Pre-Credit Needs" }, { id: "proposal-issued", label: "Proposal Issued" }, { id: "terms-issued", label: "Terms Issued" }],
}];

let deal: Record<string, unknown>;
const rpc = vi.fn();
const update = vi.fn();
const insert = vi.fn();
const from = vi.fn((table: string) => {
  const rows = () => (table === "deal_pipelines" ? { data: pipelines, error: null } : { data: deal, error: null });
  const builder: Record<string, unknown> = {
    select: () => builder,
    eq: () => builder,
    update: (patch: unknown) => { update(patch); return builder; },
    insert: (row: unknown) => { insert(row); return builder; },
    maybeSingle: async () => rows(),
    then: (resolve: (value: unknown) => unknown) => resolve(rows()),
  };
  return builder;
});
const nothingWritten = () => {
  expect(rpc).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
  expect(insert).not.toHaveBeenCalled();
  expect(runLifecycleFollowUp).not.toHaveBeenCalled();
};
const sent = () => rpc.mock.calls[0][1] as { p_status: string | null; p_note: string; p_pipeline_id: string | null; p_patch: Record<string, unknown> };

beforeEach(() => {
  vi.clearAllMocks();
  deal = {
    id: deal_id, company: "Acme", company_id: "ws-1", pipeline_id, stage: "terms-issued", status: "on-track",
    closing_date: "2027-01-08", notes: "<p>old</p>", deal_owner: "James Turner", manager: null,
  };
  rpc.mockImplementation(async (_name, args) => ({ data: { ...deal, ...args.p_patch, status: args.p_status, notes: args.p_note }, error: null }));
  vi.mocked(supabaseForUser).mockReturnValue({ rpc, from } as unknown as ReturnType<typeof supabaseForUser>);
});

describe("update_deal status", () => {
  it("saves a changed status and its note in one call, accepting the display label in any case", async () => {
    const res = await invoke({ deal_id, status: "AT risk", notes: "Lender slipping", response_mode: "summary" });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][0]).toBe("mcp_update_deal_status");
    expect(sent()).toMatchObject({ p_status: "at-risk", p_note: "<p>Lender slipping</p>", p_pipeline_id: null, p_patch: {} });
    expect(update).not.toHaveBeenCalled();
    expect(res.data).toMatchObject({ status: "at-risk" });
    expect(runLifecycleFollowUp).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ previousStatus: "on-track", nextStatus: "at-risk", companyId: "ws-1", currentUserId: "user-1", managerUserId: "James Turner" }));
  });
  it("refuses a change without a note and writes nothing, other fields included", async () => {
    const res = await invoke({ deal_id, status: "on-hold", value: 5, sourced_via: "Referral", deal_type: ["abl"] });
    expect(res).toEqual({ isError: true, message: STATUS_NOTE_REQUIRED });
    nothingWritten();
  });
  it("treats empty note markup as no note, and clearing the status as a change", async () => {
    expect((await invoke({ deal_id, status: null, notes: "<p></p>" })).message).toBe(STATUS_NOTE_REQUIRED);
    nothingWritten();
    await invoke({ deal_id, status: null, notes: "Cleared" });
    expect(sent().p_status).toBeNull();
  });
  it("rejects an unknown value and lists the valid ones", async () => {
    const res = await invoke({ deal_id, status: "paused", notes: "x" });
    expect(res.isError).toBe(true);
    for (const value of ["on-track", "at-risk", "off-track", "on-hold", "archived", "null"]) expect(res.message).toContain(value);
    nothingWritten();
  });
  it("ignores the current status passed again, with no note needed", async () => {
    const res = await invoke({ deal_id, status: "On Track" });
    expect(res.data).toMatchObject({ status: "on-track" });
    nothingWritten();
    await invoke({ deal_id, status: "on-track", value: 5 });
    expect(update).toHaveBeenCalledWith({ value: 5 });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("requires a closing date to leave Off Track in a stage that needs one", async () => {
    Object.assign(deal, { status: "off-track", closing_date: null });
    const res = await invoke({ deal_id, status: "on-track", notes: "Back" });
    expect(res).toEqual({ isError: true, message: "Add a closing date before taking this deal off Off Track." });
    nothingWritten();
    await invoke({ deal_id, status: "on-track", notes: "Back", closing_date: "2027-05-01" });
    expect(sent()).toMatchObject({ p_status: "on-track", p_patch: { closing_date: "2027-05-01" } });
  });
  it("does not require a date to go from Off Track to On Hold", async () => {
    Object.assign(deal, { status: "off-track", closing_date: null });
    await invoke({ deal_id, status: "On Hold", notes: "Parked" });
    expect(sent().p_status).toBe("on-hold");
  });
  it("moves to Off Track without needing a closing date", async () => {
    deal.closing_date = null;
    await invoke({ deal_id, status: "Off Track", notes: "Stalled", stage: "Terms Issued" });
    expect(sent()).toMatchObject({ p_status: "off-track", p_patch: { stage: "terms-issued" } });
  });
  it("sends status with a stage change and every other field through the one save", async () => {
    await invoke({ deal_id, status: "at-risk", notes: "n", stage: "Terms Issued", value: 9, sourced_via: undefined, referred_by: "Pat" });
    expect(sent().p_patch).toEqual({ stage: "terms-issued", value: 9, referred_by: "Pat" });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(update).not.toHaveBeenCalled();
  });
  it("keeps status when combined with a pipeline or company change", async () => {
    const crm_company_id = "33333333-3333-4333-8333-333333333333";
    await invoke({ deal_id, status: "at-risk", notes: "n", pipeline_id, stage: "Terms Issued", crm_company_id });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][0]).toBe("mcp_update_deal_status");
    expect(sent()).toMatchObject({ p_status: "at-risk", p_pipeline_id: pipeline_id, p_patch: { stage: "Terms Issued", crm_company_id } });
  });
  it("reports a refused save and runs no follow-up", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "Deals cannot be moved into or out of the Distressed Debt pipeline" } });
    expect(await invoke({ deal_id, status: "at-risk", notes: "n" })).toEqual({ isError: true, message: "Deals cannot be moved into or out of the Distressed Debt pipeline" });
    expect(update).not.toHaveBeenCalled();
    expect(runLifecycleFollowUp).not.toHaveBeenCalled();
  });
});
