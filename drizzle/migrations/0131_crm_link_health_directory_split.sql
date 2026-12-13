
CREATE OR REPLACE FUNCTION public.crm_link_health_directory(p_org uuid, p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_lim int := LEAST(GREATEST(COALESCE(p_limit, 200), 1), 1000);
  v_contacts jsonb; v_dups jsonb;
BEGIN
  IF auth.uid() IS NULL OR p_org IS NULL OR NOT public.is_company_member(auth.uid(), p_org) THEN
    RAISE EXCEPTION 'Not a member of that workspace' USING ERRCODE = '42501';
  END IF;

  WITH u AS (
    SELECT c.id, COALESCE(nullif(c.full_name, ''), nullif(btrim(concat_ws(' ', c.first_name, c.last_name)), ''), c.email) AS name, c.email, c.email_domain_normalized AS d
    FROM public.contacts c
    WHERE c.org_company_id = p_org AND c.crm_company_id IS NULL AND c.email_domain_normalized IS NOT NULL
      AND NOT public.is_freemail_domain(c.email_domain_normalized)
  ), m AS (
    SELECT u.id, x.id AS cid, x.name AS cname FROM u JOIN public.crm_companies x ON x.org_company_id = p_org AND x.domain_normalized = u.d
    UNION
    SELECT u.id, x.id, x.name FROM u JOIN public.crm_companies x ON x.org_company_id = p_org AND x.additional_domains @> ARRAY[u.d]
  ), r AS (
    SELECT u.id AS contact_id, u.name AS contact_name, u.email, u.d AS email_domain,
      jsonb_agg(jsonb_build_object('crm_company_id', m.cid, 'company_name', m.cname) ORDER BY m.cname) AS matching_companies
    FROM u JOIN m ON m.id = u.id GROUP BY u.id, u.name, u.email, u.d
  )
  SELECT jsonb_build_object('total', (SELECT count(*) FROM r), 'rows', COALESCE((SELECT jsonb_agg(to_jsonb(s)) FROM (SELECT * FROM r ORDER BY email_domain, contact_name LIMIT v_lim) s), '[]'::jsonb))
  INTO v_contacts;

  WITH r AS (
    SELECT c.dedupe_domain AS domain, count(*)::int AS company_count,
      (jsonb_agg(jsonb_build_object('crm_company_id', c.id, 'company_name', c.name, 'created_at', c.created_at) ORDER BY c.created_at)) AS companies
    FROM public.crm_companies c
    WHERE c.org_company_id = p_org AND c.dedupe_domain IS NOT NULL
    GROUP BY c.dedupe_domain HAVING count(*) > 1
  )
  SELECT jsonb_build_object('total', (SELECT count(*) FROM r), 'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object('domain', s.domain, 'company_count', s.company_count,
      'companies', (SELECT jsonb_agg(e) FROM (SELECT e FROM jsonb_array_elements(s.companies) e LIMIT 10) q))) FROM (SELECT * FROM r ORDER BY company_count DESC, domain LIMIT v_lim) s), '[]'::jsonb))
  INTO v_dups;

  RETURN jsonb_build_object('contacts_unlinked_with_domain_match', v_contacts, 'companies_sharing_domain', v_dups);
END;
$function$;

CREATE OR REPLACE FUNCTION public.crm_link_health(p_limit integer DEFAULT 200)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_org uuid;
  v_lim int := LEAST(GREATEST(COALESCE(p_limit, 200), 1), 1000);
  v_partners jsonb; v_cp_deals jsonb; v_deals jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501'; END IF;
  v_org := public.get_user_company_id(v_uid);
  IF v_org IS NULL THEN RAISE EXCEPTION 'Caller is not a member of any workspace' USING ERRCODE = '42501'; END IF;

  WITH r AS (
    SELECT cp.id AS partner_id, cc.id AS crm_company_id, cc.name AS company_name, cp.stage,
      (SELECT count(*)::int FROM public.contacts c WHERE c.crm_company_id = cp.crm_company_id AND c.org_company_id = cp.company_id) AS contact_count
    FROM public.channel_partners cp JOIN public.crm_companies cc ON cc.id = cp.crm_company_id
    WHERE cp.company_id = v_org
      AND NOT EXISTS (SELECT 1 FROM public.channel_partner_contacts x JOIN public.contacts c ON c.id = x.contact_id
                      WHERE x.channel_partner_id = cp.id AND x.is_primary AND c.crm_company_id = cp.crm_company_id)
  )
  SELECT jsonb_build_object('total', (SELECT count(*) FROM r), 'rows', COALESCE((SELECT jsonb_agg(to_jsonb(s) || jsonb_build_object('no_contacts', s.contact_count = 0, 'missing_primary_contact', true)) FROM (SELECT * FROM r ORDER BY company_name LIMIT v_lim) s), '[]'::jsonb))
  INTO v_partners;

  WITH r AS (
    SELECT d.id AS deal_id, d.company AS deal_name, d.stage, d.pipeline_id, d.sourced_via, d.channel_partner_id,
      (SELECT pc.name FROM public.channel_partners cp JOIN public.crm_companies pc ON pc.id = cp.crm_company_id WHERE cp.id = d.channel_partner_id) AS channel_partner_name,
      d.referred_by_contact_id,
      (d.channel_partner_id IS NULL) AS channel_partner_missing, (d.referred_by_contact_id IS NULL) AS referred_by_contact_missing, d.created_at
    FROM public.deals d
    WHERE d.company_id = v_org AND d.merged_into IS NULL AND lower(btrim(COALESCE(d.sourced_via, ''))) = 'channel partner'
      AND (d.channel_partner_id IS NULL OR d.referred_by_contact_id IS NULL)
  )
  SELECT jsonb_build_object('total', (SELECT count(*) FROM r), 'rows', COALESCE((SELECT jsonb_agg(to_jsonb(s)) FROM (SELECT * FROM r ORDER BY created_at DESC LIMIT v_lim) s), '[]'::jsonb))
  INTO v_cp_deals;

  WITH r AS (
    SELECT d.id AS deal_id, d.company AS deal_name, d.stage, d.pipeline_id, d.company_url, d.created_at
    FROM public.deals d WHERE d.company_id = v_org AND d.merged_into IS NULL AND d.crm_company_id IS NULL
  )
  SELECT jsonb_build_object('total', (SELECT count(*) FROM r), 'rows', COALESCE((SELECT jsonb_agg(to_jsonb(s)) FROM (SELECT * FROM r ORDER BY created_at DESC LIMIT v_lim) s), '[]'::jsonb))
  INTO v_deals;

  RETURN jsonb_build_object(
    'workspace_id', v_org, 'row_limit', v_lim,
    'channel_partners_missing_primary_contact', v_partners,
    'channel_partner_deals_incomplete', v_cp_deals,
    'deals_without_company', v_deals)
    || public.crm_link_health_directory(v_org, v_lim);
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.crm_link_health_directory(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_link_health_directory(uuid, integer) TO authenticated, service_role;
