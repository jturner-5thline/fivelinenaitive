CREATE OR REPLACE FUNCTION public.mcp_manage_insights_report(_company_id uuid,_tab text,_period text,_action text,_value jsonb DEFAULT NULL,_expected jsonb DEFAULT NULL,_dry_run boolean DEFAULT true,_confirm boolean DEFAULT false,_tile text DEFAULT NULL,_revert_id uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE rk text;ck text;cfg jsonb;report jsonb;draft public.insights_report_drafts;oldv jsonb;aid uuid;k jsonb;source_id text;prior public.insights_dashboard_changes;afterv jsonb;before_state jsonb;after_state jsonb;target_key text;is_draft boolean; BEGIN
IF auth.uid() IS NULL OR _company_id IS DISTINCT FROM '44556c46-9127-4b12-b14e-d6fee784afcf'::uuid OR NOT public.is_company_member(auth.uid(),_company_id) THEN RAISE EXCEPTION 'Forbidden: 5th Line membership required'; END IF;
IF _tab IS NULL OR _period IS NULL OR _tab !~ '^(jt|jm|sw|custom-[a-z0-9-]{1,60})$' OR _period !~ '^(monthly:[a-z]+-20[0-9]{2}|quarterly:q[1-4]-20[0-9]{2}|custom:20[0-9]{2}-[0-9]{2}-[0-9]{2}\.\.20[0-9]{2}-[0-9]{2}-[0-9]{2})$' THEN RAISE EXCEPTION 'Invalid report target'; END IF;
IF _dry_run IS NOT TRUE AND _confirm IS NOT TRUE THEN RAISE EXCEPTION 'Explicit confirmation required'; END IF;
IF coalesce(auth.jwt()->>'client_id','')<>'' AND lower(coalesce(auth.jwt()->>'email',''))<>'jturner@5thline.co' THEN RAISE EXCEPTION 'Claude Insights changes require James Turner OAuth connection'; END IF;
PERFORM pg_advisory_xact_lock(hashtextextended(_company_id::text||':insights-report',0));
rk:=CASE _tab WHEN 'jt' THEN 'report-1' WHEN 'jm' THEN 'report-2' WHEN 'sw' THEN 'report-3' ELSE _tab END;ck:='qir:'||rk||':'||_period;
SELECT coalesce(fpa_dashboard_config,'{}') INTO cfg FROM public.company_settings WHERE company_id=_company_id FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'Workspace settings not found'; END IF;report:=cfg->ck;
IF _action<>'lock' AND EXISTS(SELECT 1 FROM public.insights_report_submissions WHERE company_id=_company_id AND report_key=rk AND period_key=_period AND status='submitted') THEN RAISE EXCEPTION 'Submitted report is locked'; END IF;
SELECT * INTO draft FROM public.insights_report_drafts WHERE company_id=_company_id AND report_key=ck FOR UPDATE;
is_draft:=_action IN ('draft','finalize','discard');target_key:=_action||CASE WHEN _action='override' THEN ':'||coalesce(_tile,'') ELSE '' END;
before_state:=jsonb_build_object('state_version','draft-v1','saved_report',report,'draft',CASE WHEN draft.content IS NOT NULL THEN jsonb_build_object('content',draft.content,'base_content',draft.base_content) ELSE NULL END);
IF _revert_id IS NOT NULL THEN
SELECT * INTO prior FROM public.insights_dashboard_changes WHERE id=_revert_id AND company_id=_company_id AND tab_id=_tab AND period_key=_period AND target=target_key;
IF NOT FOUND THEN RAISE EXCEPTION 'Revert target mismatch'; END IF;
IF is_draft THEN
IF prior.old_value->>'state_version' IS DISTINCT FROM 'draft-v1' OR prior.new_value->>'state_version' IS DISTINCT FROM 'draft-v1' THEN RAISE EXCEPTION 'Legacy draft audit lacks a complete reversible snapshot'; END IF;
IF before_state IS DISTINCT FROM prior.new_value THEN RAISE EXCEPTION 'Data changed since preview; reread before reverting'; END IF;
after_state:=prior.old_value;
IF after_state->'saved_report'<>'null'::jsonb THEN PERFORM public.insights_validate_report(after_state->'saved_report',coalesce(report,'{}')); END IF;
IF after_state->'draft'<>'null'::jsonb THEN PERFORM public.insights_validate_report(after_state->'draft'->'content',coalesce(nullif(after_state->'saved_report','null'),'{}')); END IF;
oldv:=before_state;afterv:=after_state;
ELSE _value:=prior.old_value;_expected:=prior.new_value; END IF;
END IF;
IF is_draft AND _revert_id IS NULL THEN
oldv:=draft.content;
IF _action='draft' THEN
IF _value IS NULL OR jsonb_typeof(_value) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Draft content must be an object'; END IF;
PERFORM public.insights_validate_report(_value,coalesce(draft.content,report,'{}'));
PERFORM public.insights_validate_report(_value,coalesce(report,'{}'));
afterv:=_value;after_state:=jsonb_set(before_state,'{draft}',jsonb_build_object('content',_value,'base_content',CASE WHEN draft.content IS NULL THEN report ELSE draft.base_content END));
ELSE
IF oldv IS NULL THEN RAISE EXCEPTION 'No draft exists'; END IF;
IF _action='finalize' THEN
IF draft.base_content IS DISTINCT FROM report THEN RAISE EXCEPTION 'Saved report changed since draft began; reread before finalizing'; END IF;
PERFORM public.insights_validate_report(draft.content,coalesce(report,'{}'));
after_state:=jsonb_set(before_state,'{saved_report}',draft.content);
ELSE after_state:=before_state; END IF;
afterv:=NULL;after_state:=jsonb_set(after_state,'{draft}','null');
END IF;
ELSIF _action='override' THEN
SELECT jsonb_build_object('value',value,'reason',reason) INTO oldv FROM public.insights_metric_overrides WHERE company_id=_company_id AND report_key=ck AND tile_id=_tile FOR UPDATE;
SELECT x INTO k FROM jsonb_array_elements(coalesce(report->'kpis','[]')||coalesce(report->'narrativeKpis','[]')) x WHERE x->>'id'=_tile;source_id:=k->'templateConfig'->>'metricSourceId';
IF k IS NULL OR coalesce(k->>'template','')<>'' OR coalesce(k->'templateConfig'->>'customMetricId','')<>'' OR coalesce(k->'templateConfig'->>'sourceArea','') ~* '(quickbooks|qbo|harvest)' OR NOT (coalesce(source_id,'') = ANY(ARRAY['ba-website-users','ba-seo-clicks','ba-seo-impressions','ba-linkedin-impressions','ba-linkedin-interactions','ba-ai-search-readiness-score','ba-market-awareness-score','finserv-active-client-count','finserv-total-mrr','da-deals-on-board-count','da-deals-on-board-dollars','da-proposals-issued-count','da-proposals-issued-dollars','da-debt-deals-signed-count','da-debt-deals-signed-dollars','da-terms-issued-count','da-terms-issued-dollars','da-terms-signed-count','da-terms-signed-dollars','da-deals-closed-count','da-deals-closed-dollars'])) THEN RAISE EXCEPTION 'QuickBooks/Harvest-sourced or unknown-lineage figures cannot be overridden, including on revert'; END IF;
IF _value IS NOT NULL AND _value<>'null'::jsonb AND (jsonb_typeof(_value->'value') IS DISTINCT FROM 'number' OR coalesce(length(_value->>'reason'),0) NOT BETWEEN 1 AND 2000) THEN RAISE EXCEPTION 'Override requires a numeric value and reason'; END IF;afterv:=_value;
ELSIF _action='lock' THEN
IF lower(coalesce(auth.jwt()->>'email',''))<>'jturner@5thline.co' THEN RAISE EXCEPTION 'Only James may change report locks'; END IF;
SELECT to_jsonb(status) INTO oldv FROM public.insights_report_submissions WHERE company_id=_company_id AND report_key=rk AND period_key=_period FOR UPDATE;
IF (_value IS NULL OR _value='null') AND _revert_id IS NULL THEN RAISE EXCEPTION 'Lock status must be draft or submitted'; END IF;
IF _value IS NOT NULL AND _value<>'null' AND coalesce(_value#>>'{}','') NOT IN ('draft','submitted') THEN RAISE EXCEPTION 'Lock status must be draft or submitted'; END IF;afterv:=_value;
ELSIF NOT is_draft THEN RAISE EXCEPTION 'Unsupported report action'; END IF;
IF NOT (is_draft AND _revert_id IS NOT NULL) AND coalesce(oldv,'null') IS DISTINCT FROM coalesce(_expected,'null') THEN RAISE EXCEPTION 'Data changed since preview; reread before saving'; END IF;
IF _dry_run IS TRUE THEN RETURN jsonb_build_object('dry_run',true,'before',oldv,'after',afterv,'action',_action); END IF;
IF is_draft THEN
IF before_state->'saved_report' IS DISTINCT FROM after_state->'saved_report' THEN
UPDATE public.company_settings SET fpa_dashboard_config=CASE WHEN after_state->'saved_report'='null' THEN cfg-ck ELSE cfg||jsonb_build_object(ck,after_state->'saved_report') END,updated_at=now() WHERE company_id=_company_id;
INSERT INTO public.qir_report_versions(company_id,report_key,period_key,content,source,saved_by,saved_by_name) VALUES(_company_id,ck,_period,coalesce(nullif(after_state->'saved_report','null'),'{}'),'save',auth.uid(),auth.jwt()->>'email');
END IF;
IF after_state->'draft'='null' THEN DELETE FROM public.insights_report_drafts WHERE company_id=_company_id AND report_key=ck;
ELSE INSERT INTO public.insights_report_drafts(company_id,report_key,content,base_content,updated_by) VALUES(_company_id,ck,after_state->'draft'->'content',nullif(after_state->'draft'->'base_content','null'),auth.uid()) ON CONFLICT(company_id,report_key) DO UPDATE SET content=excluded.content,base_content=excluded.base_content,updated_by=auth.uid(),updated_at=now();END IF;
ELSIF _action='override' THEN
IF _value IS NULL OR _value='null' THEN DELETE FROM public.insights_metric_overrides WHERE company_id=_company_id AND report_key=ck AND tile_id=_tile;
ELSE INSERT INTO public.insights_metric_overrides(company_id,report_key,tile_id,value,reason,updated_by) VALUES(_company_id,ck,_tile,(_value->>'value')::numeric,_value->>'reason',auth.uid()) ON CONFLICT(company_id,report_key,tile_id) DO UPDATE SET value=excluded.value,reason=excluded.reason,updated_by=auth.uid(),updated_at=now();END IF;
ELSIF _action='lock' THEN
IF _value IS NULL OR _value='null' THEN DELETE FROM public.insights_report_submissions WHERE company_id=_company_id AND report_key=rk AND period_key=_period;
ELSE INSERT INTO public.insights_report_submissions(company_id,report_key,period_key,status,submitted_by,submitted_by_name,submitted_at,content_snapshot,unsubmitted_by,unsubmitted_by_name,unsubmitted_at) VALUES(_company_id,rk,_period,_value#>>'{}',CASE WHEN _value#>>'{}'='submitted' THEN auth.uid() END,auth.jwt()->>'email',CASE WHEN _value#>>'{}'='submitted' THEN now() END,report,CASE WHEN _value#>>'{}'='draft' THEN auth.uid() END,auth.jwt()->>'email',CASE WHEN _value#>>'{}'='draft' THEN now() END) ON CONFLICT(company_id,report_key,period_key) DO UPDATE SET status=excluded.status,submitted_by=CASE WHEN excluded.status='submitted' THEN excluded.submitted_by ELSE insights_report_submissions.submitted_by END,submitted_at=CASE WHEN excluded.status='submitted' THEN now() ELSE insights_report_submissions.submitted_at END,unsubmitted_by=excluded.unsubmitted_by,unsubmitted_at=excluded.unsubmitted_at,content_snapshot=CASE WHEN excluded.status='submitted' THEN report ELSE insights_report_submissions.content_snapshot END,updated_at=now();END IF;END IF;
INSERT INTO public.insights_dashboard_changes(company_id,actor_id,actor_email,tab_id,period_key,target,old_value,new_value,reverted_change_id) VALUES(_company_id,auth.uid(),auth.jwt()->>'email',_tab,_period,target_key,CASE WHEN is_draft THEN before_state ELSE oldv END,CASE WHEN is_draft THEN after_state ELSE afterv END,_revert_id) RETURNING id INTO aid;
RETURN jsonb_build_object('saved',true,'change_id',aid,'before',oldv,'after',afterv);END $$;
REVOKE ALL ON FUNCTION public.mcp_manage_insights_report(uuid,text,text,text,jsonb,jsonb,boolean,boolean,text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.mcp_manage_insights_report(uuid,text,text,text,jsonb,jsonb,boolean,boolean,text,uuid) TO authenticated;
CREATE OR REPLACE FUNCTION public.insights_mcp_guard_revision() RETURNS text LANGUAGE sql IMMUTABLE SET search_path=public AS $$ SELECT '2026-11-29-provider-read-only-v1'::text $$;
REVOKE ALL ON FUNCTION public.insights_mcp_guard_revision() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.insights_mcp_guard_revision() TO authenticated;
CREATE OR REPLACE FUNCTION public.insights_validate_formula_ast(_node jsonb,_depth integer DEFAULT 0) RETURNS void LANGUAGE plpgsql SET search_path=public AS $$
DECLARE kind text;child jsonb; BEGIN
IF _depth>20 OR jsonb_typeof(_node) IS DISTINCT FROM 'object' OR octet_length(_node::text)>50000 THEN RAISE EXCEPTION 'Invalid or excessively complex formula'; END IF;
kind:=_node->>'type';
IF kind='number' THEN IF jsonb_typeof(_node->'value') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'Invalid formula number'; END IF;
ELSIF kind IN ('source','widget') THEN IF coalesce(length(_node->>CASE kind WHEN 'source' THEN 'sourceId' ELSE 'widgetId' END),0) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'Invalid formula reference'; END IF;
ELSIF kind='field' THEN IF coalesce(_node->>'entity','') NOT IN ('deal','qb_invoice','qb_expense') OR coalesce(_node->>'field','') !~ '^[a-z_]+$' OR coalesce(_node->>'aggregation','') NOT IN ('sum','avg','count','min','max') THEN RAISE EXCEPTION 'Invalid formula field'; END IF;
ELSIF kind='operator' THEN IF coalesce(_node->>'op','') NOT IN ('+','-','*','/') THEN RAISE EXCEPTION 'Invalid formula operator'; END IF;PERFORM public.insights_validate_formula_ast(_node->'left',_depth+1);PERFORM public.insights_validate_formula_ast(_node->'right',_depth+1);
ELSIF kind='function' THEN IF coalesce(_node->>'name','') NOT IN ('ABS','ROUND','FLOOR','CEIL','MIN','MAX','SUM','AVG','COUNT','MEDIAN','IF','COUNTIF','SUMIF','PCT_CHANGE','RATIO','PERCENT_OF','MTD','QTD','YTD','LAST_N_DAYS','DELTA_VS') OR jsonb_typeof(_node->'args') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid formula function'; END IF;IF jsonb_array_length(_node->'args')>50 THEN RAISE EXCEPTION 'Too many formula arguments'; END IF;FOR child IN SELECT * FROM jsonb_array_elements(_node->'args') LOOP PERFORM public.insights_validate_formula_ast(child,_depth+1);END LOOP;
ELSE RAISE EXCEPTION 'Unknown formula node'; END IF; END $$;
REVOKE ALL ON FUNCTION public.insights_validate_formula_ast(jsonb,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.insights_validate_formula_ast(jsonb,integer) TO authenticated;
DO $patch$ DECLARE d text;needle text;BEGIN
SELECT pg_get_functiondef('public.mcp_manage_insights_formula(uuid,uuid,jsonb,jsonb,boolean,boolean,uuid)'::regprocedure) INTO d;
needle:='IF _dry_run THEN RETURN';
IF position(needle IN d)=0 THEN RAISE EXCEPTION 'Formula function revision does not match';END IF;
d:=replace(d,needle,E'IF _value IS NOT NULL AND _value<>''null''::jsonb THEN PERFORM public.insights_validate_formula_ast(_value->''formula''); END IF;\nIF EXISTS(SELECT 1 FROM public.company_settings s CROSS JOIN LATERAL jsonb_each(coalesce(s.fpa_dashboard_config,''{}'')) c JOIN public.insights_report_submissions sub ON sub.company_id=s.company_id AND c.key=''qir:''||sub.report_key||'':''||sub.period_key AND sub.status=''submitted'' WHERE s.company_id=_company_id AND c.value::text LIKE ''%''||_id::text||''%'') THEN RAISE EXCEPTION ''Submitted report formula is locked''; END IF;\nIF _dry_run THEN RETURN');
EXECUTE d;
SELECT pg_get_functiondef('public.mcp_write_insights_page(uuid,text,text,jsonb,jsonb,boolean,boolean,uuid)'::regprocedure) INTO d;
needle:='FOR k IN SELECT * FROM jsonb_array_elements(_value) LOOP';
IF position(needle IN d)=0 THEN RAISE EXCEPTION 'Page function revision does not match';END IF;
d:=replace(d,needle,E'IF (SELECT count(*) FROM jsonb_array_elements(_value))<>(SELECT count(DISTINCT x->>''i'') FROM jsonb_array_elements(_value) x) THEN RAISE EXCEPTION ''Duplicate grid IDs''; END IF;\nFOR k IN SELECT * FROM jsonb_array_elements(_value) LOOP');
d:=replace(d,'END LOOP;',E'IF (k->>''x'')::numeric<>trunc((k->>''x'')::numeric) OR (k->>''y'')::numeric<>trunc((k->>''y'')::numeric) OR (k->>''w'')::numeric<>trunc((k->>''w'')::numeric) OR (k->>''h'')::numeric<>trunc((k->>''h'')::numeric) THEN RAISE EXCEPTION ''Grid values must be integers''; END IF;END LOOP;');
EXECUTE d;
END $patch$;