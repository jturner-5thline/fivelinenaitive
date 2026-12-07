import { describe, expect, it, vi, beforeEach } from "vitest";
vi.mock("@lovable.dev/mcp-js", async (importOriginal) => ({ ...(await importOriginal<typeof import("@lovable.dev/mcp-js")>()), defineTool: (t: unknown) => t, defineMcp: (c: unknown) => c }));
vi.mock("../supabase", () => ({
  supabaseForUser: vi.fn(), requireAuth: (ctx: { isAuthenticated: () => boolean }) => ctx.isAuthenticated() ? null : { isError: true, content: [{ type: "text", text: "Not authenticated" }] },
  textResult: (payload: unknown) => ({ content: [{ type: "text", text: JSON.stringify(payload) }] }),
  errorResult: (error: string) => ({ isError: true, content: [{ type: "text", text: error }] }),
  withStageLabels: async (_sb: unknown, rows: unknown[]) => rows,
  resolveStageInput: async (_sb: unknown, _p: unknown, stage: string) => stage,
}));
import createTask from "../tools/create-task";
import listTasks from "../tools/list-tasks";
import setContact from "../tools/set-channel-partner-contact";
import getMetrics from "../tools/get-channel-partner-metrics";
import listDeals from "../tools/list-deals";
import updateDeal from "../tools/update-deal";
import mcp from "../index";
import { supabaseForUser } from "../supabase";

const me = "0d9e7ce7-3b8f-45aa-83b5-107c90817133";
const teammate = "563ce159-cb81-48c0-9ac4-c01bb65d1536";
const workspace = "d16030d3-4fa8-4083-930b-6832196b31f9";
const crm = "8de101e1-c419-43ff-b8bc-b5d40a43e1a9";
const partner = "15703424-b808-418c-9ac7-0c888b1054a2";
const deal = "1c564a93-cb80-4f55-90fd-b2051c00c28d";
const ctx = { isAuthenticated: () => true, getUserId: () => me };
type Result = { isError?: boolean; content: { text: string }[] };
type Tool = { name: string; handler: (input: Record<string, unknown>, ctx: unknown) => Promise<Result>; inputSchema: Record<string, { safeParse: (v: unknown) => { success: boolean } }> };

type Call = { table: string; op: string; filters: Array<[string, ...unknown[]]>; payload?: unknown };
/** Minimal chainable stand-in for the caller-scoped client: records every call and answers per table. */
function fakeClient(answers: Record<string, (call: Call) => { data: unknown; error: { message: string } | null; count?: number }>) {
  const calls: Call[] = [];
  const rpc = vi.fn(async () => ({ data: null, error: null }) as { data: unknown; error: { message: string } | null });
  const from = (table: string) => {
    const call: Call = { table, op: "select", filters: [] };
    calls.push(call);
    const answer = () => (answers[table] ?? (() => ({ data: null, error: null })))(call);
    const b: Record<string, unknown> = {};
    for (const f of ["eq", "in", "is", "not", "or", "ilike", "gte", "lt", "order", "limit", "range"]) b[f] = (...args: unknown[]) => { call.filters.push([f, ...args]); return b; };
    b.select = () => b;
    b.insert = (payload: unknown) => { call.op = "insert"; call.payload = payload; return b; };
    b.update = (payload: unknown) => { call.op = "update"; call.payload = payload; return b; };
    b.maybeSingle = async () => answer();
    b.then = (resolve: (v: unknown) => unknown) => Promise.resolve(answer()).then(resolve);
    return b;
  };
  return { client: { from, rpc }, calls, rpc };
}
const use = (c: ReturnType<typeof fakeClient>) => vi.mocked(supabaseForUser).mockReturnValue(c.client as unknown as ReturnType<typeof supabaseForUser>);
const member = () => ({ data: { company_id: workspace, user_id: teammate }, error: null });
beforeEach(() => vi.mocked(supabaseForUser).mockReset());

