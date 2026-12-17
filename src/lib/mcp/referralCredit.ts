/**
 * Referral credit for deals, read from the shared `referral_credited_deals`
 * database view (counted_as_referral, falling back to Sourced Via) so the
 * connector never re-implements the rule.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export type ReferralCredit = "referral" | "channel_partner" | null;

/** deal id -> credit type; deals absent from the view are not referral-credited (null). */
export async function loadReferralCredit(sb: SupabaseClient, dealIds: string[]): Promise<Map<string, ReferralCredit>> {
  const out = new Map<string, ReferralCredit>(dealIds.map((id) => [id, null]));
  for (let i = 0; i < dealIds.length; i += 100) {
    const { data, error } = await sb.from("referral_credited_deals").select("deal_id, credit_type").in("deal_id", dealIds.slice(i, i + 100));
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as Array<{ deal_id: string; credit_type: string | null }>) {
      out.set(r.deal_id, r.credit_type === "channel_partner" ? "channel_partner" : r.credit_type === "referral" ? "referral" : null);
    }
  }
  return out;
}

export const COUNTED_AS_REFERRAL_FILTER = { auto: null, yes: true, no: false } as const;
