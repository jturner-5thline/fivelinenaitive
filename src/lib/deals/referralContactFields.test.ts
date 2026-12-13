import { describe, expect, it } from "vitest";
import { dealReferralContactFields } from "./referralContactFields";

describe("deal form intro contact", () => {
  it("stores the picked CRM contact in both referral fields so the company can default", () => {
    const id = "44444444-4444-4444-8444-444444444444";
    expect(dealReferralContactFields(id)).toEqual({ referral_source_contact_id: id, referred_by_contact_id: id });
  });
  it.each([null, undefined, "", "Ann Lee"])("does not store a name or missing id as a contact: %s", (id) => {
    expect(dealReferralContactFields(id)).toEqual({ referral_source_contact_id: null, referred_by_contact_id: null });
  });
});