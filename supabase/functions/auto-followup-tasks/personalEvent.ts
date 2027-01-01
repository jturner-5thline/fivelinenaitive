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
    // The Data API cannot filter lower(trim(email)) or normalize array elements.
    // Read only scoped email fields in bounded pages, rather than an unindexed
    // broad email search. Never suppress unless the entire lookup completes.
    const signal = AbortSignal.timeout(2_000);
    const { data: members, error: membershipError } = await admin.from("company_members")
      .select("company_id").eq("user_id", userId).abortSignal(signal);
    if (membershipError || !members?.length) return false;
    const companyIds = [...new Set<string>(members.map((m: { company_id: string }) => m.company_id))];
    const guests = new Set(external);
    for (const companyId of companyIds) {
      // Separate branches preserve org precedence without a broad OR search.
      for (const legacy of [false, true]) {
        let cursor: string | undefined;
        while (true) {
          if (signal.aborted) return false;
          let query = admin.from("contacts").select("id,email,additional_emails")
            .eq(legacy ? "company_id" : "org_company_id", companyId);
          if (legacy) query = query.is("org_company_id", null);
          if (cursor) query = query.gt("id", cursor);
          const { data, error } = await query.order("id").limit(500).abortSignal(signal);
          if (signal.aborted || error || !Array.isArray(data)) return false;
          if (!data.length) break;
          for (const contact of data) {
            const emails = [contact.email, ...(contact.additional_emails ?? [])];
            if (emails.some((email) => typeof email === "string" && guests.has(email.toLowerCase().trim()))) return false;
          }
          const next = data[data.length - 1]?.id;
          if (typeof next !== "string" || next === cursor) return false;
          cursor = next;
        }
      }
    }
    return true;
  } catch (_) {
    return false;
  }
}