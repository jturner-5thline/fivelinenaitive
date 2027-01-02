import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { fetchAllRecords, qbGet, type QbQuery } from "../_shared/quickbooksApi.ts";
import { mapExpense, toStoredRow } from "../_shared/quickbooksRows.ts";
import { checkDeletions, type CheckInput, type LiveRow, safetyLimit } from "./logic.ts";

const ids = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => String(from + i));

/** A QuickBooks stand-in holding `held`; pages in Id order and answers lookups by Id. */
function quickbooks(held: string[], failOnStart?: number) {
  const statements: string[] = [];
  const query: QbQuery = (statement) => {
    statements.push(statement);
    const lookup = statement.match(/WHERE Id IN \((.*)\)/);
    if (lookup) {
      const asked = new Set(lookup[1].split(", ").map((s) => s.slice(1, -1)));
      return Promise.resolve({ QueryResponse: { Purchase: held.filter((id) => asked.has(id)).map((Id) => ({ Id })) } });
    }
    const [, start, size] = statement.match(/STARTPOSITION (\d+) MAXRESULTS (\d+)/)!.map(Number);
    if (start === failOnStart) return Promise.reject(new Error("API error: 429"));
    const page = held.slice(start - 1, start - 1 + size).map((Id) => ({ Id }));
    return Promise.resolve({ QueryResponse: page.length ? { Purchase: page } : {} });
  };
  return { query, statements };
}

const live = (list: string[]): LiveRow[] =>
  list.map((qb_id) => ({ qb_id, txn_date: "2026-03-01", total_amt: 10, synced_at: "2026-09-01T00:00:00Z" }));

function input(held: string[], stored: string[], over: Partial<CheckInput> = {}) {
  const removals: string[][] = [];
  const base: CheckInput = {
    entity: "Purchase",
    method: "full_comparison",
    query: quickbooks(held).query,
    changes: () => Promise.reject(new Error("not used")),
    liveRows: () => Promise.resolve(live(stored)),
    remove: (list) => {
      removals.push(list);
      return Promise.resolve(list.length);
    },
    removalEnabled: true,
    dryRun: false,
    ...over,
  };
  return { base, removals };
}

Deno.test("paging reads every page in Id order until one comes back short", async () => {
  const qb = quickbooks(ids(1, 2500));
  assertEquals((await fetchAllRecords(qb.query, "Purchase")).length, 2500);
  assertEquals(qb.statements, [
    "SELECT * FROM Purchase ORDERBY Id STARTPOSITION 1 MAXRESULTS 1000",
    "SELECT * FROM Purchase ORDERBY Id STARTPOSITION 1001 MAXRESULTS 1000",
    "SELECT * FROM Purchase ORDERBY Id STARTPOSITION 2001 MAXRESULTS 1000",
  ]);
});

Deno.test("paging asks once more after an exactly full page", async () => {
  const qb = quickbooks(ids(1, 1000));
  assertEquals((await fetchAllRecords(qb.query, "Purchase")).length, 1000);
  assertEquals(qb.statements.length, 2);
});

Deno.test("a failed or unreadable page fails the whole read", async () => {
  await assertRejects(() => fetchAllRecords(quickbooks(ids(1, 2500), 1001).query, "Purchase"), Error, "429");
  await assertRejects(() => fetchAllRecords(() => Promise.resolve({}), "Purchase"), Error, "Unreadable");
});

Deno.test("rate limits and timeouts are retried, then reported; other errors are not retried", async () => {
  const waits: number[] = [];
  const sleep = (ms: number) => (waits.push(ms), Promise.resolve());
  const answers = (...list: Array<Response | Error>) => {
    let calls = 0;
    const fetchImpl = (() => {
      const next = list[Math.min(calls++, list.length - 1)];
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next.clone());
    }) as typeof fetch;
    return { fetchImpl, count: () => calls };
  };
  const ok = answers(
    new Response("slow down", { status: 429, headers: { "Retry-After": "2" } }),
    new DOMException("timed out", "TimeoutError"),
    new Response('{"QueryResponse":{}}'),
  );
  assertEquals(await qbGet("u", "t", { fetchImpl: ok.fetchImpl, sleep }), { QueryResponse: {} });
  assertEquals(waits, [2000, 3000]);
  const limited = answers(new Response("slow down", { status: 429 }));
  await assertRejects(() => qbGet("u", "t", { fetchImpl: limited.fetchImpl, sleep }), Error, "429");
  assertEquals(limited.count(), 4);
  const denied = answers(new Response("no", { status: 401 }));
  await assertRejects(() => qbGet("u", "t", { fetchImpl: denied.fetchImpl, sleep }), Error, "401");
  assertEquals(denied.count(), 1);
});

