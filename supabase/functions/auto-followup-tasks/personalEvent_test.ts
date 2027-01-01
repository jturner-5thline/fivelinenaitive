import { isPersonalEvent } from "./personalEvent.ts";

type Contact = { id: string; org_company_id?: string | null; company_id?: string | null; email?: string | null; additional_emails?: string[] | null };

function mockAdmin(known: Contact[] = [], failure = "") {
  const calls: { table: string; filters: Record<string, unknown> }[] = [];
  return { calls, from(table: string) {
    const filters: Record<string, unknown> = {};
    calls.push({ table, filters });
    let signal: AbortSignal;
    const q = {
      select(columns: string) { filters.select = columns; return q; },
      eq(key: string, value: unknown) { filters[key] = value; return q; },
      ilike(key: string, value: string) { filters.ilike = { key, value }; return q; },
      contains(key: string, value: string[]) { filters.contains = { key, value }; return q; },
      abortSignal(value: AbortSignal) {
        if (!(value instanceof AbortSignal)) throw new Error("Missing deadline");
        signal = value;
        return q;
      },
      limit(value: number) { filters.limit = value; return q; },
      then(resolve: (value: unknown) => void) {
        const branch = table === "company_members" ? table : filters.ilike ? "primary" : "additional";
        if (failure === "throw" || failure === `${branch}_timeout`) throw new DOMException("offline or timeout", "TimeoutError");
        if (failure === `${branch}_abort`) Object.defineProperty(signal, "aborted", { value: true });
        const matched = table === "company_members" ? [] : known.filter((c) => {
          if (filters.ilike) {
            const { value } = filters.ilike as { value: string };
            const literal = value.replace(/\\([\\%_])/g, "$1");
            return c.email?.toLowerCase() === literal;
          }
          const { value } = filters.contains as { value: string[] };
          return c.additional_emails?.includes(value[0]);
        }).slice(0, Number(filters.limit)).map((c) => ({ ...c, org_company_id: c.org_company_id ?? null, company_id: c.company_id ?? null }));
        resolve({
          error: failure === table || failure === branch || failure === "timeout" ? { message: "offline or timeout" } : null,
          data: failure === `${branch}_nonarray` ? {} : table === "company_members" ? [{ company_id: "workspace" }] : matched,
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
  const admin = await check(false, ["unknown@yahoo.com", " KNOWN@GMAIL.COM "], [{ id: "a", org_company_id: "workspace", email: "Known@Gmail.Com" }]);
  if (!admin.calls.some((c) => c.filters.ilike)) throw new Error("Missing targeted email lookup");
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
Deno.test("Dinner matches normalized additional_emails", async () => {
  await check(false, ["guest@gmail.com"], [{ id: "a", org_company_id: "workspace", email: "other@work.com", additional_emails: ["guest@gmail.com"] }]);
});
Deno.test("legacy company_id matches only with null org_company_id", async () => {
  await check(false, ["guest@gmail.com"], [{ id: "a", company_id: "workspace", org_company_id: null, email: "guest@gmail.com" }]);
  await check(true, ["guest@gmail.com"], [{ id: "a", company_id: "workspace", org_company_id: "elsewhere", email: "guest@gmail.com" }]);
});
Deno.test("org_company_id takes precedence over a different company_id", async () => {
  await check(false, ["guest@gmail.com"], [{ id: "a", company_id: "elsewhere", org_company_id: "workspace", email: "guest@gmail.com" }]);
});
Deno.test("unknown Dinner guest uses only two targeted queries and no paging", async () => {
  const admin = await check(true, [" UNKNOWN@GMAIL.COM "]);
  const contacts = admin.calls.filter((c) => c.table === "contacts");
  if (contacts.length !== 2) throw new Error("Expected exactly two contact queries");
  if (JSON.stringify(contacts[0].filters.ilike) !== JSON.stringify({ key: "email", value: "unknown@gmail.com" })) throw new Error("Wrong primary filter");
  if (JSON.stringify(contacts[1].filters.contains) !== JSON.stringify({ key: "additional_emails", value: ["unknown@gmail.com"] })) throw new Error("Wrong additional filter");
  for (const c of contacts) {
    if (c.filters.limit !== 50 || c.filters.select !== "id,org_company_id,company_id") throw new Error("Unbounded or broad query");
  }
});
Deno.test("wildcards and backslashes are escaped literally", async () => {
  for (const email of ["known_person@gmail.com", "known%person@gmail.com", "known\\person@gmail.com"]) {
    const admin = await check(true, [email]);
    const value = (admin.calls[1].filters.ilike as { value: string }).value;
    if (value !== email.replace(/[\\%_]/g, "\\$&")) throw new Error("Missing literal escaping");
  }
});
Deno.test("contact only in another workspace does not retain task", async () => {
  await check(true, ["guest@gmail.com"], [{ id: "a", org_company_id: "elsewhere", company_id: "elsewhere", email: "guest@gmail.com", additional_emails: ["guest@gmail.com"] }]);
});
for (const branch of ["primary", "additional"]) {
  for (const failure of [branch, `${branch}_timeout`, `${branch}_abort`, `${branch}_nonarray`]) {
    Deno.test(`${failure} retains task`, async () => { await check(false, ["guest@gmail.com"], [], failure); });
  }
  Deno.test(`${branch} full result without workspace match retains task`, async () => {
    const known = Array.from({ length: 50 }, (_, i) => ({ id: String(i), org_company_id: "elsewhere", ...(branch === "primary" ? { email: "guest@gmail.com" } : { additional_emails: ["guest@gmail.com"] }) }));
    await check(false, ["guest@gmail.com"], known);
  });
}
