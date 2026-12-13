import { describe, expect, it, vi } from "vitest";
import { ensureDealCompany, findOrCreateCompany, isChannelPartnerMissing, isMissingPrimaryContact, normalizeCompanyDomain, parseAdditionalDomains } from "./companyReuse";

type Call = { table?: string; op: string; args?: unknown };

function fakeClient(opts: { existing?: Record<string, unknown> | null; linkResult?: Record<string, unknown> }) {
  const calls: Call[] = [];
  const sb = {
    rpc: vi.fn(async (fn: string, args: unknown) => {
      calls.push({ op: `rpc:${fn}`, args });
      if (fn === "crm_find_existing_company") return { data: opts.existing ?? null, error: null };
      if (fn === "crm_auto_link_deal_company") return { data: opts.linkResult ?? { linked: true }, error: null };
      return { data: null, error: null };
    }),
    from: (table: string) => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => { calls.push({ table, op: "select" }); return { data: opts.existing, error: null }; } }) }),
      insert: (row: unknown) => ({ select: () => ({ single: async () => { calls.push({ table, op: "insert", args: row }); return { data: { id: "new-1", ...(row as object) }, error: null }; } }) }),
    }),
  };
  return { sb: sb as never, calls };
}

describe("company domains", () => {
  it("reduces a website or email to its domain", () => {
    expect(normalizeCompanyDomain("https://www.KadenwoodGroup.com/about?x=1")).toBe("kadenwoodgroup.com");
    expect(normalizeCompanyDomain("ruben@kadenwoodcapital.com")).toBe("kadenwoodcapital.com");
  });
  it("treats free-mail and non-domains as no domain", () => {
    expect(normalizeCompanyDomain("someone@gmail.com")).toBeNull();
    expect(normalizeCompanyDomain("Kadenwood")).toBeNull();
    expect(normalizeCompanyDomain("")).toBeNull();
  });
  it("cleans a typed list of additional domains and leaves out the main domain", () => {
    expect(parseAdditionalDomains("kadenwoodcapital.com, https://www.kadenwoodgroup.com; KadenwoodCapital.com gmail.com", "kadenwoodgroup.com")).toEqual(["kadenwoodcapital.com"]);
    expect(parseAdditionalDomains(["a.com", "www.b.com"])).toEqual(["a.com", "b.com"]);
  });
});

describe("reusing companies", () => {
  it("returns the existing company and creates nothing when one matches", async () => {
    const { sb, calls } = fakeClient({ existing: { id: "c-1", name: "Kadenwood", domain: "kadenwoodgroup.com", matched_on: "domain" } });
    const res = await findOrCreateCompany(sb, { name: "Kadenwood Capital", domain: "kadenwoodcapital.com" }, { userId: "u-1", orgId: "org-1" });
    expect(res.reused_existing).toBe(true);
    expect(res.company.id).toBe("c-1");
    expect(res.matched_on).toBe("domain");
    expect(calls.some((c) => c.op === "insert")).toBe(false);
  });
  it("creates a company only when nothing matches", async () => {
    const { sb, calls } = fakeClient({ existing: null });
    const res = await findOrCreateCompany(sb, { name: "Brand New Co", domain: "brandnew.co" }, { userId: "u-1", orgId: "org-1" });
    expect(res.reused_existing).toBe(false);
    expect(calls.find((c) => c.op === "insert")?.args).toMatchObject({ name: "Brand New Co", domain: "brandnew.co", created_by: "u-1", org_company_id: "org-1" });
  });
});

describe("deal client company", () => {
  it("links the matching company to a deal that has none", async () => {
    const { sb, calls } = fakeClient({ existing: { id: "c-9", name: "ByRider", domain: null, matched_on: "name" } });
    const res = await ensureDealCompany(sb, { id: "d-1", name: "ByRider" }, { userId: "u-1", orgId: "org-1" });
    expect(res).toMatchObject({ status: "linked", crm_company_id: "c-9", reused_existing: true });
    expect(calls.find((c) => c.op === "rpc:crm_auto_link_deal_company")?.args).toMatchObject({ p_deal_id: "d-1", p_crm_company_id: "c-9" });
  });
  it("creates the company from the deal name when none exists", async () => {
    const { sb } = fakeClient({ existing: null });
    const res = await ensureDealCompany(sb, { id: "d-2", name: "New Client", website: "https://newclient.com" }, { userId: "u-1", orgId: "org-1" });
    expect(res).toMatchObject({ status: "linked", crm_company_id: "new-1", reused_existing: false });
  });
  it("does nothing for a deal without a name, and reports a deal that already has a company", async () => {
    expect((await ensureDealCompany(fakeClient({}).sb, { id: "d-3", name: " " }, { userId: "u-1" })).status).toBe("skipped");
    const { sb } = fakeClient({ existing: { id: "c-1", name: "X" }, linkResult: { linked: false, crm_company_id: "c-7" } });
    expect(await ensureDealCompany(sb, { id: "d-4", name: "X" }, { userId: "u-1" })).toEqual({ status: "already_linked", crm_company_id: "c-7" });
  });
});

describe("warnings", () => {
  it("flags a Channel Partner deal with no partner picked", () => {
    expect(isChannelPartnerMissing({ sourced_via: " channel partner ", channel_partner_id: null })).toBe(true);
    expect(isChannelPartnerMissing({ sourced_via: "Channel Partner", channel_partner_id: "p-1" })).toBe(false);
    expect(isChannelPartnerMissing({ sourced_via: "Referral", channel_partner_id: null })).toBe(false);
  });
  it("flags a partner with no primary contact, including one with a single unmarked contact or none", () => {
    expect(isMissingPrimaryContact([])).toBe(true);
    expect(isMissingPrimaryContact([{ is_primary: false }])).toBe(true);
    expect(isMissingPrimaryContact([{ is_primary: false }, { is_primary: true }])).toBe(false);
  });
});