Deno.test("full comparison removes only rows QuickBooks no longer has", async () => {
  const { base, removals } = input(ids(1, 98), ids(1, 100));
  const result = await checkDeletions(base);
  assertEquals(result.status, "removed");
  assertEquals(removals, [["99", "100"]]);
});

Deno.test("partial-fetch guard: a failed page, failed lookup or failed database read removes nothing", async () => {
  const partial = input([], ids(1, 1500), { query: quickbooks(ids(1, 1500), 1001).query });
  const lookupFails = input([], ids(1, 100), {
    query: (s) => s.includes("WHERE Id IN") ? Promise.reject(new Error("timeout")) : quickbooks(ids(1, 99)).query(s),
  });
  const databaseFails = input(ids(1, 5), [], { liveRows: () => Promise.reject(new Error("db")) });
  for (const { base, removals } of [partial, lookupFails, databaseFails]) {
    const result = await checkDeletions(base);
    assertEquals([result.status, result.candidates.length, removals.length], ["failed", 0, 0]);
  }
});

Deno.test("an empty QuickBooks result is never read as deletions", async () => {
  const { base, removals } = input([], ids(1, 10));
  assertEquals((await checkDeletions(base)).status, "skipped_empty");
  assertEquals(removals.length, 0);
});

Deno.test("a record that still exists by Id, or was copied after the read began, is kept", async () => {
  const shifted = input([], ["1", "2"], {
    query: (s) =>
      Promise.resolve({
        QueryResponse: { Purchase: s.includes("WHERE Id IN") ? [{ Id: "2" }] : [{ Id: "1" }] },
      }),
  });
  assertEquals((await checkDeletions(shifted.base)).status, "nothing");
  const fresh = input(["1"], ["1", "2"], { now: () => new Date("2026-08-01T00:00:00Z") });
  assertEquals((await checkDeletions(fresh.base)).status, "nothing");
});

Deno.test("safety stop: more than 20 rows or 2% of the realm's rows, whichever is larger, removes nothing", async () => {
  assertEquals([safetyLimit(100), safetyLimit(1000), safetyLimit(2494)], [20, 20, 49.88]);
  const cases: Array<[number, number, string]> = [
    [100, 20, "removed"],
    [100, 21, "blocked_safety"],
    [2000, 40, "removed"],
    [2000, 41, "blocked_safety"],
  ];
  for (const [stored, gone, expected] of cases) {
    const { base, removals } = input(ids(gone + 1, stored), ids(1, stored));
    const result = await checkDeletions(base);
    assertEquals([result.status, result.candidates.length], [expected, gone]);
    assertEquals(removals.length, expected === "removed" ? 1 : 0);
  }
});

Deno.test("with removal off, or in a dry run, rows are only listed", async () => {
  for (const over of [{ removalEnabled: false }, { dryRun: true }]) {
    const { base, removals } = input(ids(1, 9), ids(1, 10), over);
    const result = await checkDeletions(base);
    assertEquals([result.status, result.candidates.map((r) => r.qb_id), removals.length], ["listed", ["10"], 0]);
  }
});

Deno.test("change data capture lists only stored rows QuickBooks marks Deleted", async () => {
  const answer = {
    CDCResponse: [{
      QueryResponse: [
        { Purchase: [{ Id: "3", status: "Deleted" }, { Id: "4", TotalAmt: 0 }, { Id: "77", status: "Deleted" }] },
        { Bill: [{ Id: "2", status: "Deleted" }] },
      ],
    }],
  };
  const { base, removals } = input([], ids(1, 10), {
    method: "change_data_capture",
    changes: () => Promise.resolve(answer),
  });
  assertEquals((await checkDeletions(base)).status, "removed");
  assertEquals(removals, [["3"]]);
  const broken = input([], ids(1, 10), { method: "change_data_capture", changes: () => Promise.resolve({}) });
  assertEquals((await checkDeletions(broken.base)).status, "failed");
});

Deno.test("a voided expense overwrites the stored amount, lines and dropped fields", () => {
  const voided = { Id: "5", TxnDate: "2026-02-01", TotalAmt: 0, Line: [{ Amount: 0 }] };
  const row = toStoredRow(mapExpense(voided), "user", "realm", "2027-01-02T00:00:00Z");
  assertEquals([row.total_amt, row.line_items, row.vendor_ref_name, row.private_note], [0, [{ Amount: 0 }], null, null]);
});