describe("create_task", () => {
  const tool = createTask as unknown as Tool;
  it("saves with the caller as assigner, the workspace as owner and the given company as the CRM company", async () => {
    const c = fakeClient({
      company_members: member,
      crm_companies: () => ({ data: { id: crm }, error: null }),
      tasks: (call) => ({ data: { id: "t1", ...(call.payload as object) }, error: null }),
    });
    use(c);
    const res = await tool.handler({ title: "Check in", company_id: crm, assigned_to: teammate, due_date: "2026-12-12" }, ctx);
    expect(res.isError).toBeFalsy();
    const insert = c.calls.find((x) => x.table === "tasks" && x.op === "insert")!;
    expect(insert.payload).toMatchObject({ assigned_by: me, created_by: me, assigned_to: teammate, company_id: workspace, crm_company_id: crm, due_date: "2026-12-12", status: "not_started" });
  });
  it("assigns to the caller when no assignee is given", async () => {
    const c = fakeClient({ company_members: member, tasks: (call) => ({ data: { id: "t1", ...(call.payload as object) }, error: null }) });
    use(c);
    await tool.handler({ title: "Follow up" }, ctx);
    const insert = c.calls.find((x) => x.op === "insert")!;
    expect(insert.payload).toMatchObject({ assigned_by: me, assigned_to: me, company_id: workspace });
    expect(insert.payload).not.toHaveProperty("crm_company_id");
  });
  it("links a channel partner and its company", async () => {
    const c = fakeClient({
      company_members: member,
      channel_partners: () => ({ data: { id: partner, company_id: workspace, crm_company_id: crm }, error: null }),
      crm_companies: () => ({ data: { id: crm }, error: null }),
      tasks: (call) => ({ data: { id: "t1", ...(call.payload as object) }, error: null }),
    });
    use(c);
    await tool.handler({ title: "Partner check-in", channel_partner_id: partner }, ctx);
    expect(c.calls.find((x) => x.op === "insert")!.payload).toMatchObject({ channel_partner_id: partner, crm_company_id: crm });
  });
  it("refuses a company, partner or assignee outside the caller's workspace and saves nothing", async () => {
    const outsideCompany = fakeClient({ company_members: member, crm_companies: () => ({ data: null, error: null }) });
    use(outsideCompany);
    expect((await tool.handler({ title: "x", company_id: crm }, ctx)).isError).toBe(true);
    expect(outsideCompany.calls.some((x) => x.op === "insert")).toBe(false);

    const otherWorkspacePartner = fakeClient({ company_members: member, channel_partners: () => ({ data: { id: partner, company_id: "other", crm_company_id: crm }, error: null }) });
    use(otherWorkspacePartner);
    expect((await tool.handler({ title: "x", channel_partner_id: partner }, ctx)).isError).toBe(true);
    expect(otherWorkspacePartner.calls.some((x) => x.op === "insert")).toBe(false);

    const outsider = fakeClient({ company_members: (call) => call.filters.some((f) => f[1] === "user_id" && f[2] === teammate && call.filters.length > 1 && call.filters[0][1] === "company_id") ? { data: null, error: null } : member() });
    use(outsider);
    expect((await tool.handler({ title: "x", assigned_to: teammate }, ctx)).isError).toBe(true);
    expect(outsider.calls.some((x) => x.op === "insert")).toBe(false);
  });
  it("reports the Asana outcome with the saved task and never looks up Asana when send_to_asana is false", async () => {
    const answers = { company_members: member, tasks: (call: Call) => ({ data: { id: "t1", ...(call.payload as object) }, error: null }) };
    const noAsana = fakeClient(answers);
    use(noAsana);
    const res = await tool.handler({ title: "Follow up" }, ctx);
    expect(JSON.parse(res.content[0].text)).toMatchObject({ id: "t1", asana: { status: "skipped", asana_task_gid: null } });
    expect(noAsana.calls.some((x) => x.table === "integrations")).toBe(true);

    const optedOut = fakeClient(answers);
    use(optedOut);
    const skipped = await tool.handler({ title: "Follow up", send_to_asana: false }, ctx);
    expect(JSON.parse(skipped.content[0].text).asana).toMatchObject({ status: "skipped", detail: "send_to_asana was false." });
    expect(optedOut.calls.some((x) => x.table === "integrations")).toBe(false);
  });
  it("rejects unauthenticated callers", async () => {
    expect((await tool.handler({ title: "x" }, { isAuthenticated: () => false, getUserId: () => null })).isError).toBe(true);
  });
});

describe("list_tasks", () => {
  it("returns tasks linked to the partner or its company", async () => {
    const c = fakeClient({ channel_partners: () => ({ data: { id: partner, crm_company_id: crm }, error: null }), tasks: () => ({ data: [], error: null }) });
    use(c);
    await (listTasks as unknown as Tool).handler({ channel_partner_id: partner, open_only: true, limit: 50 }, ctx);
    const q = c.calls.find((x) => x.table === "tasks")!;
    expect(q.filters).toContainEqual(["or", `channel_partner_id.eq.${partner},crm_company_id.eq.${crm}`]);
    expect(q.filters).toContainEqual(["is", "completed_at", null]);
  });
});

