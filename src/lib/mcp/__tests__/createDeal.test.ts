import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@lovable.dev/mcp-js", () => ({ defineTool: (tool: unknown) => tool }));
vi.mock("../supabase", () => ({
  supabaseForUser: vi.fn(), requireAuth: vi.fn(() => null),
  errorResult: (message: string) => ({ isError: true, message }),
  textResult: (data: unknown) => ({ data }),
  withStageLabels: vi.fn(async (_sb: unknown, rows: unknown[]) => rows),
}));
vi.mock("../dealCreate", async (orig) => {
  const actual = await orig<typeof import("../dealCreate")>();
  return { ...actual, runPostCreateEffects: vi.fn(async () => [{ effect: "workflows (new_deal)", status: "ok" }]) };
});
import tool from "../tools/create-deal";
import { requireAuth, supabaseForUser } from "../supabase";
import { resolvePipeline, resolveStage, runPostCreateEffects } from "../dealCreate";
import { dealOptionList, validateDealOption } from "../dealFieldOptions";
import { closestMatches } from "../fieldOptions";

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const COMPANY = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const ACTIVE = "11111111-1111-4111-8111-111111111111";
const DEV = "22222222-2222-4222-8222-222222222222";
const DISTRESSED = "33333333-3333-4333-8333-333333333333";
const pipelines = [
  { id: ACTIVE, name: "Active Deals", is_default: true, position: 0, stages: [{ id: "nda-sent", label: "NDA / Needs List Sent" }, { id: "final-credit-items", label: "Final Credit Items" }] },
  { id: DEV, name: "In Development", is_default: false, position: 1, stages: [{ id: "closed-won", label: "Indication of Interest" }] },
  { id: DISTRESSED, name: "Distressed Debt", is_default: false, position: 2, stages: [{ id: "intake", label: "Intake" }] },
];
const contacts = [{ id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", first_name: "Ann", last_name: "Lee", full_name: null, email: "ann@client.com" }];
let tables: Record<string, unknown[]>;
const rpc = vi.fn();

function builder(rows: unknown[]) {
  let filtered = rows;
  const b: Record<string, unknown> = {};
  const self = () => b;
  b.select = self; b.order = self; b.limit = self; b.in = self;
  b.eq = (col: string, v: unknown) => { filtered = filtered.filter((r) => !(col in (r as object)) || (r as Record<string, unknown>)[col] === v); return b; };
  b.ilike = (col: string, v: string) => { filtered = filtered.filter((r) => String((r as Record<string, unknown>)[col] ?? "").toLowerCase() === v.toLowerCase()); return b; };
  b.maybeSingle = async () => ({ data: filtered[0] ?? null, error: null });
  b.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: filtered, error: null }).then(res);
  return b;
}
const ctx = { getUserId: () => USER } as Parameters<typeof tool.handler>[1];
const invoke = (input: Record<string, unknown>) => tool.handler(input as Parameters<typeof tool.handler>[0], ctx);
const parse = (r: unknown) => JSON.parse((r as { content: Array<{ text: string }> }).content[0].text);

beforeEach(() => {
  vi.clearAllMocks();
  tables = {
    company_members: [{ company_id: COMPANY, user_id: USER }],
    company_settings: [{ company_id: COMPANY, deal_types: null, deal_sourced_via_options: null, deal_info_layout: null, industry_options: null, default_deal_stage_id: "final-credit-items" }],
    deal_pipelines: pipelines.map((p) => ({ ...p, company_id: COMPANY })),
    default_milestones: [{ id: "m1", title: "Kick-off", days_from_creation: 7, timing_type: "from_creation", position: 0, company_id: COMPANY }],
    contacts: contacts.map((c) => ({ ...c, org_company_id: COMPANY })),
    profiles: [], master_lenders: [], deals: [],
  };
  vi.mocked(supabaseForUser).mockReturnValue({ rpc, from: (t: string) => builder(tables[t] ?? []) } as unknown as ReturnType<typeof supabaseForUser>);
  rpc.mockImplementation(async (_fn: string, args: Record<string, unknown>) => ({ data: { created: !args.p_dry_run, dry_run: args.p_dry_run, deal: { id: "new-deal", ...(args.p_row as object) } }, error: null }));
});

describe("create_deal pipeline and stage defaults", () => {
  it("defaults to the default pipeline and the workspace default stage", () => {
    const { pipeline } = resolvePipeline(pipelines, undefined);
    expect(pipeline?.id).toBe(ACTIVE);
    expect(resolveStage(pipeline!, undefined, "final-credit-items").stage?.id).toBe("final-credit-items");
  });
  it("falls back to the first stage when the default stage is not in the pipeline", () => {
    expect(resolveStage(pipelines[1], undefined, "final-credit-items").stage?.id).toBe("closed-won");
  });
  it("resolves overloaded labels only within the chosen pipeline", () => {
    expect(resolveStage(pipelines[1], "Indication of Interest", null).stage?.id).toBe("closed-won");
    const miss = resolveStage(pipelines[0], "Indication of Interest", null);
    expect(miss.error?.field).toBe("stage");
  });
  it("rejects a pipeline outside the workspace", () => {
    expect(resolvePipeline(pipelines, "99999999-9999-4999-8999-999999999999").error?.field).toBe("pipeline_id");
  });
});

