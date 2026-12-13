-- Every fixture and queued side effect rolls back, including successful assertions.
DO $$
DECLARE
  v_org uuid := '44556c46-9127-4b12-b14e-d6fee784afcf';
  v_user uuid := 'a6b48ccd-0f2a-4018-886e-241287208ea0';
  v_contact uuid; v_company uuid; v_other uuid; v_deal uuid := gen_random_uuid();
  v_result uuid; v_health jsonb;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', v_user::text, true);
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub',v_user,'role','authenticated')::text,true);
    PERFORM set_config('app.crm_company_merge','on',true);
    SELECT c.id, c.crm_company_id INTO STRICT v_contact, v_company
      FROM public.contacts c JOIN public.crm_companies cc ON cc.id=c.crm_company_id
      WHERE c.org_company_id=v_org AND cc.org_company_id=v_org LIMIT 1;
    SELECT id INTO STRICT v_other FROM public.crm_companies WHERE org_company_id IS DISTINCT FROM v_org LIMIT 1;
    PERFORM set_config('role','authenticated',true);
    INSERT INTO public.deals(id, company, company_id, user_id, referred_by_contact_id, sourced_via)
      VALUES(v_deal,'test referral company rollback',v_org,v_user,v_contact,'Referral');
    SELECT referred_by_crm_company_id INTO v_result FROM public.deals WHERE id=v_deal;
    IF v_result IS DISTINCT FROM v_company THEN RAISE EXCEPTION 'Insert did not default contact company'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.deal_audit_log WHERE deal_id=v_deal AND entity_name='referred_by_crm_company_id' AND metadata->>'automated'='true') THEN
      RAISE EXCEPTION 'Automatic insert missing audit';
    END IF;
    UPDATE public.deals SET referred_by_crm_company_id=NULL WHERE id=v_deal;
    SELECT referred_by_crm_company_id INTO v_result FROM public.deals WHERE id=v_deal;
    IF v_result IS NOT NULL THEN RAISE EXCEPTION 'Explicit clear was overwritten'; END IF;
    v_health:=public.crm_link_health(1000);
    IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_health->'deals_missing_referring_company'->'rows') r WHERE r->>'deal_id'=v_deal::text) THEN
      RAISE EXCEPTION 'Health check omitted missing referring company';
    END IF;
    UPDATE public.deals SET referred_by_contact_id=NULL WHERE id=v_deal;
    UPDATE public.deals SET referred_by_contact_id=v_contact WHERE id=v_deal;
    SELECT referred_by_crm_company_id INTO v_result FROM public.deals WHERE id=v_deal;
    IF v_result IS DISTINCT FROM v_company THEN RAISE EXCEPTION 'Update did not default contact company'; END IF;
    BEGIN
      UPDATE public.deals SET referred_by_crm_company_id=v_other WHERE id=v_deal;
      RAISE EXCEPTION 'Cross-workspace company accepted';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    UPDATE public.deals SET referred_by_contact_id=NULL, referred_by_crm_company_id=v_company WHERE id=v_deal;
    UPDATE public.deals SET referred_by_contact_id=v_contact WHERE id=v_deal;
    SELECT referred_by_crm_company_id INTO v_result FROM public.deals WHERE id=v_deal;
    IF v_result IS DISTINCT FROM v_company THEN RAISE EXCEPTION 'Explicit company changed'; END IF;
    PERFORM set_config('request.jwt.claim.sub','',true);
    PERFORM set_config('request.jwt.claims','{}',true);
    BEGIN
      PERFORM public.crm_link_health(10);
      RAISE EXCEPTION 'Unauthenticated health check accepted';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    RAISE EXCEPTION USING ERRCODE='ZX001', MESSAGE='all referral-company assertions passed';
  EXCEPTION WHEN SQLSTATE 'ZX001' THEN
    RAISE NOTICE 'PASS: insert/update defaults, explicit override/clear, audit, health inclusion, workspace validation and unauthenticated denial; all fixtures rolled back';
  END;
END $$;