describe("set_channel_partner_contact", () => {
  const tool = setContact as unknown as Tool;
  it("needs at least one flag", async () => {
    use(fakeClient({}));
    expect((await tool.handler({ partner_id: partner, contact_id: crm }, ctx)).isError).toBe(true);
  });
  it("passes only the flags given and leaves the other unchanged", async () => {
    const c = fakeClient({});
    c.rpc.mockResolvedValue({ data: { contact_id: crm, is_primary: false, receives_partner_newsletter: false }, error: null });
    use(c);
    const res = await tool.handler({ partner_id: partner, contact_id: crm, receives_partner_newsletter: false }, ctx);
    expect(res.isError).toBeFalsy();
    expect(c.rpc).toHaveBeenCalledWith("set_channel_partner_contact", { p_partner_id: partner, p_contact_id: crm, p_is_primary: null, p_receives_newsletter: false });
  });
  it("explains a contact that is not one of the partner's company contacts", async () => {
    const c = fakeClient({});
    c.rpc.mockResolvedValue({ data: null, error: { message: 'new row violates row-level security policy for table "channel_partner_contacts"' } });
    use(c);
    const res = await tool.handler({ partner_id: partner, contact_id: crm, is_primary: true }, ctx);
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/not one of this channel partner's company contacts/);
  });
});

describe("deal links to channel partners", () => {
  it("list_deals filters by channel partner", async () => {
    const c = fakeClient({ deals: () => ({ data: [], error: null, count: 0 }) });
    use(c);
    await (listDeals as unknown as Tool).handler({ channel_partner_id: partner, limit: 50, offset: 0 }, ctx);
    expect(c.calls.find((x) => x.table === "deals")!.filters).toContainEqual(["eq", "channel_partner_id", partner]);
  });
  it("update_deal links a partner the caller can see, and refuses one it cannot", async () => {
    const ok = fakeClient({ channel_partners: () => ({ data: { id: partner }, error: null }), deals: () => ({ data: { id: deal, stage: "s", pipeline_id: "p" }, error: null }) });
    use(ok);
    expect((await (updateDeal as unknown as Tool).handler({ deal_id: deal, channel_partner_id: partner }, ctx)).isError).toBeFalsy();
    expect(ok.calls.find((x) => x.table === "deals" && x.op === "update")!.payload).toEqual({ channel_partner_id: partner });

    const hidden = fakeClient({ channel_partners: () => ({ data: null, error: null }) });
    use(hidden);
    expect((await (updateDeal as unknown as Tool).handler({ deal_id: deal, channel_partner_id: partner }, ctx)).isError).toBe(true);
    expect(hidden.calls.some((x) => x.op === "update")).toBe(false);
  });
});

describe("get_channel_partner_metrics", () => {
  it("is registered with the other new tool and validates as_of", () => {
    const names = (mcp as unknown as { tools: { name: string }[] }).tools.map((t) => t.name);
    expect(names).toContain("get_channel_partner_metrics");
    expect(names).toContain("set_channel_partner_contact");
    const tool = getMetrics as unknown as Tool;
    expect(tool.inputSchema.as_of.safeParse("2026-12-06").success).toBe(true);
    expect(tool.inputSchema.as_of.safeParse("Dec 6").success).toBe(false);
  });
  it("reads only the caller's workspace history and reports both windows", async () => {
    const c = fakeClient({
      company_members: member,
      channel_partner_history: () => ({ data: [{ channel_partner_id: partner, event_type: "added", from_stage: null, to_stage: "trial", occurred_at: "2026-10-01T00:00:00Z" }], error: null }),
      deals: () => ({ data: [{ id: deal, company: "Acme", stage: "s", pipeline_id: "p", value: 5, sourced_via: "Channel Partner", created_at: "2026-11-10T00:00:00Z", channel_partner_id: partner }], error: null }),
      channel_partners: () => ({ data: [{ id: partner, stage: "trial", crm_companies: { name: "Blount Capital" } }], error: null }),
    });
    use(c);
    const res = await (getMetrics as unknown as Tool).handler({ as_of: "2026-12-06" }, ctx);
    const out = JSON.parse(res.content[0].text);
    expect(c.calls.find((x) => x.table === "channel_partner_history")!.filters).toContainEqual(["eq", "company_id", workspace]);
    expect(out.trailing_3_months.partners_in_trial).toBe(1);
    expect(out.trailing_3_months.trial_partners[0].company_name).toBe("Blount Capital");
    expect(out.trailing_3_months.deals_created_with_partner).toBe(1);
    expect(out.prior_3_months).toMatchObject({ partners_in_trial: 0, partners_in_engaged: 0, deals_created_with_partner: 0 });
  });
});