describe("create_deal option validation", () => {
  it("accepts deal type labels case-insensitively and stores ids", () => {
    const list = dealOptionList("deal_type", null);
    const label = list.labels![list.values[0]];
    expect(validateDealOption("deal_type", [label.toUpperCase()], list, false, closestMatches).value).toEqual([list.values[0]]);
  });
  it("rejects unknown values with closest-match suggestions", () => {
    const res = validateDealOption("exclusivity", "exclusiv", dealOptionList("exclusivity", null), false, closestMatches);
    expect(res.error?.invalid).toEqual(["exclusiv"]);
    expect(res.error?.suggestions.exclusiv.length).toBeGreaterThan(0);
  });
  it("allow_new_options only bypasses workspace-configurable lists", () => {
    expect(validateDealOption("sourced_via", "Podcast", dealOptionList("sourced_via", null), true, closestMatches).value).toBe("Podcast");
    expect(validateDealOption("exclusivity", "sometimes", dealOptionList("exclusivity", null), true, closestMatches).error).toBeDefined();
  });
});

describe("create_deal tool", () => {
  it("requires auth before reading or writing", async () => {
    vi.mocked(requireAuth).mockReturnValueOnce({ isError: true, message: "Not authenticated" } as never);
    expect(await invoke({ company: "Acme" })).toEqual({ isError: true, message: "Not authenticated" });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("dry-runs by default and never runs post-create effects", async () => {
    const res = (await invoke({ company: "Acme", value: 1000 })) as { data: Record<string, unknown> };
    expect(rpc).toHaveBeenCalledWith("mcp_create_deal", expect.objectContaining({ p_dry_run: true }));
    expect(res.data.dry_run).toBe(true);
    expect(runPostCreateEffects).not.toHaveBeenCalled();
  });
  it("never sends caller-controlled user_id or company_id, and fills defaults like the form", async () => {
    await invoke({ company: "Acme", value: 1000, deal_type: [dealOptionList("deal_type", null).values[0]], client_contacts: [{ email: "ANN@client.com" }], notes: "Kickoff call" });
    const args = rpc.mock.calls[0][1];
    expect(args.p_row).not.toHaveProperty("user_id");
    expect(args.p_row).not.toHaveProperty("company_id");
    expect(args.p_row).toMatchObject({ pipeline_id: ACTIVE, stage: "final-credit-items", deal_class: "standard", contact: "Ann Lee", contact_info: "ann@client.com" });
    expect(typeof args.p_row.deal_type).toBe("string");
    expect(args.p_contacts).toEqual([{ contact_id: contacts[0].id }]);
    expect(args.p_milestones).toHaveLength(1);
  });
  it("returns field errors without writing for an unknown contact or stage", async () => {
    const res = await invoke({ company: "Acme", stage: "Nope", client_contacts: [{ email: "x@y.com" }] });
    const body = parse(res);
    expect(body.error).toBe("validation_failed");
    expect(body.field_errors.map((e: { field: string }) => e.field)).toEqual(expect.arrayContaining(["stage", "client_contacts[0]"]));
    expect(rpc).not.toHaveBeenCalled();
  });
  it("requires deal_class distressed in the Distressed Debt pipeline and only there", async () => {
    await invoke({ company: "Acme", pipeline_id: DISTRESSED });
    expect(rpc.mock.calls[0][1].p_row.deal_class).toBe("distressed");
    const bad = parse(await invoke({ company: "Acme", pipeline_id: ACTIVE, deal_class: "distressed" }));
    expect(bad.field_errors[0].field).toBe("deal_class");
  });
  it("gives Distressed Debt deals no default milestones and no Deal Type warning; other pipelines keep both", async () => {
    const dd = (await invoke({ company: "Acme", pipeline_id: DISTRESSED, dd_sale_type: "Note Sale", dd_ebitda: -250000 }) as { data: { warnings: string[] } }).data;
    expect(rpc.mock.calls[0][1].p_milestones).toEqual([]);
    expect(rpc.mock.calls[0][1].p_row).toMatchObject({ dd_sale_types: ["Note Sale"], dd_ebitda: -250000 });
    expect(rpc.mock.calls[0][1].p_row).not.toHaveProperty("dd_sale_type");
    expect(JSON.stringify(dd.warnings)).not.toContain("No deal_type");
    const std = (await invoke({ company: "Acme", pipeline_id: ACTIVE }) as { data: { warnings: string[] } }).data;
    const creates = rpc.mock.calls.filter((c) => c[0] === "mcp_create_deal");
    expect(creates[1][1].p_milestones).toHaveLength(1);
    expect(JSON.stringify(std.warnings)).toContain("No deal_type");
  });
  it("ignores deal_type for the Distressed Debt checklists", async () => {
    await invoke({ company: "Acme", pipeline_id: DISTRESSED, deal_type: ["abl"], dry_run: false, allow_new_options: true });
    expect(vi.mocked(runPostCreateEffects).mock.calls[0][4]).toEqual([]);
  });
  it("surfaces duplicates as an error and does not create", async () => {
    rpc.mockResolvedValueOnce({ data: { created: false, error: "duplicate_deal", duplicates: [{ id: "d1", company: "Acme" }] }, error: null });
    const res = await invoke({ company: "Acme", dry_run: false });
    expect((res as { isError?: boolean }).isError).toBe(true);
    expect(parse(res).duplicates[0].id).toBe("d1");
    expect(runPostCreateEffects).not.toHaveBeenCalled();
  });
  it("does not rerun side effects on an idempotent replay", async () => {
    rpc.mockResolvedValueOnce({ data: { created: false, idempotent_replay: true, deal: { id: "d1" }, deal_id: "d1" }, error: null });
    await invoke({ company: "Acme", dry_run: false, idempotency_key: "k1" });
    expect(runPostCreateEffects).not.toHaveBeenCalled();
  });
  it("runs post-create effects only for a real create", async () => {
    const res = (await invoke({ company: "Acme", value: 5, dry_run: false, idempotency_key: "k2" })) as { data: Record<string, unknown> };
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_dry_run: false, p_idempotency_key: "k2" });
    expect(runPostCreateEffects).toHaveBeenCalledTimes(1);
    expect(res.data.post_create_effects).toBeDefined();
  });

  it("previews the client company step: reuses a matching company, otherwise plans to create one", async () => {
    rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => fn === "crm_find_existing_company"
      ? { data: { id: "co-1", name: "Acme", domain: "acme.com", matched_on: "domain" }, error: null }
      : { data: { created: false, dry_run: true, deal: { id: "new-deal", ...(args.p_row as object) } }, error: null });
    const reuse = (await invoke({ company: "Acme Inc", pipeline_id: ACTIVE, company_url: "https://acme.com" }) as { data: { client_company_planned: Record<string, unknown> } }).data;
    expect(reuse.client_company_planned).toMatchObject({ action: "link_existing", reused_existing: true, crm_company_id: "co-1" });
    expect(rpc.mock.calls.some((c) => c[0] === "crm_auto_link_deal_company")).toBe(false);
    rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => fn === "crm_find_existing_company"
      ? { data: null, error: null }
      : { data: { created: false, dry_run: true, deal: { id: "new-deal", ...(args.p_row as object) } }, error: null });
    const create = (await invoke({ company: "Brand New", pipeline_id: ACTIVE }) as { data: { client_company_planned: Record<string, unknown> } }).data;
    expect(create.client_company_planned).toMatchObject({ action: "create_and_link", reused_existing: false });
  });
  it("links the matching client company after a real create when crm_company_id was not passed", async () => {
    rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
      if (fn === "crm_find_existing_company") return { data: { id: "co-1", name: "Acme", domain: null, matched_on: "name" }, error: null };
      if (fn === "crm_auto_link_deal_company") return { data: { linked: true, crm_company_id: "co-1" }, error: null };
      return { data: { created: true, dry_run: false, deal: { id: "new-deal", ...(args.p_row as object) } }, error: null };
    });
    tables.crm_companies = [{ id: "co-1", name: "Acme" }];
    const res = (await invoke({ company: "Acme", pipeline_id: ACTIVE, dry_run: false }) as { data: { client_company: Record<string, unknown> } }).data;
    expect(res.client_company).toMatchObject({ status: "linked", crm_company_id: "co-1", reused_existing: true });
    expect(rpc).toHaveBeenCalledWith("crm_auto_link_deal_company", expect.objectContaining({ p_deal_id: "new-deal", p_crm_company_id: "co-1" }));
  });
});


