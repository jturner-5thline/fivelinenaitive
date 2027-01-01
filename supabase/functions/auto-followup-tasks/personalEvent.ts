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
): Promise<boolean> {
  const owner = ownerEmail.toLowerCase().trim();
  if (owner !== "jturner@5thline.co") return false;
  const external = [...new Set(attendees.map((a) => String(a ?? "").toLowerCase().trim())
    .filter((e) => e.includes("@") && e !== owner && !e.endsWith("@5thline.co")))];
  if (!external.length || !external.every((e) => PERSONAL_DOMAINS.has(e.split("@")[1]))) return false;

  try {
    const { data: members, error: membershipError } = await admin.from("company_members")
      .select("company_id").eq("user_id", userId);
    if (membershipError || !members?.length) return false;
    const companyIds = members.map((m: { company_id: string }) => m.company_id);
    for (const email of external) {
      // Escape LIKE wildcards so this is an exact case-insensitive email match.
      const pattern = email.replace(/[\\%_]/g, "\\$&");
      const { data, error } = await admin.from("contacts").select("id")
        .in("company_id", companyIds).ilike("email", pattern).limit(1);
      if (error || !Array.isArray(data) || data.length) return false;
    }
    return true;
  } catch (_) {
    return false;
  }
}