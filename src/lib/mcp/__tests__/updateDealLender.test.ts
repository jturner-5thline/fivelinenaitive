import { describe, expect, it, vi } from "vitest";
vi.mock("@lovable.dev/mcp-js", () => ({ defineTool: (t: unknown) => t }));
vi.mock("../supabase", () => ({ supabaseForUser: vi.fn(), requireAuth: () => null, errorResult: vi.fn(), textResult: vi.fn() }));
import { combineNotes, buildUpdates } from "../tools/update-deal-lender";

describe("update_deal_lender notes", () => {
  it("replace overwrites", () => expect(combineNotes("old", "new", "replace")).toBe("new"));
  it("append adds blank line after existing", () => expect(combineNotes("old", "new", "append")).toBe("old\n\nnew"));
  it("prepend adds blank line before existing", () => expect(combineNotes("old", "new", "prepend")).toBe("new\n\nold"));
  it("append to empty is just new text", () => expect(combineNotes(null, "new", "append")).toBe("new"));
  it("null clears", () => expect(combineNotes("old", null, "append")).toBeNull());
});

describe("update_deal_lender fields", () => {
  it("only passed fields change", () => {
    expect(buildUpdates({ notes: "x", stage: "on-deck" }, { mode: "replace", quote_rate: 9.5 } as Parameters<typeof buildUpdates>[1])).toEqual({ quote_rate: 9.5 });
  });
  it("never writes master-directory or timestamp fields", () => {
    const u = buildUpdates({}, { mode: "replace", notes: "n", stage: "passed" } as Parameters<typeof buildUpdates>[1]);
    expect(Object.keys(u).sort()).toEqual(["notes", "stage"]);
  });
  it("rejects notes over 10,000 chars after append", () => {
    expect(() => buildUpdates({ notes: "a".repeat(9_999) }, { mode: "append", notes: "bb" } as Parameters<typeof buildUpdates>[1])).toThrow();
  });
});

import { useRawTimestamps } from "../tools/update-deal-lender";
type ItemArg = Parameters<typeof useRawTimestamps>[0];
describe("update_deal_lender timestamps", () => {
  it("lets the status trigger stamp dates for a plain stage change", () => expect(useRawTimestamps({ mode: "replace", stage: "passed" } as ItemArg)).toBe(false));
  it("preserve_timestamps writes dates verbatim", () => expect(useRawTimestamps({ mode: "replace", stage: "passed", preserve_timestamps: true } as ItemArg)).toBe(true));
  it("an explicit timestamp (even null to clear) writes verbatim", () => expect(useRawTimestamps({ mode: "replace", passed_at: null } as ItemArg)).toBe(true));
  it("accepts selected_contact_id and timestamp fields as editable", () => {
    const u = buildUpdates({}, { mode: "replace", passed_at: "2025-03-01T00:00:00Z", selected_contact_id: null } as ItemArg);
    expect(u).toEqual({ passed_at: "2025-03-01T00:00:00Z", selected_contact_id: null });
  });
});

import tool from "../tools/update-deal-lender";
import { z } from "zod";
describe("update_deal_lender term sheet fields", () => {
  const schema = z.object((tool as unknown as { inputSchema: z.ZodRawShape }).inputSchema);
  const deal_id = "67c84915-ab07-4e75-a4ad-aa8ce7cddfab";
  it("writes every supplied term field, including false and null", () => {
    const u = buildUpdates({}, { mode: "replace", facility_type: "ABL", rate_type: "floating", rate_index: "SOFR", rate_spread: 6.5, advance_rate: 85, personal_guarantee: false, warrants: null } as ItemArg);
    expect(u).toEqual({ facility_type: "ABL", rate_type: "floating", rate_index: "SOFR", rate_spread: 6.5, advance_rate: 85, personal_guarantee: false, warrants: null });
  });
  it("never writes terms_updated_at (set by the database)", () => {
    const u = buildUpdates({}, { mode: "replace", exit_fee: 1, terms_updated_at: "2026-01-01T00:00:00Z" } as unknown as ItemArg);
    expect(u).toEqual({ exit_fee: 1 });
  });
  it("limits rate_type to fixed or floating", () => {
    expect(schema.safeParse({ deal_id, rate_type: "fixed" }).success).toBe(true);
    expect(schema.safeParse({ deal_id, rate_type: "variable" }).success).toBe(false);
  });
  it("requires numbers to be numbers and months to be whole", () => {
    expect(schema.safeParse({ deal_id, origination_fee: "1.5" }).success).toBe(false);
    expect(schema.safeParse({ deal_id, interest_only_months: 6.5 }).success).toBe(false);
    expect(schema.safeParse({ deal_id, interest_only_months: 12, origination_fee: 1.5 }).success).toBe(true);
  });
});
