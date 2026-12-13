import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult, withStageLabels } from "../supabase";
import { PARTNER_SELECT, hydratePartners, loadPartnerRelated, type PartnerRow } from "../channelPartners";

export default defineTool({
  name: "get_channel_partner",
  title: "Get channel partner",
  description: "Read one Channel Partner by partner id or CRM company id: stage, owner, current status note plus full status-note history, stage/activity history, last_contact_at (latest company note, contact activity, email, meeting or linked recording), next_activity_at (Next check-in = earliest due date among open tasks linked to the partner or its company), contacts (every contact whose company is the partner's company) with is_primary and receives_partner_newsletter, contact_count and missing_primary_contact (true when no contact is marked primary, including a partner with one unmarked contact or none; fix with set_channel_partner_contact), open tasks, and deals linked by channel_partner_id with stage and amount.",
  inputSchema: { partner_id: z.string().uuid().optional(), crm_company_id: z.string().uuid().optional() },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ partner_id, crm_company_id }, ctx) => {
    const denied = requireAuth(ctx);
    if (denied) return denied;
    if (!partner_id && !crm_company_id) return errorResult("Provide partner_id or crm_company_id.");
    const sb = supabaseForUser(ctx);
    try {
      let q = sb.from("channel_partners").select(PARTNER_SELECT).limit(1);
      q = partner_id ? q.eq("id", partner_id) : q.eq("crm_company_id", crm_company_id as string);
      const { data, error } = await q.maybeSingle();
      if (error) return errorResult(error.message);
      if (!data) return errorResult("Channel partner not found (or not visible to you).");
      const row = data as unknown as PartnerRow;
      const [[partner], related] = await Promise.all([hydratePartners(sb, [row], true), loadPartnerRelated(sb, row)]);
      const deals = await withStageLabels(sb, related.deals);
      return textResult({ partner: { ...partner, contacts: related.contacts, contact_count: related.contact_count, missing_primary_contact: related.missing_primary_contact, open_tasks: related.open_tasks, deals } }, { partner_id: partner.id });
    } catch (e) {
      return errorResult(e instanceof Error ? e.message : String(e));
    }
  },
});
