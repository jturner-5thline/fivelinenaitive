insert into public.feature_flags (name, description, status)
select 'collected_revenue_per_hour', 'Collected (cash) revenue per deal hour - alt. method', 'staging'::public.feature_status
where not exists (select 1 from public.feature_flags where name = 'collected_revenue_per_hour');

create or replace view public.invoice_cash_applications_v with (security_invoker = true) as
with lines as (
  select p.realm_id, p.qb_id as payment_id, p.txn_date as paid_date,
         greatest(coalesce(p.total_amt,0),0) as pay_total,
         lt->>'TxnId' as invoice_qb_id, (l->>'Amount')::numeric as applied
  from public.quickbooks_payments p
  cross join lateral jsonb_array_elements(coalesce(p.metadata->'Line','[]'::jsonb)) l
  cross join lateral jsonb_array_elements(coalesce(l->'LinkedTxn','[]'::jsonb)) lt
  where lt->>'TxnType' = 'Invoice'
), tot as (
  select realm_id, payment_id, sum(applied) as applied_total from lines group by 1,2
)
select l.realm_id, l.payment_id, l.paid_date, l.invoice_qb_id,
  l.applied * least(1, l.pay_total / nullif(t.applied_total,0)) as cash_amt,
  l.applied - l.applied * least(1, l.pay_total / nullif(t.applied_total,0)) as noncash_amt
from lines l join tot t using (realm_id, payment_id);

create or replace view public.deal_collected_revenue_v with (security_invoker = true) as
select lk.deal_id,
  count(*) as invoice_count,
  sum(i.total_amt) as invoiced,
  sum(coalesce(a.cash,0)) as collected,
  sum(coalesce(a.noncash,0)) as written_off_or_credited,
  sum(i.balance) as outstanding,
  sum(case when i.balance > 0 and i.due_date < current_date then i.balance else 0 end) as overdue,
  sum(case when i.balance > 0 and coalesce(i.email_status,'') <> 'EmailSent' then i.balance else 0 end) as outstanding_not_sent,
  max(a.last_paid) as last_payment_date
from public.invoice_deal_links lk
join public.quickbooks_invoices i on i.realm_id = lk.realm_id and i.qb_id = lk.qb_invoice_id
left join (
  select realm_id, invoice_qb_id, sum(cash_amt) as cash, sum(noncash_amt) as noncash, max(paid_date) as last_paid
  from public.invoice_cash_applications_v group by 1,2
) a on a.realm_id = i.realm_id and a.invoice_qb_id = i.qb_id
where lk.status = 'confirmed' and lk.deal_id is not null
group by lk.deal_id;

revoke all on public.invoice_cash_applications_v, public.deal_collected_revenue_v from public, anon;
grant select on public.invoice_cash_applications_v, public.deal_collected_revenue_v to authenticated, service_role;

comment on view public.invoice_cash_applications_v is 'Read-only. Cash vs non-cash amount each QuickBooks payment applied to each invoice. Zero-dollar payments applied against journal entries count as non-cash.';
comment on view public.deal_collected_revenue_v is 'Read-only. Collected, written-off and outstanding amounts per deal over confirmed invoice_deal_links. quickbooks_invoices is unique on (realm_id, qb_id), so no dedupe is needed.';