describe("create_deal referring company", () => {
  const id = "55555555-5555-4555-8555-555555555555";
  it("accepts a workspace company and passes it to the audited create", async () => {
    tables.crm_companies = [{ id, org_company_id: COMPANY }];
    await invoke({ company: "Acme", referred_by_crm_company_id: id });
    expect(rpc).toHaveBeenCalledWith("mcp_create_deal", expect.objectContaining({ p_row: expect.objectContaining({ referred_by_crm_company_id: id }) }));
  });
  it("rejects a company in another workspace without writing", async () => {
    tables.crm_companies = [{ id, org_company_id: USER }];
    const body = parse(await invoke({ company: "Acme", referred_by_crm_company_id: id }));
    expect(body.field_errors).toEqual(expect.arrayContaining([expect.objectContaining({ field: "referred_by_crm_company_id" })]));
    expect(rpc).not.toHaveBeenCalled();
  });
  it("accepts null and leaves automatic defaults to the transactional create", async () => {
    expect(tool.inputSchema.referred_by_crm_company_id.safeParse(null).success).toBe(true);
    await invoke({ company: "Acme", referred_by_crm_company_id: null });
    expect(rpc).toHaveBeenCalledWith("mcp_create_deal", expect.objectContaining({ p_row: expect.objectContaining({ referred_by_crm_company_id: null }) }));
  });
});
