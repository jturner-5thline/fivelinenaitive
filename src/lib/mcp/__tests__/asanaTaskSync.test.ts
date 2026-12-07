import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sendCreatedTaskToAsana } from "../asanaTaskSync";

const workspace = "d16030d3-4fa8-4083-930b-6832196b31f9";
const task = { id: "t1", title: "Call partner", description: "Quarterly check-in", due_date: "2027-01-15T00:00:00Z", assigned_to: "u1", company_id: workspace };

type Call = { table: string; op: string; payload?: unknown };
type Invoke = { action: string; task_data?: Record<string, unknown> };

/** Stand-in for the caller-scoped client: answers per table and per Asana action, recording every call. */
function fake(opts: { integration?: boolean; syncOn?: boolean; createTask?: (attempt: number) => Record<string, unknown> }) {
  const calls: Call[] = [];
  const invokes: Invoke[] = [];
  const rows: Record<string, unknown> = {
    integrations: opts.integration === false ? null : { id: "int1", config: { workspace_gid: "ws1" } },
    asana_sync_config: { id: "cfg1", sync_on_task_create: opts.syncOn !== false },
    asana_project_filters: { asana_project_gid: "proj1", asana_section_gid: "sec1" },
    profiles: { email: "jturner@5thline.co" },
    asana_webhooks: { id: "wh1", is_active: true, asana_webhook_gid: "whg1" },
    tasks: { asana_sync_error: "Asana said no" },
  };
  const from = (table: string) => {
    const call: Call = { table, op: "select" };
    calls.push(call);
    const b: Record<string, unknown> = {};
    for (const f of ["select", "eq", "limit"]) b[f] = () => b;
    for (const op of ["insert", "update", "upsert"]) b[op] = (payload: unknown) => { call.op = op; call.payload = payload; return b; };
    b.maybeSingle = async () => ({ data: rows[table] ?? null, error: null });
    b.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(resolve);
    return b;
  };
  let attempts = 0;
  const invoke = vi.fn(async (_name: string, { body }: { body: Invoke }) => {
    invokes.push(body);
    if (body.action === "workspace_users") return { data: { success: true, users: [{ gid: "asana-user-1", email: "JTurner@5thline.co" }] }, error: null };
    if (body.action === "get_webhook") return { data: { success: true, webhook: { active: true } }, error: null };
    if (body.action === "create_task") return { data: (opts.createTask ?? (() => ({ success: true, task: { gid: "A123" }, http_status: 201 })))(++attempts), error: null };
    return { data: null, error: null };
  });
  const client = { from, functions: { invoke }, auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) } } as unknown as SupabaseClient;
  return { client, calls, invokes };
}
const created = (f: ReturnType<typeof fake>) => f.invokes.filter((i) => i.action === "create_task");
const taskUpdates = (f: ReturnType<typeof fake>) => f.calls.filter((c) => c.table === "tasks" && c.op === "update").map((c) => c.payload as Record<string, unknown>);

describe("sendCreatedTaskToAsana", () => {
  it("creates the Asana task in the configured project and section, assigned by email, and stores its id", async () => {
    const f = fake({});
    const result = await sendCreatedTaskToAsana(f.client, task, "u1");
    expect(result).toEqual({ status: "synced", asana_task_gid: "A123", detail: null });
    expect(created(f)).toHaveLength(1);
    expect(created(f)[0].task_data).toEqual({
      name: "Call partner", notes: "Quarterly check-in", due_on: "2027-01-15", assignee: "asana-user-1",
      workspace: "ws1", memberships: [{ project: "proj1", section: "sec1" }],
    });
    expect(taskUpdates(f)).toContainEqual(expect.objectContaining({ asana_task_gid: "A123", asana_sync_status: "synced" }));
    expect(f.calls.find((x) => x.table === "asana_sync_log")!.payload).toMatchObject({ task_id: "t1", success: true, triggered_by: "u1", company_id: workspace });
  });

  it("sends nothing when the workspace has no connected Asana", async () => {
    const f = fake({ integration: false });
    const result = await sendCreatedTaskToAsana(f.client, task, "u1");
    expect(result.status).toBe("skipped");
    expect(f.invokes).toHaveLength(0);
    expect(taskUpdates(f)).toEqual([{ asana_sync_status: "disabled" }]);
  });

  it("sends nothing when sending new tasks to Asana is turned off", async () => {
    const f = fake({ syncOn: false });
    expect((await sendCreatedTaskToAsana(f.client, task, "u1")).status).toBe("skipped");
    expect(created(f)).toHaveLength(0);
  });

  it("reports a rejected send without retrying and marks the task as failed", async () => {
    const f = fake({ createTask: () => ({ success: false, error: "Asana said no", http_status: 400 }) });
    const result = await sendCreatedTaskToAsana(f.client, task, "u1");
    expect(result).toEqual({ status: "failed", asana_task_gid: null, detail: "Asana said no" });
    expect(created(f)).toHaveLength(1);
    expect(taskUpdates(f)).toContainEqual(expect.objectContaining({ asana_sync_status: "failed", asana_sync_error: "Asana said no" }));
  });

  it("retries a temporary Asana outage and then succeeds", async () => {
    const f = fake({ createTask: (n) => n === 1 ? { success: false, error: "busy", http_status: 503 } : { success: true, task: { gid: "A9" }, http_status: 201 } });
    expect((await sendCreatedTaskToAsana(f.client, task, "u1")).asana_task_gid).toBe("A9");
    expect(created(f)).toHaveLength(2);
  });
});
