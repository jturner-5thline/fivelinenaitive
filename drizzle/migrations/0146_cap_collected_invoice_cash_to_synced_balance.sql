CREATE OR REPLACE VIEW public.invoice_cash_applications_v WITH (security_invoker = true) AS
WITH lines AS (
 SELECT p.realm_id, p.qb_id AS payment_id, p.txn_date AS paid_date,
 GREATEST(COALESCE(p.total_amt, 0::numeric), 0::numeric) AS pay_total,
 lt.value ->> 'TxnId' AS invoice_qb_id,
 (l.value ->> 'Amount')::numeric AS applied
 FROM public.quickbooks_payments p
 CROSS JOIN LATERAL jsonb_array_elements(COALESCE(p.metadata -> 'Line', '[]'::jsonb)) l(value)
 CROSS JOIN LATERAL jsonb_array_elements(COALESCE(l.value -> 'LinkedTxn', '[]'::jsonb)) lt(value)
 WHERE lt.value ->> 'TxnType' = 'Invoice'
), tot AS (
 SELECT realm_id, payment_id, sum(applied) AS applied_total FROM lines GROUP BY realm_id, payment_id
), applications AS (
 SELECT l.realm_id, l.payment_id, l.paid_date, l.invoice_qb_id,
 l.applied * LEAST(1::numeric, l.pay_total / NULLIF(t.applied_total, 0::numeric)) AS cash_amt,
 l.applied - l.applied * LEAST(1::numeric, l.pay_total / NULLIF(t.applied_total, 0::numeric)) AS noncash_amt
 FROM lines l JOIN tot t USING (realm_id, payment_id)
), invoice_totals AS (
 SELECT realm_id, invoice_qb_id, sum(cash_amt) AS cash_total, sum(noncash_amt) AS noncash_total
 FROM applications GROUP BY realm_id, invoice_qb_id
), synced_invoices AS (
 SELECT DISTINCT ON (realm_id, qb_id) realm_id, qb_id, total_amt, balance
 FROM public.quickbooks_invoices ORDER BY realm_id, qb_id, synced_at DESC NULLS LAST, id DESC
), capped AS (
 SELECT t.realm_id, t.invoice_qb_id, t.cash_total,
 GREATEST(0::numeric, COALESCE(i.total_amt - i.balance - t.noncash_total, 0::numeric)) AS cash_cap
 FROM invoice_totals t LEFT JOIN synced_invoices i ON i.realm_id=t.realm_id AND i.qb_id=t.invoice_qb_id
)
SELECT a.realm_id, a.payment_id, a.paid_date, a.invoice_qb_id,
 CASE WHEN c.cash_total > c.cash_cap THEN a.cash_amt * c.cash_cap / NULLIF(c.cash_total, 0::numeric) ELSE a.cash_amt END AS cash_amt,
 a.noncash_amt
FROM applications a JOIN capped c USING (realm_id, invoice_qb_id);