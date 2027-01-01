import { isPersonalEvent } from "./personalEvent.ts";

type Contact = { id: string; org_company_id?: string | null; company_id?: string | null; email?: string | null; additional_emails?: string[] | null };

function mockAdmin(known: Contact[] = [], failure = "") {
  const calls: { table: string; filters: Record<string, unknown> }[] = [];
  return { calls, from(table: string) {
    const filters: Record<string, unknown> = {};
    calls.push({ table, filters });
    const q = {
      select() { return q; },
      eq(key: string, value: unknown) { filters[key] = value; return q; },
      is(key: string, value: unknown) { filters[key] = value; return q; },
      gt(key: string, value: unknown) { filters[`gt_${key}`] = value; return q; },
      order() { return q; },
      abortSignal(signal: AbortSignal) {
        if (!(signal instanceof AbortSignal)) throw new Error("Missing deadline");
        return q;
      },
      limit() { return q; },
      then(resolve: (value: unknown) => void) {
        if (failure === "throw") throw new Error("offline");
        resolve({
          error: failure === table || failure === "timeout" ? { message: "offline or timeout" } : null,
          data: table === "company_members" ? [{ company_id: "workspace" }] :
            known.filter((c) => Object.entries(filters).every(([key, value]) =>
              key === "gt_id" ? c.id > String(value) : (c[key as keyof Contact] ?? null) === value)).slice(0, 1),
        });
      },
    };
    return q;
  } };
}

async function check(expected: boolean, attendees: unknown[], known: Contact[] = [], failure = "", owner = "jturner@5thline.co", title: string | null | undefined = "Dinner") {
  const admin = mockAdmin(known, failure);
  const actual = await isPersonalEvent(admin, "james", owner, attendees, title);
  if (actual !== expected) throw new Error(`Expected ${expected}, received ${actual}`);
  return admin;
}

for (const domain of ["gmail.com", "googlemail.com", "yahoo.com", "outlook.com", "hotmail.com", "live.com", "icloud.com", "me.com", "aol.com"]) {
  Deno.test(`unknown personal attendee at ${domain} skips`, () => check(true, [`friend@${domain}`]).then(() => {}));
}
Deno.test("mixed personal domains skip, internal attendees ignored", async () => {
  await check(true, [" FRIEND@GMAIL.COM ", "friend@yahoo.com", "jturner@5thline.co", "team@5thline.co", null]);
});
Deno.test("any business attendee retains task", async () => { await check(false, ["friend@gmail.com", "client@business.com"]); });
Deno.test("personal subdomains are not allowlisted", async () => { await check(false, ["friend@sub.gmail.com"]); });
Deno.test("no external attendees never qualifies", async () => { await check(false, ["jturner@5thline.co"]); });
Deno.test("any existing contact retains task case-insensitively", async () => {
  const admin = await check(false, ["unknown@yahoo.com", " KNOWN@GMAIL.COM "], [{ id: "a", org_company_id: "workspace", email: " Known@Gmail.Com " }]);
  if (admin.calls[1].filters.org_company_id !== "workspace") throw new Error("Unscoped contact lookup");
});
Deno.test("email wildcard characters match literally", async () => {
  await check(false, ["known_person@gmail.com"], [{ id: "a", org_company_id: "workspace", email: "KNOWN_PERSON@gmail.com" }]);
  await check(true, ["known_person@gmail.com"], [{ id: "a", org_company_id: "workspace", email: "knownXperson@gmail.com" }]);
});
for (const failure of ["contacts", "company_members", "throw", "timeout"]) {
  Deno.test(`${failure} failure retains task`, async () => { await check(false, ["friend@gmail.com"], [], failure); });
}
Deno.test("other owners retain tasks without querying contacts", async () => {
  for (const owner of ["nheikali@5thline.co", "jmoffitt@5thline.co", "swilliams@5thline.co", "ppina@5thline.co", "ffustinoni@5thline.co"]) {
    const admin = await check(false, ["friend@gmail.com"], [], "", owner);
    if (admin.calls.length) throw new Error("Queried for another owner");
  }
});

for (const title of ["Acme <> 5th Line Financing Review", "Jane Doe & James Turner Connect", "5THLINE update", "Financing", "Connect", "Sync", "Intro", "Introduction", "Review", "Call", "Meeting", "Lender", "", "   ", null]) {
  Deno.test(`work or missing title ${JSON.stringify(title)} creates task before lookup`, async () => {
    const admin = await check(false, ["unknown@gmail.com"], [], "", "jturner@5thline.co", title);
    if (admin.calls.length) throw new Error("Title guard queried contacts");
  });
}
Deno.test("missing title creates task", async () => {
  const admin = mockAdmin();
  if (await isPersonalEvent(admin, "james", "jturner@5thline.co", ["unknown@gmail.com"])) throw new Error("Skipped missing title");
  if (admin.calls.length) throw new Error("Queried for missing title");
});
Deno.test("Disconnect day does not match the whole word Connect", async () => {
  await check(true, ["unknown@gmail.com"], [], "", "jturner@5thline.co", "Disconnect day");
});
Deno.test("Dinner matches additional_emails with case and whitespace", async () => {
  await check(false, ["guest@gmail.com"], [{ id: "a", org_company_id: "workspace", email: "other@work.com", additional_emails: [" Guest@Gmail.Com "] }]);
});
Deno.test("legacy company_id matches only with null org_company_id", async () => {
  await check(false, ["guest@gmail.com"], [{ id: "a", company_id: "workspace", org_company_id: null, email: "guest@gmail.com" }]);
  await check(true, ["guest@gmail.com"], [{ id: "a", company_id: "workspace", org_company_id: "elsewhere", email: "guest@gmail.com" }]);
});
Deno.test("org_company_id takes precedence over a different company_id", async () => {
  await check(false, ["guest@gmail.com"], [{ id: "a", company_id: "elsewhere", org_company_id: "workspace", email: "guest@gmail.com" }]);
});
Deno.test("lookup continues after a short page before declaring unknown", async () => {
  const admin = await check(false, ["guest@gmail.com"], [
    { id: "a", org_company_id: "workspace", email: "someone@yahoo.com" },
    { id: "b", org_company_id: "workspace", additional_emails: ["guest@gmail.com"] },
  ]);
  if (!admin.calls.some((c) => c.filters.gt_id === "a")) throw new Error("Stopped on short page");
});