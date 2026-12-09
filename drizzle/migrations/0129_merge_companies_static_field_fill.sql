-- Replace the run-time assembled UPDATE in merge_companies with a static one (security finding:
-- SECURITY DEFINER function must not EXECUTE SQL built at run time). Behaviour is unchanged:
-- the kept company's empty fields are filled from v_fill; every other column keeps its value.
-- Columns added to crm_companies later must be added to the static list below to be filled by a merge.
DO $mig$
DECLARE
  v_def text := pg_get_functiondef('public.merge_companies(uuid, uuid[], boolean, boolean, text, text)'::regprocedure);
  v_start int; v_using int; v_end int; v_new text;
  v_static text := $r$IF v_fill <> '{}'::jsonb THEN
    UPDATE public.crm_companies c SET
      (domain, logo_url, company_type, status, owner_user_id, industry, sub_industry, employee_count, employee_range,
       annual_revenue, revenue_band, hq_city, hq_state, hq_country, hq_postal_code, regions_served, customer_tier, segment,
       lifecycle_stage, arr, mrr, total_contract_value, recent_deal_amount, recent_deal_close_date, contract_start_date,
       contract_end_date, renewal_date, key_products, description, linkedin_url, twitter_url, phone, main_contact_email,
       last_activity_date, next_activity_date, hubspot_company_id, external_ids, source_system, custom_fields,
       address, hq_address, year_founded, financing_status, website_url)
      = (SELECT r.domain, r.logo_url, r.company_type, r.status, r.owner_user_id, r.industry, r.sub_industry, r.employee_count, r.employee_range,
       r.annual_revenue, r.revenue_band, r.hq_city, r.hq_state, r.hq_country, r.hq_postal_code, r.regions_served, r.customer_tier, r.segment,
       r.lifecycle_stage, r.arr, r.mrr, r.total_contract_value, r.recent_deal_amount, r.recent_deal_close_date, r.contract_start_date,
       r.contract_end_date, r.renewal_date, r.key_products, r.description, r.linkedin_url, r.twitter_url, r.phone, r.main_contact_email,
       r.last_activity_date, r.next_activity_date, r.hubspot_company_id, r.external_ids, r.source_system, r.custom_fields,
       r.address, r.hq_address, r.year_founded, r.financing_status, r.website_url
         FROM jsonb_populate_record(c, v_fill) r)
    WHERE c.id = v_keep;
  END IF;$r$;
BEGIN
  v_start := strpos(v_def, 'IF v_fill <> ''{}''::jsonb THEN');
  v_using := strpos(v_def, 'USING v_fill, v_keep;');
  IF v_start = 0 OR v_using = 0 OR v_using < v_start
     OR strpos(substr(v_def, v_start, v_using - v_start), 'EXECUTE format(') = 0 THEN
    RAISE EXCEPTION 'merge_companies: dynamic field-fill block not found as expected';
  END IF;
  v_end := v_using + strpos(substr(v_def, v_using), 'END IF;') - 1 + length('END IF;');
  v_new := substr(v_def, 1, v_start - 1) || v_static || substr(v_def, v_end);
  IF v_new ~ '\mEXECUTE\M' THEN
    RAISE EXCEPTION 'merge_companies: dynamic SQL still present after rewrite';
  END IF;
  EXECUTE v_new;
END
$mig$;