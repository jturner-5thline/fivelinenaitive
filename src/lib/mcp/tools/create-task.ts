import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";
import { callerCompanyId } from "../channelPartners";
import { sendCreatedTaskToAsana } from "../asanaTaskSync";

const uuid = z.string().uuid();

export default defineTool({
  name: "create_task",
  title: "Create task",
  description:
    "Create a task in the caller's workspace, optionally tied to a deal, contact, CRM company or channel partner. assigned_by is always the signed-in user; assigned_to defaults to the signed-in user. A task linked to a channel partner (or its company) with a due_date drives that partner's Next check-in. Sends the same in-app/email assignment notifications as the app and, when the workspace has Asana connected with new-task sync on, also creates the task in Asana exactly as the app does (pass send_to_asana: false to skip). Returns the created row plus `asana` ({ status: synced | skipped | failed, asana_task_gid, detail }); a failed Asana send never undoes the saved task.",
  inputSchema: {
    title: z.string().trim().min(1).max(500),
    description: z.string().max(10000).optional(),
    due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}/, "Use an ISO date (YYYY-MM-DD).").nullable().optional().describe("ISO date."),
    priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
    assigned_to: uuid.optional().describe("Workspace user id to assign the task to (list_workspace_users). Default: the signed-in user."),
    deal_id: uuid.optional(),
    contact_id: uuid.optional(),
    crm_company_id: uuid.optional().describe("CRM company (crm_companies.id) the task is about."),
    company_id: uuid.optional().describe("Alias for crm_company_id: a CRM company id. Your own workspace id is also accepted and adds no company link."),
    channel_partner_id: uuid.optional().describe("Channel partner the task belongs to (list_channel_partners); also links the partner's company."),
    send_to_asana: z.boolean().optional().describe("Default true: also create the task in Asana when the workspace syncs new tasks there. false keeps it in naitive only."),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  handler: async (input, ctx) => {
    const authErr = requireAuth(ctx);
    if (authErr) return authErr;
    const userId = ctx.getUserId();
    if (!userId) return errorResult("Not authenticated");
    const sb = supabaseForUser(ctx);
    try {
      const workspaceId = await callerCompanyId(sb, userId);
      // company_id historically meant the workspace; callers pass a CRM company there, so accept both.
      const aliasCrm = input.company_id && input.company_id !== workspaceId ? input.company_id : undefined;
      if (input.crm_company_id && aliasCrm && aliasCrm !== input.crm_company_id) return errorResult("company_id and crm_company_id name different companies; pass one.");
      let crmCompanyId = input.crm_company_id ?? aliasCrm;

      if (input.channel_partner_id) {
        const { data: partner, error } = await sb.from("channel_partners").select("id, company_id, crm_company_id").eq("id", input.channel_partner_id).maybeSingle();
        if (error) return errorResult(error.message);
        if (!partner || partner.company_id !== workspaceId) return errorResult("Channel partner not found in your workspace.");
        if (crmCompanyId && crmCompanyId !== partner.crm_company_id) return errorResult("The company given is not this channel partner's company.");
        crmCompanyId = partner.crm_company_id as string;
      }
      if (crmCompanyId) {
        const { data: co, error } = await sb.from("crm_companies").select("id").eq("id", crmCompanyId).eq("org_company_id", workspaceId).maybeSingle();
        if (error) return errorResult(error.message);
        if (!co) return errorResult("Company not found in your workspace (company_id / crm_company_id must be a CRM company id from search_companies).");
      }
      if (input.contact_id) {
        const { data: c, error } = await sb.from("contacts").select("id").eq("id", input.contact_id).eq("org_company_id", workspaceId).maybeSingle();
        if (error) return errorResult(error.message);
        if (!c) return errorResult("Contact not found in your workspace.");
      }
      if (input.deal_id) {
        const { data: d, error } = await sb.from("deals").select("id").eq("id", input.deal_id).maybeSingle();
        if (error) return errorResult(error.message);
        if (!d) return errorResult("Deal not found or not visible to you.");
      }
      const assignedTo = input.assigned_to ?? userId;
      if (assignedTo !== userId) {
        const { data: m, error } = await sb.from("company_members").select("user_id").eq("company_id", workspaceId).eq("user_id", assignedTo).limit(1).maybeSingle();
        if (error) return errorResult(error.message);
        if (!m) return errorResult("assigned_to is not a member of your workspace (see list_workspace_users).");
      }

      const row: Record<string, unknown> = {
        title: input.title, status: "not_started",
        created_by: userId, assigned_by: userId, assigned_to: assignedTo, company_id: workspaceId,
      };
      for (const k of ["description", "due_date", "priority", "deal_id", "contact_id", "channel_partner_id"] as const) {
        if (input[k] !== undefined) row[k] = input[k];
      }
      if (crmCompanyId) row.crm_company_id = crmCompanyId;
      const { data, error } = await sb.from("tasks").insert(row).select().maybeSingle();
      if (error) return errorResult(error.message);
      if (!data) return errorResult("The task was not saved.");
      const asana = input.send_to_asana === false
        ? { status: "skipped" as const, asana_task_gid: null, detail: "send_to_asana was false." }
        : await sendCreatedTaskToAsana(sb, { id: data.id, title: data.title, description: data.description, due_date: data.due_date, assigned_to: data.assigned_to, company_id: workspaceId }, userId);
      const saved = asana.asana_task_gid ? { ...data, asana_task_gid: asana.asana_task_gid, asana_sync_status: "synced" } : data;
      return textResult({ ...saved, asana }, { task_id: data.id });
    } catch (e) {
      return errorResult(e instanceof Error ? e.message : String(e));
    }
  },
});
