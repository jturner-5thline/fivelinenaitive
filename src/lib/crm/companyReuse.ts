/**
 * Reuse an existing CRM company instead of creating a duplicate.
 * Shared by the Companies screens, the Create Deal form, Add channel partner and the MCP tools.
 * The lookup itself (domain first, then normalized name, caller's workspace only) lives in the
 * `crm_find_existing_company` database routine so every path applies one rule.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export type ExistingCompany = {
  id: string;
  name: string;
  domain: string | null;
  website_url?: string | null;
  additional_domains?: string[] | null;
  matched_on?: "domain" | "name";
};

export type CompanyInput = { name: string; domain?: string | null; website_url?: string | null } & Record<string, unknown>;

const FREE_MAIL = new Set(["gmail.com", "googlemail.com", "yahoo.com", "outlook.com", "hotmail.com", "aol.com", "icloud.com", "me.com", "live.com", "msn.com", "protonmail.com", "proton.me"]);

/** "https://www.Acme.com/about" -> "acme.com"; null when it is not a usable company domain. */
export function normalizeCompanyDomain(value: string | null | undefined): string | null {
  let d = (value ?? "").trim().toLowerCase();
  if (!d) return null;
  d = d.replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split("/")[0].split("?")[0].split("#")[0];
  d = d.replace(/^.*@/, "").split(":")[0].replace(/\.+$/, "");
  if (!d.includes(".") || /\s/.test(d) || FREE_MAIL.has(d)) return null;
  return d;
}

/** Turns typed text ("a.com, https://www.b.com") or a list into clean, unique domains, leaving out the main domain. */
export function parseAdditionalDomains(value: string | string[] | null | undefined, primaryDomain?: string | null): string[] {
  const parts = Array.isArray(value) ? value : (value ?? "").split(/[\s,;]+/);
  const primary = normalizeCompanyDomain(primaryDomain);
  const out: string[] = [];
  for (const p of parts) {
    const d = normalizeCompanyDomain(p);
    if (d && d !== primary && !out.includes(d)) out.push(d);
  }
  return out;
}

export async function findExistingCompany(
  sb: SupabaseClient,
  input: { name: string; domain?: string | null; website_url?: string | null; orgId?: string | null },
): Promise<ExistingCompany | null> {
  const { data, error } = await (sb as SupabaseClient).rpc("crm_find_existing_company", {
    p_name: input.name,
    p_domain: input.domain ?? null,
    p_website: input.website_url ?? null,
    p_org: input.orgId ?? null,
  });
  if (error) throw new Error(error.message);
  return (data as ExistingCompany | null) ?? null;
}

/** Returns the existing company when one matches by domain or name; creates a new one only when nothing matches. */
export async function findOrCreateCompany(
  sb: SupabaseClient,
  input: CompanyInput,
  opts: { userId: string | null | undefined; orgId?: string | null; select?: string },
): Promise<{ company: Record<string, unknown> & { id: string; name: string }; reused_existing: boolean; matched_on?: "domain" | "name" }> {
  const existing = await findExistingCompany(sb, { name: input.name, domain: input.domain, website_url: input.website_url, orgId: opts.orgId });
  const select = opts.select ?? "*";
  if (existing) {
    const { data, error } = await sb.from("crm_companies").select(select).eq("id", existing.id).maybeSingle();
    if (error) throw new Error(error.message);
    return { company: ((data as unknown) ?? existing) as Record<string, unknown> & { id: string; name: string }, reused_existing: true, matched_on: existing.matched_on };
  }
  const row: Record<string, unknown> = { created_by: opts.userId ?? null };
  if (opts.orgId) row.org_company_id = opts.orgId;
  for (const [k, v] of Object.entries(input)) if (v !== undefined) row[k] = v;
  const { data, error } = await sb.from("crm_companies").insert(row as never).select(select).single();
  if (error) throw new Error(error.message);
  return { company: data as unknown as Record<string, unknown> & { id: string; name: string }, reused_existing: false };
}

export type DealCompanyLink =
  | { status: "linked"; crm_company_id: string; company_name: string; reused_existing: boolean; matched_on?: "domain" | "name" }
  | { status: "already_linked"; crm_company_id: string }
  | { status: "skipped"; reason: string };

/**
 * Gives a deal without a client company one: the existing company that matches the deal's
 * name / website, else a new company. The link is written to the deal audit log as automatic.
 */
export async function ensureDealCompany(
  sb: SupabaseClient,
  deal: { id: string; name: string | null | undefined; website?: string | null },
  opts: { userId: string | null | undefined; orgId?: string | null },
): Promise<DealCompanyLink> {
  const name = (deal.name ?? "").trim();
  if (!name) return { status: "skipped", reason: "The deal has no name to match a company on." };
  const website = normalizeCompanyDomain(deal.website);
  const { company, reused_existing, matched_on } = await findOrCreateCompany(
    sb,
    { name, ...(website ? { domain: website } : {}) },
    { ...opts, select: "id, name" },
  );
  const reason = reused_existing ? `matched an existing company by ${matched_on ?? "name"}` : "created a new company from the deal name";
  const { data, error } = await sb.rpc("crm_auto_link_deal_company", { p_deal_id: deal.id, p_crm_company_id: company.id, p_reason: reason });
  if (error) throw new Error(error.message);
  const res = (data ?? {}) as { linked?: boolean; crm_company_id?: string };
  if (!res.linked) return { status: "already_linked", crm_company_id: res.crm_company_id ?? company.id };
  return { status: "linked", crm_company_id: company.id, company_name: company.name, reused_existing, ...(matched_on ? { matched_on } : {}) };
}

/** A deal marked as sourced by a channel partner that does not say which partner. */
export const isChannelPartnerMissing = (deal: { sourced_via?: string | null; channel_partner_id?: string | null }) =>
  (deal.sourced_via ?? "").trim().toLowerCase() === "channel partner" && !deal.channel_partner_id;

/** A partner needs a primary contact when none of its contacts is marked primary. */
export const isMissingPrimaryContact = (contacts: Array<{ is_primary?: boolean | null }>) => !contacts.some((c) => c.is_primary === true);
