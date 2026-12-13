
-- 1. Which company wins when several share a domain
CREATE OR REPLACE FUNCTION public.crm_company_domain_candidates(p_org uuid, p_domain text)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(array_agg(c.id ORDER BY
           (EXISTS (SELECT 1 FROM public.channel_partners cp WHERE cp.crm_company_id = c.id)) DESC,
           (EXISTS (SELECT 1 FROM public.master_lenders ml WHERE ml.crm_company_id = c.id)) DESC,
           ((SELECT count(*) FROM public.contacts ct WHERE ct.crm_company_id = c.id)
            + (SELECT count(*) FROM public.deals d WHERE d.crm_company_id = c.id)) DESC,
           c.created_at, c.id), '{}')
  FROM public.crm_companies c
  WHERE p_org IS NOT NULL AND nullif(btrim(coalesce(p_domain,'')),'') IS NOT NULL
    AND c.id IN (
      SELECT x.id FROM public.crm_companies x WHERE x.org_company_id = p_org AND x.domain_normalized = lower(btrim(p_domain))
      UNION
      SELECT x.id FROM public.crm_companies x WHERE x.org_company_id = p_org
        AND x.additional_domains && ARRAY[lower(btrim(p_domain)), 'www.' || lower(btrim(p_domain))])
$function$;

CREATE OR REPLACE FUNCTION public.crm_company_match_reason(p_company uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM public.channel_partners cp WHERE cp.crm_company_id = p_company)
      THEN 'multiple domain candidates: chose the company linked to a channel partner'
    WHEN EXISTS (SELECT 1 FROM public.master_lenders ml WHERE ml.crm_company_id = p_company)
      THEN 'multiple domain candidates: chose the company linked to a funding source'
    ELSE 'multiple domain candidates: chose the company with the most contacts and deals (oldest on a tie)' END
$function$;

DO $do$
DECLARE v_def text; v_new text;
BEGIN
  v_def := pg_get_functiondef('public.run_contact_company_match(uuid,text,boolean)'::regprocedure);
  v_new := replace(v_def,
    $a$CASE WHEN v_cand_count > 1 AND EXISTS (SELECT 1 FROM public.master_lenders ml WHERE ml.crm_company_id = v_chosen) THEN 'multiple domain candidates: chose the company linked to a funding source' WHEN v_cand_count > 1 THEN 'multiple domain candidates: chose the oldest company'$a$,
    $b$CASE WHEN v_cand_count > 1 THEN public.crm_company_match_reason(v_chosen)$b$);
  IF v_new = v_def THEN RAISE EXCEPTION 'run_contact_company_match: expected reason text not found'; END IF;
  EXECUTE v_new;

  v_def := pg_get_functiondef('public.mcp_create_deal(jsonb,jsonb,jsonb,jsonb,uuid,text,boolean,boolean,jsonb)'::regprocedure);
  v_new := replace(v_def, $a$'dd_months_of_cash'];$a$, $b$'dd_months_of_cash','channel_partner_id'];$b$);
  IF v_new = v_def THEN RAISE EXCEPTION 'mcp_create_deal: expected field list not found'; END IF;
  EXECUTE v_new;
END $do$;

-- 2. Additional domains: clean on save, attach waiting contacts
CREATE OR REPLACE FUNCTION public.tg_crm_companies_normalize_additional_domains()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.additional_domains IS NULL THEN RETURN NEW; END IF;
  NEW.additional_domains := COALESCE((
    SELECT array_agg(d ORDER BY ord) FROM (
      SELECT public.crm_norm_domain(x) AS d, min(o) AS ord
      FROM unnest(NEW.additional_domains) WITH ORDINALITY AS t(x, o)
      WHERE public.crm_norm_domain(x) IS NOT NULL
        AND public.crm_norm_domain(x) IS DISTINCT FROM public.crm_norm_domain(NEW.domain)
      GROUP BY 1) s), '{}');
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_crm_companies_additional_domains_normalized ON public.crm_companies;
CREATE TRIGGER trg_crm_companies_additional_domains_normalized
  BEFORE INSERT OR UPDATE OF additional_domains ON public.crm_companies
  FOR EACH ROW EXECUTE FUNCTION public.tg_crm_companies_normalize_additional_domains();

CREATE OR REPLACE FUNCTION public.tg_companies_autolink_contacts_extra()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_d text;
  v_cid uuid;
