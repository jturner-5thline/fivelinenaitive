import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";
import { OPEN_TASK_FILTER } from "../channelPartners";

export default defineTool({
  name: "list_tasks",
  title: "List tasks",
  description:
    "List tasks the signed-in user can see, optionally filtered by deal, CRM company, channel partner, status, or assignee (assigned_to user id). channel_partner_id returns tasks linked to that partner or to its company (the same set that drives the partner's Next check-in). open_only hides completed and archived tasks. Returns full row records.",
  inputSchema: {
    deal_id: z.string().uuid().optional(),
    crm_company_id: z.string().uuid().optional(),
    channel_partner_id: z.string().uuid().optional(),
    status: z.enum(["not_started", "pending", "in_progress", "completed", "complete"]).optional(),
    open_only: z.boolean().optional().describe("Only tasks that are not completed or archived."),
    assigned_to: z.string().uuid().optional().describe("User id the task is assigned to."),
    query: z.string().trim().max(200).optional(),
    limit: z.number().int().min(1).max(200).default(50),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ deal_id, crm_company_id, channel_partner_id, status, open_only, assigned_to, query, limit }, ctx) => {
    const authErr = requireAuth(ctx);
    if (authErr) return authErr;
    const sb = supabaseForUser(ctx);
    let q = sb
      .from("tasks")
      .select(
        "id, title, description, status, priority, due_date, completed_at, assigned_to, assigned_by, task_type, deal_id, contact_id, crm_company_id, channel_partner_id, company_id, created_at",
      )
      .order("due_date", { ascending: true, nullsFirst: false })
      .limit(limit);
    if (channel_partner_id) {
      const { data: partner, error } = await sb.from("channel_partners").select("id, crm_company_id").eq("id", channel_partner_id).maybeSingle();
      if (error) return errorResult(error.message);
      if (!partner) return errorResult("Channel partner not found (or not visible to you).");
      q = q.or(`channel_partner_id.eq.${partner.id},crm_company_id.eq.${partner.crm_company_id}`);
    }
    if (deal_id) q = q.eq("deal_id", deal_id);
    if (crm_company_id) q = q.eq("crm_company_id", crm_company_id);
    if (status) q = q.eq("status", status);
    if (open_only) q = q.not("status", "in", OPEN_TASK_FILTER).is("completed_at", null).is("archived_at", null);
    if (assigned_to) q = q.eq("assigned_to", assigned_to);
    if (query) q = q.ilike("title", `%${query}%`);
    const { data, error } = await q;
    if (error) return errorResult(error.message);
    const rows = data ?? [];
    return textResult(rows, { count: rows.length, tasks: rows });
  },
});
