CREATE FUNCTION public.mcp_write_insights_page(_company_id uuid,_target text,_key text,_value jsonb,_expected jsonb,_dry_run boolean DEFAULT true,_confirm boolean DEFAULT false,_revert_id uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE oldv jsonb;aid uuid;prior public.insights_dashboard_changes;pt text;k jsonb;BEGIN
IF auth.uid() IS NULL OR _company_id<>'44556c46-9127-4b12-b14e-d6fee784afcf' OR NOT public.is_company_member(auth.uid(),_company_id) OR lower(coalesce(auth.jwt()->>'email',''))<>'jturner@5thline.co' THEN RAISE EXCEPTION 'James and 5th Line membership required';END IF;
IF _dry_run IS NOT TRUE AND _confirm IS NOT TRUE THEN RAISE EXCEPTION 'Explicit confirmation required';END IF;
PERFORM pg_advisory_xact_lock(hashtextextended(_company_id::text||':insights-report',0));
IF _revert_id IS NOT NULL THEN SELECT * INTO prior FROM public.insights_dashboard_changes WHERE company_id=_company_id AND id=_revert_id AND target=_target||':'||_key;IF NOT FOUND THEN RAISE EXCEPTION 'Revert target mismatch';END IF;_value:=prior.old_value;_expected:=prior.new_value;END IF;
IF _target='agenda' THEN
IF _key !~ '^20[0-9]{2}-(0[1-9]|1[0-2]|Q[1-4])$' THEN RAISE EXCEPTION 'Invalid agenda period';END IF;pt:=CASE WHEN _key LIKE '%Q%' THEN 'quarter' ELSE 'month' END;
SELECT content_json INTO oldv FROM public.insights_agenda WHERE company_id=_company_id AND period_type=pt AND period_key=_key FOR UPDATE;
IF _value IS NOT NULL AND _value<>'null'::jsonb AND (jsonb_typeof(_value)<>'object' OR octet_length(_value::text)>1000000) THEN RAISE EXCEPTION 'Agenda must be a bounded editor JSON document';END IF;
ELSIF _target='grid' THEN
IF length(_key) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid dashboard grid ID';END IF;
SELECT layout INTO oldv FROM public.dashboard_grid_layouts WHERE company_id=_company_id AND dashboard_id=_key FOR UPDATE;
IF _value IS NOT NULL AND _value<>'null'::jsonb THEN
IF jsonb_typeof(_value)<>'array' OR jsonb_array_length(_value)>200 THEN RAISE EXCEPTION 'Grid layout requires an array';END IF;
FOR k IN SELECT * FROM jsonb_array_elements(_value) LOOP IF coalesce(k->>'i','')='' OR jsonb_typeof(k->'x')<>'number' OR jsonb_typeof(k->'y')<>'number' OR jsonb_typeof(k->'w')<>'number' OR jsonb_typeof(k->'h')<>'number' OR (k->>'x')::numeric<0 OR (k->>'y')::numeric<0 OR (k->>'w')::numeric NOT BETWEEN 1 AND 12 OR (k->>'h')::numeric NOT BETWEEN 1 AND 100 OR (k->>'x')::numeric+(k->>'w')::numeric>12 THEN RAISE EXCEPTION 'Invalid grid position or size';END IF;END LOOP;
END IF;
ELSE RAISE EXCEPTION 'Unsupported page target; accounting actuals are read-only';END IF;
IF coalesce(oldv,'null') IS DISTINCT FROM coalesce(_expected,'null') THEN RAISE EXCEPTION 'Data changed since preview';END IF;
IF _dry_run THEN RETURN jsonb_build_object('dry_run',true,'before',oldv,'after',_value);END IF;
IF _target='agenda' THEN
IF _value IS NULL OR _value='null'::jsonb THEN DELETE FROM public.insights_agenda WHERE company_id=_company_id AND period_type=pt AND period_key=_key;
ELSE INSERT INTO public.insights_agenda(company_id,user_id,period_type,period_key,content_json) VALUES(_company_id,auth.uid(),pt,_key,_value) ON CONFLICT(company_id,period_type,period_key) DO UPDATE SET content_json=excluded.content_json,updated_at=now();END IF;
ELSE
IF _value IS NULL OR _value='null'::jsonb THEN DELETE FROM public.dashboard_grid_layouts WHERE company_id=_company_id AND dashboard_id=_key;
ELSE PERFORM public.save_dashboard_grid_layout(_company_id,_key,_value);END IF;END IF;
INSERT INTO public.insights_dashboard_changes(company_id,actor_id,actor_email,tab_id,target,old_value,new_value,reverted_change_id) VALUES(_company_id,auth.uid(),auth.jwt()->>'email','jt',_target||':'||_key,oldv,_value,_revert_id) RETURNING id INTO aid;
RETURN jsonb_build_object('saved',true,'change_id',aid,'before',oldv,'after',_value);END $$;
REVOKE ALL ON FUNCTION public.mcp_write_insights_page(uuid,text,text,jsonb,jsonb,boolean,boolean,uuid) FROM PUBLIC,anon;GRANT EXECUTE ON FUNCTION public.mcp_write_insights_page(uuid,text,text,jsonb,jsonb,boolean,boolean,uuid) TO authenticated;
DO $patch$ DECLARE d text;BEGIN
SELECT pg_get_functiondef('public.mcp_manage_insights_report(uuid,text,text,text,jsonb,jsonb,boolean,boolean,text,uuid)'::regprocedure) INTO d;
d:=replace(d,'coalesce(source_id,'''') ~ ''^(ba-|da-)''', 'source_id = ANY(ARRAY[''ba-website-users'',''ba-seo-clicks'',''ba-seo-impressions'',''ba-linkedin-impressions'',''ba-linkedin-interactions'',''ba-ai-search-readiness-score'',''ba-market-awareness-score'',''da-deals-on-board-count'',''da-deals-on-board-dollars'',''da-proposals-issued-count'',''da-proposals-issued-dollars'',''da-debt-deals-signed-count'',''da-debt-deals-signed-dollars'',''da-terms-issued-count'',''da-terms-issued-dollars'',''da-terms-signed-count'',''da-terms-signed-dollars'',''da-deals-closed-count'',''da-deals-closed-dollars''])');
d:=replace(d,'IF NOT _dry_run AND NOT _confirm THEN','IF _dry_run IS NOT TRUE AND _confirm IS NOT TRUE THEN');EXECUTE d;
SELECT pg_get_functiondef('public.mcp_manage_insights_formula(uuid,uuid,jsonb,jsonb,boolean,boolean,uuid)'::regprocedure) INTO d;d:=replace(d,'IF NOT _dry_run AND NOT _confirm THEN','IF _dry_run IS NOT TRUE AND _confirm IS NOT TRUE THEN');EXECUTE d;
SELECT pg_get_functiondef('public.mcp_write_insights_report(uuid,text,text,text,jsonb,jsonb,boolean,boolean,uuid)'::regprocedure) INTO d;
d:=replace(d,'IF NOT _dry_run AND NOT _confirm THEN','IF _dry_run IS NOT TRUE AND _confirm IS NOT TRUE THEN');
d:=replace(d,'note_key:=substr(_target,6);', E'note_key:=substr(_target,6);\nck:=''qir:qir:''||ck||'':''||_period_key;');EXECUTE d;END $patch$;