BEGIN
  IF NEW.org_company_id IS NULL OR COALESCE(cardinality(NEW.additional_domains), 0) = 0 THEN RETURN NEW; END IF;
  FOR v_d IN
    SELECT DISTINCT x FROM unnest(NEW.additional_domains) x
    WHERE TG_OP = 'INSERT' OR NOT (x = ANY (COALESCE(OLD.additional_domains, '{}')))
  LOOP
    FOR v_cid IN
      SELECT id FROM public.contacts
       WHERE org_company_id = NEW.org_company_id AND crm_company_id IS NULL AND email_domain_normalized = v_d
       LIMIT 500
    LOOP
      PERFORM public.run_contact_company_match(v_cid, 'auto_trigger', false);
    END LOOP;
  END LOOP;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_companies_autolink_contacts_extra ON public.crm_companies;
CREATE TRIGGER trg_companies_autolink_contacts_extra
  AFTER INSERT OR UPDATE OF additional_domains ON public.crm_companies
  FOR EACH ROW EXECUTE FUNCTION public.tg_companies_autolink_contacts_extra();

-- 3. Find an existing company before creating one
CREATE OR REPLACE FUNCTION public.crm_find_existing_company(p_name text, p_domain text DEFAULT NULL, p_website text DEFAULT NULL, p_org uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_org uuid;
  v_dom text;
  v_key text;
  v_id uuid;
  v_on text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501'; END IF;
  IF p_org IS NOT NULL THEN
    IF NOT public.is_company_member(v_uid, p_org) THEN RAISE EXCEPTION 'Not a member of that workspace' USING ERRCODE = '42501'; END IF;
    v_org := p_org;
  ELSE
    v_org := public.get_user_company_id(v_uid);
  END IF;
  IF v_org IS NULL THEN RETURN NULL; END IF;
  v_dom := COALESCE(public.crm_norm_domain(p_domain), public.crm_norm_domain(p_website));
  IF v_dom IS NOT NULL THEN
    v_id := (public.crm_company_domain_candidates(v_org, v_dom))[1];
    v_on := 'domain';
  END IF;
  IF v_id IS NULL THEN
    v_key := public.crm_norm_company_name(p_name);
    IF v_key IS NOT NULL AND length(v_key) >= 2 THEN
      SELECT c.id INTO v_id FROM public.crm_companies c
      WHERE c.org_company_id = v_org AND c.dedupe_name = v_key
      ORDER BY (EXISTS (SELECT 1 FROM public.channel_partners cp WHERE cp.crm_company_id = c.id)) DESC,
               (EXISTS (SELECT 1 FROM public.master_lenders ml WHERE ml.crm_company_id = c.id)) DESC,
               c.created_at, c.id
      LIMIT 1;
      v_on := 'name';
    END IF;
  END IF;
  IF v_id IS NULL THEN RETURN NULL; END IF;
  RETURN (SELECT jsonb_build_object('id', c.id, 'name', c.name, 'domain', c.domain, 'website_url', c.website_url,
            'additional_domains', c.additional_domains, 'hq_city', c.hq_city, 'hq_state', c.hq_state, 'matched_on', v_on)
          FROM public.crm_companies c WHERE c.id = v_id);
END;
$function$;

-- 4. Deals from a channel partner: default the intro person and referring company
CREATE OR REPLACE FUNCTION public.deals_channel_partner_intro_defaults()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_crm uuid;
  v_old_crm uuid;
  v_primary uuid;
  v_auto jsonb := '{}'::jsonb;
  v_all jsonb;
BEGIN
  IF NEW.channel_partner_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.channel_partner_id IS NOT DISTINCT FROM OLD.channel_partner_id THEN RETURN NEW; END IF;
  SELECT crm_company_id INTO v_crm FROM public.channel_partners WHERE id = NEW.channel_partner_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  SELECT cpc.contact_id INTO v_primary
  FROM public.channel_partner_contacts cpc JOIN public.contacts c ON c.id = cpc.contact_id
  WHERE cpc.channel_partner_id = NEW.channel_partner_id AND cpc.is_primary
  ORDER BY cpc.updated_at DESC LIMIT 1;

  -- Switching partners: values that were only pointing at the previous partner follow the new one.
  IF TG_OP = 'UPDATE' AND OLD.channel_partner_id IS NOT NULL THEN
    SELECT crm_company_id INTO v_old_crm FROM public.channel_partners WHERE id = OLD.channel_partner_id;
    IF v_old_crm IS NOT NULL AND v_old_crm IS DISTINCT FROM v_crm THEN
      IF NEW.referred_by_crm_company_id = v_old_crm AND NEW.referred_by_crm_company_id IS NOT DISTINCT FROM OLD.referred_by_crm_company_id THEN
        NEW.referred_by_crm_company_id := NULL;
      END IF;
      IF v_primary IS NOT NULL AND NEW.referred_by_contact_id IS NOT NULL
         AND NEW.referred_by_contact_id IS NOT DISTINCT FROM OLD.referred_by_contact_id
         AND EXISTS (SELECT 1 FROM public.contacts c WHERE c.id = NEW.referred_by_contact_id AND c.crm_company_id = v_old_crm) THEN
        NEW.referred_by_contact_id := NULL;
      END IF;
    END IF;
  END IF;

  IF NEW.referred_by_contact_id IS NULL AND v_primary IS NOT NULL THEN
    NEW.referred_by_contact_id := v_primary;
    v_auto := v_auto || jsonb_build_object('referred_by_contact_id', 'defaulted to the channel partner''s primary contact');
  END IF;
  IF NEW.referred_by_crm_company_id IS NULL THEN
    NEW.referred_by_crm_company_id := v_crm;
    v_auto := v_auto || jsonb_build_object('referred_by_crm_company_id', 'defaulted to the channel partner''s company');
  END IF;
  IF v_auto <> '{}'::jsonb THEN
    v_all := COALESCE(nullif(current_setting('app.deal_auto_links', true), '')::jsonb, '{}'::jsonb);
    PERFORM set_config('app.deal_auto_links',
      (v_all || jsonb_build_object(NEW.id::text, COALESCE(v_all -> NEW.id::text, '{}'::jsonb) || v_auto))::text, true);
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_zz_deal_partner_intro_defaults ON public.deals;
CREATE TRIGGER trg_zz_deal_partner_intro_defaults
  BEFORE INSERT OR UPDATE OF channel_partner_id ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.deals_channel_partner_intro_defaults();

-- Audit of the link fields (every change on update; automatic fills on insert)
CREATE OR REPLACE FUNCTION public.deals_audit_link_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_actor uuid := COALESCE(auth.uid(), NEW.user_id);
  v_all jsonb := COALESCE(nullif(current_setting('app.deal_auto_links', true), '')::jsonb, '{}'::jsonb);
  v_auto jsonb := COALESCE(v_all -> NEW.id::text, '{}'::jsonb);
  v_new jsonb := to_jsonb(NEW);
  v_old jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['sourced_via','channel_partner_id','referred_by_contact_id','referral_source_contact_id','referred_by_crm_company_id','crm_company_id'] LOOP
    IF (TG_OP = 'UPDATE' AND (v_old -> f) IS DISTINCT FROM (v_new -> f))
       OR (TG_OP = 'INSERT' AND v_auto ? f) THEN
      INSERT INTO public.deal_audit_log (deal_id, user_id, action_type, entity_type, entity_id, entity_name, metadata, source)
      VALUES (NEW.id, v_actor, 'field_change', 'deal', NEW.id::text, f,
        jsonb_build_object('field', f, 'old', v_old -> f, 'new', v_new -> f, 'automated', v_auto ? f)
          || CASE WHEN v_auto ? f THEN jsonb_build_object('reason', v_auto ->> f) ELSE '{}'::jsonb END,
        CASE WHEN v_auto ? f THEN 'auto_link' ELSE NULL END);
    END IF;
  END LOOP;
  IF v_all ? NEW.id::text THEN
    PERFORM set_config('app.deal_auto_links', (v_all - NEW.id::text)::text, true);
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_deals_audit_link_fields ON public.deals;
CREATE TRIGGER trg_deals_audit_link_fields
  AFTER INSERT OR UPDATE ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.deals_audit_link_fields();

-- Link a deal that has no client company to one (recorded as an automatic link)
CREATE OR REPLACE FUNCTION public.crm_auto_link_deal_company(p_deal_id uuid, p_crm_company_id uuid, p_reason text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_deal public.deals;
  v_all jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_deal FROM public.deals WHERE id = p_deal_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Deal not found or you do not have access' USING ERRCODE = '42501'; END IF;
  IF v_deal.crm_company_id IS NOT NULL THEN
    RETURN jsonb_build_object('linked', false, 'crm_company_id', v_deal.crm_company_id, 'reason', 'deal already has a company');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.crm_companies c WHERE c.id = p_crm_company_id
                 AND (v_deal.company_id IS NULL OR c.org_company_id = v_deal.company_id)) THEN
    RAISE EXCEPTION 'Company not found in this deal''s workspace' USING ERRCODE = '42501';
  END IF;
  v_all := COALESCE(nullif(current_setting('app.deal_auto_links', true), '')::jsonb, '{}'::jsonb);
  PERFORM set_config('app.deal_auto_links',
    (v_all || jsonb_build_object(p_deal_id::text, jsonb_build_object('crm_company_id', COALESCE(nullif(btrim(p_reason), ''), 'client company matched or created from the deal name'))))::text, true);
  UPDATE public.deals SET crm_company_id = p_crm_company_id WHERE id = p_deal_id AND crm_company_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'You do not have permission to update this deal' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('linked', true, 'crm_company_id', p_crm_company_id);
END;
$function$;

-- 5. Read-only link health report for the caller's workspace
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
  v_partners jsonb; v_cp_deals jsonb; v_deals jsonb; v_contacts jsonb; v_dups jsonb;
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
      pc.name AS channel_partner_name, d.referred_by_contact_id,
      (d.channel_partner_id IS NULL) AS channel_partner_missing, (d.referred_by_contact_id IS NULL) AS referred_by_contact_missing, d.created_at
    FROM public.deals d
    LEFT JOIN public.channel_partners cp ON cp.id = d.channel_partner_id
    LEFT JOIN public.crm_companies pc ON pc.id = cp.crm_company_id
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

  WITH u AS (
    SELECT c.id, COALESCE(nullif(c.full_name, ''), nullif(btrim(concat_ws(' ', c.first_name, c.last_name)), ''), c.email) AS name, c.email, c.email_domain_normalized AS d
    FROM public.contacts c
    WHERE c.org_company_id = v_org AND c.crm_company_id IS NULL AND c.email_domain_normalized IS NOT NULL
      AND NOT public.is_freemail_domain(c.email_domain_normalized)
  ), m AS (
    SELECT u.id, x.id AS cid, x.name AS cname FROM u JOIN public.crm_companies x ON x.org_company_id = v_org AND x.domain_normalized = u.d
    UNION
    SELECT u.id, x.id, x.name FROM u JOIN public.crm_companies x ON x.org_company_id = v_org AND x.additional_domains @> ARRAY[u.d]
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
    WHERE c.org_company_id = v_org AND c.dedupe_domain IS NOT NULL
    GROUP BY c.dedupe_domain HAVING count(*) > 1
  )
  SELECT jsonb_build_object('total', (SELECT count(*) FROM r), 'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object('domain', s.domain, 'company_count', s.company_count,
      'companies', (SELECT jsonb_agg(e) FROM (SELECT e FROM jsonb_array_elements(s.companies) e LIMIT 10) q))) FROM (SELECT * FROM r ORDER BY company_count DESC, domain LIMIT v_lim) s), '[]'::jsonb))
  INTO v_dups;

  RETURN jsonb_build_object(
    'workspace_id', v_org, 'row_limit', v_lim,
    'channel_partners_missing_primary_contact', v_partners,
    'channel_partner_deals_incomplete', v_cp_deals,
    'deals_without_company', v_deals,
    'contacts_unlinked_with_domain_match', v_contacts,
    'companies_sharing_domain', v_dups);
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.crm_company_match_reason(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.tg_crm_companies_normalize_additional_domains() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.tg_companies_autolink_contacts_extra() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.deals_channel_partner_intro_defaults() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.deals_audit_link_fields() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.crm_find_existing_company(text, text, text, uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.crm_auto_link_deal_company(uuid, uuid, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.crm_link_health(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_company_match_reason(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.crm_company_domain_candidates(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.crm_find_existing_company(text, text, text, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.crm_auto_link_deal_company(uuid, uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.crm_link_health(integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.crm_norm_domain(text), public.crm_norm_company_name(text), public.is_freemail_domain(text) TO authenticated, service_role;
