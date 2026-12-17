import { describe, expect, it, vi } from "vitest";
vi.mock("@lovable.dev/mcp-js", () => ({
  defineTool: (tool: unknown) => tool,
  defineMcp: (server: unknown) => server,
  auth: { oauth: { issuer: () => ({}) } },
  ToolError: class extends Error {},
}));
import server from "../index";

const catalog = server as unknown as { instructions: string; tools: Array<{ name: string; inputSchema: Record<string, unknown> }> };
const names = catalog.tools.map((t) => t.name);

describe("connector tool catalog", () => {
  it("registers every tool once", () => {
    expect(new Set(names).size).toBe(names.length);
  });
  it("registers the deal type tools and publishes their arguments", () => {
    expect(names).toContain("bulk_set_deal_types");
    const updateDeal = catalog.tools.find((t) => t.name === "update_deal");
    expect(Object.keys(updateDeal?.inputSchema ?? {})).toEqual(expect.arrayContaining(["deal_type", "deal_type_mode", "deal_type_updates", "dry_run", "response_mode"]));
  });
  it("registers the link health tool and the deal source / intro arguments", () => {
    expect(names).toContain("get_crm_link_health");
    const args = (name: string) => Object.keys(catalog.tools.find((t) => t.name === name)?.inputSchema ?? {});
    expect(args("update_deal")).toEqual(expect.arrayContaining(["sourced_via", "referred_by_contact_id", "referral_source_contact_id", "referred_by_crm_company_id", "channel_partner_id"]));
    expect(args("create_deal")).toEqual(expect.arrayContaining(["referred_by_contact_id", "referral_source_contact_id", "referred_by_crm_company_id", "channel_partner_id", "crm_company_id"]));
    expect(args("create_channel_partner")).toEqual(expect.arrayContaining(["crm_company_id", "company_name", "domain"]));
    expect(args("update_company")).toContain("additional_domains");
  });
  it("registers the read-only cash balance series", () => {
    const tool = (server as unknown as { tools: Array<{ name: string; annotations?: { readOnlyHint?: boolean } }> }).tools.find((t) => t.name === "get_cash_balance_by_entity");
    expect(tool?.annotations?.readOnlyHint).toBe(true);
    expect(catalog.instructions).toContain("get_cash_balance_by_entity");
  });
  it("registers the referral and invoice link tools", () => {
    const tool = (name: string) => (server as unknown as { tools: Array<{ name: string; inputSchema: Record<string, unknown>; annotations?: { readOnlyHint?: boolean } }> }).tools.find((t) => t.name === name);
    expect(tool("get_referral_partner_report")?.annotations?.readOnlyHint).toBe(true);
    expect(tool("list_invoice_deal_links")?.annotations?.readOnlyHint).toBe(true);
    expect(tool("suggest_invoice_deal_links")?.annotations?.readOnlyHint).toBe(false);
    expect(Object.keys(tool("set_invoice_deal_link")?.inputSchema ?? {})).toEqual(["realm_id", "qb_invoice_id", "action", "deal_id"]);
    expect(Object.keys(tool("get_referral_partner_report")?.inputSchema ?? {})).toEqual(expect.arrayContaining(["period_months", "type", "tier_or_stage"]));
    expect(Object.keys(tool("update_deal")?.inputSchema ?? {})).toEqual(expect.arrayContaining(["counted_as_referral", "channel_partner_id"]));
    expect(Object.keys(tool("list_deals")?.inputSchema ?? {})).toContain("counted_as_referral");
    // Names with "quickbooks" are blocked by the connector's read-only guard, so these routines must not carry it.
    for (const name of ["list_invoice_deal_links", "suggest_invoice_deal_links", "set_invoice_deal_link"]) expect(name).not.toMatch(/quickbooks|qbo/);
  });
  it("only names registered tools in the instructions", () => {
    const verbs = "get|list|add|create|update|delete|bulk|write|log|search|upsert|recalculate|manage|set|remove|link|unlink|complete|merge|query|refresh|reorder|describe";
    const mentioned = Array.from(new Set(catalog.instructions.match(new RegExp(`\\b(?:${verbs})_[a-z_]+\\b`, "g")) ?? []));
    expect(mentioned).toContain("bulk_set_deal_types");
    expect(mentioned.filter((name) => !names.includes(name))).toEqual([]);
  });
});
