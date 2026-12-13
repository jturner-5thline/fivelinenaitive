/** Channel Partner (BD page) reads shared by the channel partner MCP tools. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { CHANNEL_PARTNER_STAGES } from "./fieldOptions";
import { isMissingPrimaryContact } from "../crm/companyReuse";

export const STAGE_LABELS: Record<string, string> = { prospect: "Prospect", nurturing: "Nurturing", trial: "Trial", engaged: "Engaged" };
export { CHANNEL_PARTNER_STAGES };

export async function callerCompanyId(sb: SupabaseClient, userId: string | null | undefined): Promise<string> {
  const { data, error } = await sb.from("company_members").select("company_id").eq("user_id", userId ?? "").limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data?.company_id) throw new Error("forbidden: the signed-in user is not a member of a workspace.");
  return data.company_id as string;
}

type PartnerRow = { id: string; company_id: string; crm_company_id: string; stage: string; owner_user_id: string | null; created_by: string | null; created_at: string; updated_at: string; crm_companies?: Record<string, unknown> | null };

export type PartnerSignal = { partner_id: string; next_check_in: string | null; open_task_count: number; last_contact_at: string | null; last_contact_source: string | null };

/** Next check-in (earliest open task due date) and last contact per partner, from the same database routine the pipeline screen uses. */
export async function loadPartnerSignals(sb: SupabaseClient, ids: string[]): Promise<Map<string, PartnerSignal>> {
  if (!ids.length) return new Map();
  const { data, error } = await sb.rpc("channel_partner_signals", { p_partner_ids: ids });
  if (error) throw new Error(error.message);
  return new Map(((data ?? []) as PartnerSignal[]).map((r) => [r.partner_id, r]));
}

const todayIso = () => new Date().toISOString().slice(0, 10);
export const OPEN_TASK_FILTER = "(complete,completed,done,cancelled,canceled)";

export async function hydratePartners(sb: SupabaseClient, rows: PartnerRow[], withHistory: boolean) {
  const ids = rows.map((r) => r.id);
  const ownerIds = [...new Set(rows.map((r) => r.owner_user_id).filter((v): v is string => !!v))];
  const [notesRes, ownersRes, histRes, signals] = await Promise.all([
    ids.length ? sb.from("channel_partner_status_notes").select("id, channel_partner_id, note, created_by, created_at").in("channel_partner_id", ids).order("created_at", { ascending: false }).limit(withHistory ? 500 : 2000) : Promise.resolve({ data: [], error: null }),
    ownerIds.length ? sb.from("profiles_public").select("user_id, display_name, first_name, last_name").in("user_id", ownerIds) : Promise.resolve({ data: [], error: null }),
    withHistory && ids.length ? sb.from("channel_partner_history").select("id, channel_partner_id, event_type, from_stage, to_stage, occurred_at, actor_user_id").in("channel_partner_id", ids).order("occurred_at", { ascending: false }).limit(500) : Promise.resolve({ data: [], error: null }),
    loadPartnerSignals(sb, ids),
  ]);
  for (const r of [notesRes, ownersRes, histRes]) if (r.error) throw new Error(r.error.message);
  const notes = (notesRes.data ?? []) as Array<Record<string, unknown>>;
  const owners = new Map(((ownersRes.data ?? []) as Array<Record<string, string | null>>).map((o) => [o.user_id, o.display_name || [o.first_name, o.last_name].filter(Boolean).join(" ") || null]));
  const today = todayIso();
  return rows.map((r) => {
    const mine = notes.filter((n) => n.channel_partner_id === r.id);
    const co = r.crm_companies ?? {};
    const sig = signals.get(r.id);
    const next = sig?.next_check_in ?? null;
    return {
      id: r.id, crm_company_id: r.crm_company_id, company_name: co.name ?? null, domain: co.domain ?? null,
      stage: r.stage, stage_label: STAGE_LABELS[r.stage] ?? r.stage, owner_user_id: r.owner_user_id, owner: r.owner_user_id ? owners.get(r.owner_user_id) ?? null : null,
      status_note: mine[0]?.note ?? null, status_note_updated_at: mine[0]?.created_at ?? null,
      last_contact_at: sig?.last_contact_at ?? null, last_contact_source: sig?.last_contact_source ?? null,
      next_activity_at: next, next_check_in_overdue: next ? next < today : false, open_task_count: sig?.open_task_count ?? 0,
      created_at: r.created_at, updated_at: r.updated_at,
      ...(withHistory ? { status_note_history: mine, stage_history: ((histRes.data ?? []) as Array<Record<string, unknown>>).filter((h) => h.channel_partner_id === r.id) } : {}),
    };
  });
}

/** Contacts (with primary / newsletter flags), open tasks and linked deals for one partner. */
export async function loadPartnerRelated(sb: SupabaseClient, partner: { id: string; company_id: string; crm_company_id: string }) {
  const [contactsRes, flagsRes, tasksRes, dealsRes] = await Promise.all([
    sb.from("contacts").select("id, full_name, first_name, last_name, email, job_title").eq("crm_company_id", partner.crm_company_id).eq("org_company_id", partner.company_id).order("full_name").limit(200),
    sb.from("channel_partner_contacts").select("contact_id, is_primary, receives_partner_newsletter").eq("channel_partner_id", partner.id),
    sb.from("tasks").select("id, title, status, priority, due_date, assigned_to, channel_partner_id, crm_company_id, deal_id")
      .or(`channel_partner_id.eq.${partner.id},crm_company_id.eq.${partner.crm_company_id}`)
      .not("status", "in", OPEN_TASK_FILTER).is("completed_at", null).is("archived_at", null)
      .order("due_date", { ascending: true, nullsFirst: false }).limit(200),
    sb.from("deals").select("id, company, stage, pipeline_id, value, status, sourced_via, created_at").eq("channel_partner_id", partner.id).order("created_at", { ascending: false }).limit(200),
  ]);
  for (const r of [contactsRes, flagsRes, tasksRes, dealsRes]) if (r.error) throw new Error(r.error.message);
  const flags = new Map(((flagsRes.data ?? []) as Array<{ contact_id: string; is_primary: boolean; receives_partner_newsletter: boolean }>).map((f) => [f.contact_id, f]));
  const contacts = ((contactsRes.data ?? []) as Array<{ id: string; full_name: string | null; first_name: string | null; last_name: string | null; email: string | null; job_title: string | null }>).map((c) => ({
    contact_id: c.id,
    name: c.full_name || [c.first_name, c.last_name].filter(Boolean).join(" ") || c.email || null,
    email: c.email, job_title: c.job_title,
    is_primary: flags.get(c.id)?.is_primary ?? false,
    // Newsletter is on unless it was switched off for this contact.
    receives_partner_newsletter: flags.get(c.id)?.receives_partner_newsletter ?? true,
  }));
  const today = todayIso();
  const open_tasks = ((tasksRes.data ?? []) as Array<Record<string, unknown> & { due_date: string | null }>).map((t) => ({ ...t, overdue: !!t.due_date && t.due_date < today }));
  return { contacts, contact_count: contacts.length, missing_primary_contact: isMissingPrimaryContact(contacts), open_tasks, deals: (dealsRes.data ?? []) as Array<{ id: string; company: string | null; stage: string | null; pipeline_id: string | null; value: number | null; status: string | null; sourced_via: string | null; created_at: string }> };
}

export const PARTNER_SELECT = "id, company_id, crm_company_id, stage, owner_user_id, created_by, created_at, updated_at, crm_companies(name, domain)";
export type { PartnerRow };
