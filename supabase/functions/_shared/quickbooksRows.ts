// How QuickBooks records become stored rows.

/**
 * A stored row for one QuickBooks record. Fields QuickBooks no longer sends are
 * written as null, so a voided or cleared value replaces the old one.
 */
export function toStoredRow(
  mapped: Record<string, unknown>,
  userId: string,
  realmId: string,
  syncedAt: string,
): Record<string, unknown> {
  const row: Record<string, unknown> = { user_id: userId, realm_id: realmId };
  for (const [key, value] of Object.entries(mapped)) row[key] = value ?? null;
  row.synced_at = syncedAt;
  return row;
}

export const mapExpense = (e: any) => ({
  qb_id: e.Id, txn_date: e.TxnDate, total_amt: e.TotalAmt,
  account_ref_id: e.AccountRef?.value, account_ref_name: e.AccountRef?.name,
  vendor_ref_id: e.EntityRef?.value, vendor_ref_name: e.EntityRef?.name,
  payment_type: e.PaymentType, doc_number: e.DocNumber,
  private_note: e.PrivateNote, line_items: e.Line, metadata: e,
});

export const mapBill = (b: any) => ({
  qb_id: b.Id, vendor_ref_id: b.VendorRef?.value, vendor_ref_name: b.VendorRef?.name,
  txn_date: b.TxnDate, due_date: b.DueDate,
  total_amt: b.TotalAmt, balance: b.Balance,
  doc_number: b.DocNumber, private_note: b.PrivateNote,
  line_items: b.Line, metadata: b,
});
