/** Both deal forms store the selected CRM intro contact; the database fills its company. */
export function dealReferralContactFields(contactId: string | null | undefined) {
  const id = contactId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(contactId) ? contactId : null;
  return { referral_source_contact_id: id, referred_by_contact_id: id };
}