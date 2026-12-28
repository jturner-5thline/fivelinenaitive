import { beforeEach, describe, expect, it, vi } from "vitest";
import { ACTOR, DEAL_ID, FIFTH_LINE, OWNER_CASES, followUpDb } from "@/test/followUpDb";

vi.mock("@lovable.dev/mcp-js", () => ({ defineTool: (tool: unknown) => tool }));
vi.mock("../supabase", () => ({
  supabaseForUser: vi.fn(), requireAuth: vi.fn(() => null),
  errorResult: (message: string) => ({ isError: true, message }),
  textResult: (data: unknown) => ({ data }),
  resolveStageInput: vi.fn(async (_sb, _pipeline, stage: string) => stage),
  withStageLabels: vi.fn(async (_sb, rows) => rows),
}));
vi.mock("../asanaTaskSync", () => ({ sendCreatedTaskToAsana: vi.fn(async () => ({ status: "synced", asana_task_gid: "g1", detail: null })) }));
import tool from "../tools/update-deal";
import { supabaseForUser } from "../supabase";
import { sendCreatedTaskToAsana } from "../asanaTaskSync";

const ctx = { getUserId: () => ACTOR } as unknown as Parameters<typeof tool.handler>[1];
type Result = { isError?: boolean; data?: { status?: string; follow_up_task?: Record<string, unknown> } };
const invoke = (input: Record<string, unknown>) =>
  tool.handler({ deal_id: DEAL_ID, response_mode: "summary", ...input } as Parameters<typeof tool.handler>[0], ctx) as Promise<Result>;

let db: ReturnType<typeof followUpDb>;
let deal: Record<string, unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  db = followUpDb();
  deal = { id: DEAL_ID, company: "Acme", company_id: FIFTH_LINE, pipeline_id: "p1", status: "on-track", stage: "x", deal_owner: "Paz Piña" };
  db.tables.deals.push(deal);
  const rpc = vi.fn(async (_name, args) => {
    Object.assign(deal, args.p_patch, { status: args.p_status });
    return { data: { ...deal }, error: null };
  });
  vi.mocked(supabaseForUser).mockReturnValue({ rpc, from: db.from } as unknown as ReturnType<typeof supabaseForUser>);
});

describe("connector: follow-up task on On Hold / Archived", () => {
  it.each(OWNER_CASES)("creates one task when the owner is %s", async (_label, owner, assignee, matched) => {
    deal.deal_owner = owner;
    const res = await invoke({ status: "on-hold", notes: "Paused" });
    expect(db.followUps()).toEqual([expect.objectContaining({ assigned_to: assignee, assigned_by: ACTOR })]);
    expect(res.data?.follow_up_task).toMatchObject({ action: "created", assigned_to: assignee, owner_matched: matched, asana: { status: "synced" } });
  });

  it("uses an owner changed in the same call", async () => {
    deal.deal_owner = null;
    const res = await invoke({ status: "archived", notes: "Done", deal_owner: "Paz Piña" });
    expect(res.data?.follow_up_task).toMatchObject({ owner_matched: true });
  });

  it("adds no second task on a repeat status or a second change", async () => {
    await invoke({ status: "on-hold", notes: "Paused" });
    expect((await invoke({ status: "on-hold", notes: "Again" })).data?.follow_up_task).toBeUndefined();
    const res = await invoke({ status: "archived", notes: "Done" });
    expect(res.data?.follow_up_task).toMatchObject({ action: "updated" });
    expect(db.followUps()).toHaveLength(1);
    expect(db.followUps()[0].due_date).not.toBeNull();
    expect(sendCreatedTaskToAsana).toHaveBeenCalledTimes(1);
  });

  it("keeps the status change and reports a failed task", async () => {
    db.failures.push({ table: "tasks", op: "insert", message: "permission denied" });
    const res = await invoke({ status: "on-hold", notes: "Paused" });
    expect(res.isError).toBeUndefined();
    expect(res.data).toMatchObject({ status: "on-hold", follow_up_task: { action: "failed", error: "permission denied" } });
  });
});
