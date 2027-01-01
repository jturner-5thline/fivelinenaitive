import { isPersonalEvent } from "./personalEvent.ts";

function mockAdmin(known: string[] = [], failure = "") {
  const calls: { table: string; filters: Record<string, unknown> }[] = [];
  return { calls, from(table: string) {
    const filters: Record<string, unknown> = {};
    calls.push({ table, filters });
    const q = {
      select() { return q; },
      eq(key: string, value: unknown) { filters[key] = value; return q; },
      in(key: string, value: unknown) { filters[key] = value; return q; },
      ilike(key: string, value: string) { filters[key] = value; return q; },
      limit() { return q; },
      then(resolve: (value: unknown) => void) {
        if (failure === "throw") throw new Error("offline");
        resolve({
          error: failure === table ? { message: "offline" } : null,
          data: table === "company_members" ? [{ company_id: "workspace" }] :
            known.some((e) => e.toLowerCase() === String(filters.email).replace(/\\([\\%_])/g, "$1")) ? [{ id: "contact" }] : [],
        });
      },
    };
    return q;
  } };
}

async function check(expected: boolean, attendees: unknown[], known: string[] = [], failure = "", owner = "jturner@5thline.co") {
  const admin = mockAdmin(known, failure);
  const actual = await isPersonalEvent(admin, "james", owner, attendees);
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
  const admin = await check(false, ["unknown@yahoo.com", " KNOWN@GMAIL.COM "], ["Known@Gmail.Com"]);
  if (JSON.stringify(admin.calls[1].filters.company_id) !== '["workspace"]') throw new Error("Unscoped contact lookup");
});
Deno.test("email wildcard characters are escaped", async () => {
  const admin = await check(false, ["known_person@gmail.com"], ["KNOWN_PERSON@gmail.com"]);
  if (admin.calls[1].filters.email !== "known\\_person@gmail.com") throw new Error("Wildcard match");
});
for (const failure of ["contacts", "company_members", "throw"]) {
  Deno.test(`${failure} failure retains task`, async () => { await check(false, ["friend@gmail.com"], [], failure); });
}
Deno.test("other owners retain tasks without querying contacts", async () => {
  for (const owner of ["nheikali@5thline.co", "jmoffitt@5thline.co", "swilliams@5thline.co", "ppina@5thline.co", "ffustinoni@5thline.co"]) {
    const admin = await check(false, ["friend@gmail.com"], [], "", owner);
    if (admin.calls.length) throw new Error("Queried for another owner");
  }
});