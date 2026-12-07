import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";

export default defineTool({
  name: "set_channel_partner_contact",
  title: "Set channel partner contact flags",
  description:
    "Set a channel partner contact's primary flag and/or partner-newsletter flag. The contact must be one of the linked company's contacts (see get_channel_partner). Marking a contact primary clears the previous primary in the same step; a partner has at most one primary. receives_partner_newsletter defaults to true for every contact until it is switched off. Omitted flags are left unchanged.",
  inputSchema: {
    partner_id: z.string().uuid(),
    contact_id: z.string().uuid(),
    is_primary: z.boolean().optional(),
    receives_partner_newsletter: z.boolean().optional().describe("Whether the contact gets the bi-weekly partner newsletter."),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  handler: async ({ partner_id, contact_id, is_primary, receives_partner_newsletter }, ctx) => {
    const denied = requireAuth(ctx);
    if (denied) return denied;
    if (is_primary === undefined && receives_partner_newsletter === undefined) return errorResult("Provide is_primary and/or receives_partner_newsletter.");
    const sb = supabaseForUser(ctx);
    const { data, error } = await sb.rpc("set_channel_partner_contact", {
      p_partner_id: partner_id, p_contact_id: contact_id,
      p_is_primary: is_primary ?? null, p_receives_newsletter: receives_partner_newsletter ?? null,
    });
    if (error) {
      if (/row-level security/i.test(error.message)) return errorResult("That contact is not one of this channel partner's company contacts in your workspace.");
      return errorResult(error.message);
    }
    return textResult({ contact: data }, { partner_id, contact_id });
  },
});
