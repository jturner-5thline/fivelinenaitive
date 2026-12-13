CREATE OR REPLACE FUNCTION public.deals_referral_company_defaults() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE v_crm uuid; v_all jsonb;
BEGIN
  IF NEW.referred_by_crm_company_id IS NOT NULL AND (TG_OP='INSERT' OR NEW.referred_by_crm_company_id IS DISTINCT FROM OLD.referred_by_crm_company_id) THEN
    IF NOT EXISTS(SELECT 1 FROM public.crm_companies cc WHERE cc.id=NEW.referred_by_crm_company_id AND cc.org_company_id=NEW.company_id) THEN
      RAISE EXCEPTION 'Referring company not found in this deal''s workspace' USING ERRCODE='42501';
    END IF;
  END IF;
  IF NEW.referred_by_contact_id IS NOT NULL AND NEW.referred_by_crm_company_id IS NULL AND (TG_OP='INSERT' OR NEW.referred_by_contact_id IS DISTINCT FROM OLD.referred_by_contact_id) THEN
    SELECT c.crm_company_id INTO v_crm FROM public.contacts c JOIN public.crm_companies cc ON cc.id=c.crm_company_id AND cc.org_company_id=NEW.company_id WHERE c.id=NEW.referred_by_contact_id AND c.org_company_id=NEW.company_id;
    IF v_crm IS NOT NULL THEN
      NEW.referred_by_crm_company_id:=v_crm;
      v_all:=COALESCE(nullif(current_setting('app.deal_auto_links',true),'')::jsonb,'{}'::jsonb);
      PERFORM set_config('app.deal_auto_links',(v_all || jsonb_build_object(NEW.id::text,COALESCE(v_all->NEW.id::text,'{}'::jsonb)||jsonb_build_object('referred_by_crm_company_id','defaulted to the intro contact''s company')))::text,true);
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.deals_referral_company_defaults() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.deals_referral_company_defaults() TO authenticated, service_role;
CREATE TRIGGER trg_zy_deal_referral_company_defaults BEFORE INSERT OR UPDATE OF referred_by_contact_id, referred_by_crm_company_id ON public.deals FOR EACH ROW EXECUTE FUNCTION public.deals_referral_company_defaults();
DO $$ DECLARE v_def text; BEGIN
 SELECT pg_get_functiondef('public.deals_audit_link_fields()'::regprocedure) INTO v_def;
 IF position('(TG_OP = ''INSERT'' AND v_auto ? f)' IN v_def)=0 THEN RAISE EXCEPTION 'Audit function changed'; END IF;
 v_def:=replace(v_def,'(TG_OP = ''INSERT'' AND v_auto ? f)','(TG_OP = ''INSERT'' AND (v_auto ? f OR (f = ''referred_by_crm_company_id'' AND NEW.referred_by_crm_company_id IS NOT NULL)))');
 EXECUTE v_def;
END $$;
DO $$ DECLARE v_def text; BEGIN
 SELECT pg_get_functiondef('public.crm_link_health(integer)'::regprocedure) INTO v_def;
 IF position('v_partners jsonb; v_cp_deals jsonb; v_deals jsonb;' IN v_def)=0 THEN RAISE EXCEPTION 'Health function changed'; END IF;
 v_def:=replace(v_def,'v_partners jsonb; v_cp_deals jsonb; v_deals jsonb;','v_partners jsonb; v_cp_deals jsonb; v_deals jsonb; v_referral_deals jsonb;');
 v_def:=replace(v_def,'  RETURN jsonb_build_object(',E'  WITH r AS (\n    SELECT d.id AS deal_id, d.company AS deal_name, d.stage, d.pipeline_id, d.referred_by_contact_id,\n      concat_ws('' '', c.first_name, c.last_name) AS contact_name, c.crm_company_id AS contact_company_id, cc.name AS contact_company_name, d.created_at\n    FROM public.deals d LEFT JOIN public.contacts c ON c.id=d.referred_by_contact_id AND c.org_company_id=v_org\n    LEFT JOIN public.crm_companies cc ON cc.id=c.crm_company_id AND cc.org_company_id=v_org\n    WHERE d.company_id=v_org AND d.merged_into IS NULL AND d.referred_by_contact_id IS NOT NULL AND d.referred_by_crm_company_id IS NULL\n  )\n  SELECT jsonb_build_object(''total'', (SELECT count(*) FROM r), ''rows'', COALESCE((SELECT jsonb_agg(to_jsonb(s)) FROM (SELECT * FROM r ORDER BY created_at DESC LIMIT v_lim) s), ''[]''::jsonb)) INTO v_referral_deals;\n  RETURN jsonb_build_object(');
 v_def:=replace(v_def,'''deals_without_company'', v_deals)', '''deals_without_company'', v_deals, ''deals_missing_referring_company'', v_referral_deals)');
 EXECUTE v_def;
END $$;