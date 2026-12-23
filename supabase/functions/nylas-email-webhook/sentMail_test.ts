import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { sentMailRow, saveSentMail } from "./sentMail.ts";
import type { SentMailCacheRow, SentMailWriteOptions } from "./sentMail.ts";

const message = { id: "sent-1", thread_id: "thread-1", date: 1798045200,
  from: [{ email: "James@5thline.co", name: "James" }],
  to: [{ email: "Lender@fund.co" }], folders: ["SENT"], subject: "Financing" };

Deno.test("Sent header retains actual date, thread and recipients without a body", () => {
  const row = sentMailRow("user-1", "james@5thline.co", message)!;
  assertEquals(row.received_at, new Date(message.date * 1000).toISOString());
  assertEquals(row.thread_id, "thread-1");
  assertEquals(row.to_emails, ["lender@fund.co"]);
  assertEquals(row.from_email, "james@5thline.co");
  assertEquals("body_text" in row, false);
});
Deno.test("sender identifies outbound mail even without Sent folder metadata", () => {
  assertEquals(sentMailRow("u", "JAMES@5thline.co", { ...message, folders: [] })?.labels, ["SENT"]);
});
Deno.test("incoming mail, drafts and invalid dates are not saved as Sent", () => {
  assertEquals(sentMailRow("u", "james@5thline.co", { ...message, from: [{ email: "lender@fund.co" }], folders: ["INBOX"] }), null);
  for (const folders of [["DRAFT"], ["SENT", "TRASH"], ["SPAM"]])
    assertEquals(sentMailRow("u", "james@5thline.co", { ...message, folders }), null);
  for (const date of [undefined, 0, NaN, Infinity])
    assertEquals(sentMailRow("u", "james@5thline.co", { ...message, date }), null);
});

function fakeClient(allowed = true, accessError: Error | null = null, writeError: Error | null = null) {
  const stored = new Map<string, SentMailCacheRow>();
  const calls: unknown[] = [];
  return { stored, calls, client: {
    rpc: async (name: string, args: unknown) => { calls.push({ name, args }); return { data: allowed, error: accessError }; },
    from: (table: string) => ({ upsert: async (row: SentMailCacheRow, options: SentMailWriteOptions) => {
      calls.push({ table, options });
      const key = `${row.user_id}:${row.gmail_message_id}`;
      if (!stored.has(key)) stored.set(key, row);
      return { error: writeError };
    } }),
  } };
}
Deno.test("lender-only Sent mail is saved without a deal match and retries preserve existing rows", async () => {
  const { client, stored, calls } = fakeClient();
  assertEquals(await saveSentMail(client, "u", "james@5thline.co", message), true);
  await saveSentMail(client, "u", "james@5thline.co", { ...message, subject: "Changed", date: message.date + 100 });
  assertEquals(stored.size, 1);
  assertEquals(stored.get("u:sent-1")?.subject, "Financing");
  assertEquals(calls[1], { table: "email_cache", options: { onConflict: "user_id,gmail_message_id", ignoreDuplicates: true } });
});
Deno.test("non-5th Line users cannot gain automatic Sent saving", async () => {
  const { client, stored } = fakeClient(false);
  assertEquals(await saveSentMail(client, "outsider", "james@5thline.co", message), false);
  assertEquals(stored.size, 0);
});
Deno.test("failed access checks and writes fail closed for webhook retry", async () => {
  for (const client of [fakeClient(true, new Error("access failed")).client, fakeClient(true, null, new Error("save failed")).client])
    await assertRejects(() => saveSentMail(client, "u", "james@5thline.co", message));
});