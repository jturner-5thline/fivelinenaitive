-- Read-only regression checks: no fixtures are inserted or financial rows changed.
-- Run with a privileged read session to include the confirmed TNT invoice links.
WITH samples(label, cash, total_amt, balance, noncash, expected) AS (
  VALUES
    ('TNT 1264 stale deleted payment', 22500::numeric, 22500::numeric, 12500::numeric, 0::numeric, 10000::numeric),
    ('TNT 1269 excludes write-off', 13000, 30000, 9500, 7500, 13000),
    ('negative cap floors at zero', 5000, 30000, 29000, 7500, 0),
    ('cash below cap unchanged', 5000, 30000, 10000, 0, 5000),
    ('zero cash unchanged', 0, 30000, 0, 30000, 0),
    ('missing synced invoice cannot substantiate cash', 5000, NULL, NULL, 0, 0)
), calculated AS (
  SELECT *, greatest(0::numeric, coalesce(total_amt - balance - noncash, 0::numeric)) AS cap
  FROM samples
)
SELECT label,
  CASE WHEN cash > cap THEN cash * cap / nullif(cash, 0) ELSE cash END = expected AS passed
FROM calculated
UNION ALL
SELECT 'TNT invoice 1264 cash is 10000',
  coalesce((SELECT sum(a.cash_amt) FROM public.invoice_cash_applications_v a
    WHERE a.realm_id = '193514877331929' AND a.invoice_qb_id = '2440'), -1) = 10000
UNION ALL
SELECT 'TNT deal falls by 12500 from 115500',
  coalesce((SELECT collected FROM public.deal_collected_revenue_v
    WHERE deal_id = '98db9203-f72f-40ff-b59a-978348d895e3'), -1) = 103000
UNION ALL
SELECT 'all invoice cash totals respect synced cap', NOT EXISTS (
  SELECT 1 FROM public.invoice_cash_applications_v a
  LEFT JOIN public.quickbooks_invoices i ON i.realm_id = a.realm_id AND i.qb_id = a.invoice_qb_id
  GROUP BY a.realm_id, a.invoice_qb_id, i.total_amt, i.balance
  HAVING sum(a.cash_amt) > greatest(0::numeric, coalesce(i.total_amt - i.balance - sum(a.noncash_amt), 0::numeric)) + 0.00000001
);