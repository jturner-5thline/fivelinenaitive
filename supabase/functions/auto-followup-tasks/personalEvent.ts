const PERSONAL_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "outlook.com", "hotmail.com",
  "live.com", "icloud.com", "me.com", "aol.com",
]);

// Fail open: an unavailable contact directory must not suppress a follow-up.
export async function isPersonalEvent(
  admin: any,
  userId: string,
  ownerEmail: string,
  attendees: unknown[],
  eventTitle?: string | null,
): Promise<boolean> {
  const owner = ownerEmail.toLowerCase().trim();
  if (owner !== "jturner@5thline.co") return false;
  if (!eventTitle?.trim() || /5th Line|5thline|James Turner|\b(?:Financing|Connect|Sync|Intro|Introduction|Review|Call|Meeting|Lender)\b/i.test(eventTitle)) return false;
  const external = [...new Set(attendees.map((a) => String(a ?? "").toLowerCase().trim())
    .filter((e) => e.includes("@") && e !== owner && !e.endsWith("@5thline.co")))];
  if (!external.length || !external.every((e) => PERSONAL_DOMAINS.has(e.split("@")[1]))) return false;

  try {
    // Target indexed email matches; never suppress on incomplete lookup results.
    const signal = AbortSignal.timeout(2_000);
    const { data: members, error: membershipError } = await admin.from("company_members")
      .select("company_id").eq("user_id", userId).abortSignal(signal);
    if (signal.aborted || membershipError || !Array.isArray(members) || !members.length) return false;
    const companyIds = [...new Set<string>(members.map((m: { company_id: string }) => m.company_id))];
    for (const email of external) {
      const escapedEmail = email.replace(/[\\%_]/g, "\\$&");
      for (const additional of [false, true]) {
        if (signal.aborted) return false;
        let query = admin.from("contacts").select("id,org_company_id,company_id");
        query = additional ? query.contains("additional_emails", [email]) : query.ilike("email", escapedEmail);
        const { data, error } = await query.limit(50).abortSignal(signal);
        if (signal.aborted || error || !Array.isArray(data)) return false;
        if (data.some((contact) => !contact || typeof contact !== "object")) return false;
        if (data.some((contact) => companyIds.includes(contact.org_company_id) ||
          (contact.org_company_id === null && companyIds.includes(contact.company_id)))) return false;
        if (data.length >= 50) return false;
      }
    }
    return true;
  } catch (_) {
    return false;
  }
}