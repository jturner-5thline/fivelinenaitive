import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { checkPassReasonWrite, loadPassReasonOptions } from "../passReasonOptions";
import { loadFieldOptions } from "../fieldOptions";
import { STANDARD_PASS_REASONS } from "../../passReasons";

const NEW = ["Deal Size", "Structure / Product Fit", "Timing", "Geography", "Sponsorship / Equity Backing", "Legal / Reputational"];
const METRIC = "Metric Issues (Inefficient Customer Acquisition, poor LTV/CAC ratio, high S&M spend)";

/** Fake client: returns `companyRow` for the company lookup and `personalRow` for the personal one. */
function fakeClient(companyRow: unknown, personalRow: unknown = null) {
  return {
    from: () => {
      let personal = false;
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "order", "limit"]) q[m] = () => q;
      q.is = () => { personal = true; return q; };
      q.maybeSingle = async () => ({ data: personal ? personalRow : companyRow, error: null });
      return q;
    },
  } as unknown as SupabaseClient;
}

describe("list_field_options deal_lenders.pass_reason", () => {
  it("returns the default dropdown list, in order, including the six new labels", async () => {
    const out = await loadFieldOptions(fakeClient(null), "deal_lenders.pass_reason", "c1", "u1");
    expect(out.values).toEqual(STANDARD_PASS_REASONS.map((r) => r.label));
    for (const label of NEW) expect(out.options).toContainEqual({ value: label, label });
    expect(out.multi_select).toBe(true);
    expect(out.notes?.join(" ")).toContain(METRIC);
  });
  it("uses the workspace's saved list and still adds the new labels", async () => {
    const saved = { pass_reasons: [{ id: "x", label: "House Reason" }, { id: "other", label: "Other" }] };
    const list = await loadPassReasonOptions(fakeClient(saved), "u1", "c1");
    expect(list.map((r) => r.label)).toEqual(["House Reason", ...NEW, "Other"]);
  });
  it("falls back to the personal list when the workspace has none", async () => {
    const list = await loadPassReasonOptions(fakeClient(null, { pass_reasons: [{ id: "p", label: "Mine" }] }), "u1", "c1");
    expect(list[0].label).toBe("Mine");
  });
});

describe("update_deal_lender pass_reason check", () => {
  it('accepts "Deal Size"', () => {
    expect(checkPassReasonWrite("Deal Size", STANDARD_PASS_REASONS, false)).toEqual({ value: "Deal Size" });
  });
  it('rejects "Too small" and lists the valid options', () => {
    const r = checkPassReasonWrite("Too small", STANDARD_PASS_REASONS, false);
    expect(r.error).toContain('"Too small"');
    for (const o of STANDARD_PASS_REASONS) expect(r.error).toContain(`"${o.label}"`);
  });
  it("rejects the whole value when one of several labels is unknown", () => {
    const r = checkPassReasonWrite("Deal Size, Too small", STANDARD_PASS_REASONS, false);
    expect(r.error).toContain('"Too small"');
    expect(r.error).not.toContain('label(s): "Deal Size"');
  });
  it("keeps the Metric Issues label as one value", () => {
    expect(checkPassReasonWrite(`${METRIC}, Timing`, STANDARD_PASS_REASONS, false)).toEqual({ value: `${METRIC}, Timing` });
  });
  it("saves an unknown label when allow_new_options is true", () => {
    expect(checkPassReasonWrite("Too small", STANDARD_PASS_REASONS, true)).toEqual({ value: "Too small" });
  });
});
