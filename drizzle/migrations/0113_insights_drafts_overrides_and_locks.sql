CREATE TABLE public.insights_report_drafts (company_id uuid NOT NULL REFERENCES public.companies(id),report_key text NOT NULL,content jsonb NOT NULL DEFAULT '{}',base_content jsonb,updated_by uuid NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(company_id,report_key));
GRANT SELECT ON public.insights_report_drafts TO authenticated; GRANT ALL ON public.insights_report_drafts TO service_role;
ALTER TABLE public.insights_report_drafts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Workspace members read report drafts" ON public.insights_report_drafts FOR SELECT TO authenticated USING(company_id IN (SELECT company_id FROM public.company_members WHERE user_id=(SELECT auth.uid())));
CREATE TABLE public.insights_metric_overrides (company_id uuid NOT NULL REFERENCES public.companies(id),report_key text NOT NULL,tile_id text NOT NULL,value numeric NOT NULL,reason text NOT NULL,updated_by uuid NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(company_id,report_key,tile_id));
GRANT SELECT ON public.insights_metric_overrides TO authenticated; GRANT ALL ON public.insights_metric_overrides TO service_role;
ALTER TABLE public.insights_metric_overrides ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Workspace members read overrides" ON public.insights_metric_overrides FOR SELECT TO authenticated USING(company_id IN (SELECT company_id FROM public.company_members WHERE user_id=(SELECT auth.uid())));
CREATE FUNCTION public.insights_validate_report(_value jsonb,_before jsonb) RETURNS void LANGUAGE plpgsql SET search_path=public AS $$ DECLARE f text;k jsonb;oldk jsonb; BEGIN
IF jsonb_typeof(_value)<>'object' THEN RAISE EXCEPTION 'Report must be an object'; END IF;
FOR f IN SELECT jsonb_object_keys(_value) LOOP IF f NOT IN ('period','quarter','month','preparedDate','authors','narrative','goals','initiatives','risks','goalsPriorities','initiativeOwnerFilter','coverTitle','coverSubtitle','coverTitlesByPeriod','coverSubtitlesByPeriod','asanaGoalFilters','asanaGoalOverride','asanaGoalExactMatch','narrativeAttachments','kpis','narrativeKpis','jmDefaultKpisApplied','swDefaultKpisApplied') THEN RAISE EXCEPTION 'Unsupported report field: %',f; END IF; END LOOP;
FOREACH f IN ARRAY ARRAY['kpis','narrativeKpis'] LOOP IF _value ? f THEN
IF jsonb_typeof(_value->f)<>'array' OR jsonb_array_length(_value->f)>(CASE WHEN f='kpis' THEN 8 ELSE 5 END) THEN RAISE EXCEPTION 'Invalid KPI list'; END IF;
IF (SELECT count(*) FROM jsonb_array_elements(_value->f))<>(SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(_value->f) x) THEN RAISE EXCEPTION 'Duplicate KPI IDs'; END IF;
FOR k IN SELECT * FROM jsonb_array_elements(_value->f) LOOP
IF coalesce(k->>'id','')='' OR coalesce(k->>'label','')='' OR k->>'format' NOT IN ('currency','currencyK','percent','number') THEN RAISE EXCEPTION 'Invalid KPI'; END IF;
SELECT x INTO oldk FROM jsonb_array_elements(coalesce(_before->f,'[]')) x WHERE x->>'id'=k->>'id';
IF coalesce(oldk->>'template','')<>'' OR coalesce(oldk->'templateConfig'->>'metricSourceId','')<>'' OR coalesce(oldk->'templateConfig'->>'customMetricId','')<>'' THEN
IF k->>'actual' IS DISTINCT FROM oldk->>'actual' OR k->'templateConfig' IS DISTINCT FROM oldk->'templateConfig' OR k->>'template' IS DISTINCT FROM oldk->>'template' THEN RAISE EXCEPTION 'QuickBooks and live calculated figures are read-only; source bindings cannot be stripped or replaced'; END IF;
ELSIF coalesce(k->>'template','')<>'' OR coalesce(k->'templateConfig'->>'metricSourceId','')<>'' OR coalesce(k->'templateConfig'->>'customMetricId','')<>'' THEN IF coalesce(k->>'actual','0')<>'0' THEN RAISE EXCEPTION 'Live calculated actual is read-only'; END IF; END IF;
IF k ? 'width' AND ((k->>'width')::numeric NOT BETWEEN 1 AND 4 OR (k->>'width')::numeric<>trunc((k->>'width')::numeric)) THEN RAISE EXCEPTION 'Invalid widget width'; END IF;
END LOOP; END IF; END LOOP; END $$;
REVOKE ALL ON FUNCTION public.insights_validate_report(jsonb,jsonb) FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.insights_validate_report(jsonb,jsonb) TO authenticated;
DO $patch$ DECLARE d text; BEGIN SELECT pg_get_functiondef('public.mcp_write_insights_report(uuid,text,text,text,jsonb,jsonb,boolean,boolean,uuid)'::regprocedure) INTO d;
d:=replace(d,'report:=coalesce(cfg->ck,''{}''); oldv:=report->_target;', E'report:=coalesce(cfg->ck,''{}''); oldv:=report->_target;\nIF _target IN (''kpis'',''narrativeKpis'') AND _value IS NOT NULL AND _value<>''null''::jsonb THEN PERFORM public.insights_validate_report(jsonb_build_object(_target,_value),report); END IF;');
d:=replace(d,'^(monthly:[a-z]+-20[0-9]{2}|quarterly:q[1-4]-20[0-9]{2})$','^(monthly:[a-z]+-20[0-9]{2}|quarterly:q[1-4]-20[0-9]{2}|custom:20[0-9]{2}-[0-9]{2}-[0-9]{2}\.\.20[0-9]{2}-[0-9]{2}-[0-9]{2})$'); EXECUTE d; END $patch$;
CREATE FUNCTION public.mcp_manage_insights_report(_company_id uuid,_tab text,_period text,_action text,_value jsonb DEFAULT NULL,_expected jsonb DEFAULT NULL,_dry_run boolean DEFAULT true,_confirm boolean DEFAULT false,_tile text DEFAULT NULL,_revert_id uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE rk text;ck text;cfg jsonb;report jsonb;draft public.insights_report_drafts;oldv jsonb;aid uuid;k jsonb;source_id text;prior public.insights_dashboard_changes;afterv jsonb; BEGIN
IF auth.uid() IS NULL OR _company_id<>'44556c46-9127-4b12-b14e-d6fee784afcf' OR NOT public.is_company_member(auth.uid(),_company_id) THEN RAISE EXCEPTION 'Forbidden: 5th Line membership required'; END IF;
IF _tab !~ '^(jt|jm|sw|custom-[a-z0-9-]{1,60})$' OR _period !~ '^(monthly:[a-z]+-20[0-9]{2}|quarterly:q[1-4]-20[0-9]{2}|custom:20[0-9]{2}-[0-9]{2}-[0-9]{2}\.\.20[0-9]{2}-[0-9]{2}-[0-9]{2})$' THEN RAISE EXCEPTION 'Invalid report target'; END IF;
IF NOT _dry_run AND NOT _confirm THEN RAISE EXCEPTION 'Explicit confirmation required'; END IF;
IF coalesce(auth.jwt()->>'client_id','')<>'' AND lower(coalesce(auth.jwt()->>'email',''))<>'jturner@5thline.co' THEN RAISE EXCEPTION 'Claude Insights changes require James Turner''s OAuth connection'; END IF;
PERFORM pg_advisory_xact_lock(hashtextextended(_company_id::text||':insights-report',0));
rk:=CASE _tab WHEN 'jt' THEN 'report-1' WHEN 'jm' THEN 'report-2' WHEN 'sw' THEN 'report-3' ELSE _tab END;ck:='qir:'||rk||':'||_period;
SELECT coalesce(fpa_dashboard_config,'{}') INTO cfg FROM public.company_settings WHERE company_id=_company_id FOR UPDATE;report:=cfg->ck;
IF _revert_id IS NOT NULL THEN SELECT * INTO prior FROM public.insights_dashboard_changes WHERE id=_revert_id AND company_id=_company_id AND tab_id=_tab AND period_key=_period AND target=(_action||coalesce(':'||_tile,'')); IF NOT FOUND THEN RAISE EXCEPTION 'Revert target mismatch'; END IF;_value:=prior.old_value;_expected:=prior.new_value;END IF;
IF _action<>'lock' AND EXISTS(SELECT 1 FROM public.insights_report_submissions WHERE company_id=_company_id AND report_key=rk AND period_key=_period AND status='submitted') THEN RAISE EXCEPTION 'Submitted report is locked'; END IF;
SELECT * INTO draft FROM public.insights_report_drafts WHERE company_id=_company_id AND report_key=ck FOR UPDATE;
IF _action='draft' THEN oldv:=draft.content;PERFORM public.insights_validate_report(_value,coalesce(draft.content,report,'{}'));afterv:=_value;
ELSIF _action IN ('finalize','discard') THEN oldv:=draft.content;IF oldv IS NULL THEN RAISE EXCEPTION 'No draft exists'; END IF;
IF _action='finalize' THEN IF draft.base_content IS DISTINCT FROM report THEN RAISE EXCEPTION 'Saved report changed since draft began; reread before finalizing'; END IF;PERFORM public.insights_validate_report(draft.content,coalesce(report,'{}'));END IF;afterv:=NULL;
ELSIF _action='override' THEN
SELECT jsonb_build_object('value',value,'reason',reason) INTO oldv FROM public.insights_metric_overrides WHERE company_id=_company_id AND report_key=ck AND tile_id=_tile FOR UPDATE;
SELECT x INTO k FROM jsonb_array_elements(coalesce(report->'kpis','[]')||coalesce(report->'narrativeKpis','[]')) x WHERE x->>'id'=_tile;source_id:=k->'templateConfig'->>'metricSourceId';
IF k IS NULL OR k->>'template' IS NOT NULL OR k->'templateConfig'->>'customMetricId' IS NOT NULL OR NOT (coalesce(source_id,'') ~ '^(ba-|da-)' OR source_id IN ('finserv-utilization','finserv-active-client-count','finserv-total-mrr')) THEN RAISE EXCEPTION 'QuickBooks-sourced or unknown-lineage figures cannot be overridden'; END IF;
IF _value IS NOT NULL AND _value<>'null'::jsonb AND (jsonb_typeof(_value->'value')<>'number' OR coalesce(length(_value->>'reason'),0) NOT BETWEEN 1 AND 2000) THEN RAISE EXCEPTION 'Override requires a numeric value and reason'; END IF;afterv:=_value;
ELSIF _action='lock' THEN
IF lower(coalesce(auth.jwt()->>'email',''))<>'jturner@5thline.co' THEN RAISE EXCEPTION 'Only James may change report locks'; END IF;
SELECT to_jsonb(status) INTO oldv FROM public.insights_report_submissions WHERE company_id=_company_id AND report_key=rk AND period_key=_period FOR UPDATE;
IF _value#>>'{}' NOT IN ('draft','submitted') OR _value IS NULL THEN RAISE EXCEPTION 'Lock status must be draft or submitted'; END IF;afterv:=_value;
ELSE RAISE EXCEPTION 'Unsupported report action'; END IF;
IF coalesce(oldv,'null') IS DISTINCT FROM coalesce(_expected,'null') THEN RAISE EXCEPTION 'Data changed since preview; reread before saving'; END IF;
IF _dry_run THEN RETURN jsonb_build_object('dry_run',true,'before',oldv,'after',afterv,'action',_action); END IF;
IF _action='draft' THEN INSERT INTO public.insights_report_drafts(company_id,report_key,content,base_content,updated_by) VALUES(_company_id,ck,_value,report,auth.uid()) ON CONFLICT(company_id,report_key) DO UPDATE SET content=excluded.content,updated_by=auth.uid(),updated_at=now();
ELSIF _action IN ('finalize','discard') THEN
IF _action='finalize' THEN UPDATE public.company_settings SET fpa_dashboard_config=cfg||jsonb_build_object(ck,draft.content),updated_at=now() WHERE company_id=_company_id;
INSERT INTO public.qir_report_versions(company_id,report_key,period_key,content,source,saved_by,saved_by_name) VALUES(_company_id,ck,_period,draft.content,'save',auth.uid(),auth.jwt()->>'email');
INSERT INTO public.insights_dashboard_changes(company_id,actor_id,actor_email,tab_id,period_key,target,old_value,new_value) VALUES(_company_id,auth.uid(),auth.jwt()->>'email',_tab,_period,'report-final',report,draft.content);END IF;
DELETE FROM public.insights_report_drafts WHERE company_id=_company_id AND report_key=ck;
ELSIF _action='override' THEN
IF _value IS NULL OR _value='null'::jsonb THEN DELETE FROM public.insights_metric_overrides WHERE company_id=_company_id AND report_key=ck AND tile_id=_tile;
ELSE INSERT INTO public.insights_metric_overrides(company_id,report_key,tile_id,value,reason,updated_by) VALUES(_company_id,ck,_tile,(_value->>'value')::numeric,_value->>'reason',auth.uid()) ON CONFLICT(company_id,report_key,tile_id) DO UPDATE SET value=excluded.value,reason=excluded.reason,updated_by=auth.uid(),updated_at=now();END IF;
ELSIF _action='lock' THEN
INSERT INTO public.insights_report_submissions(company_id,report_key,period_key,status,submitted_by,submitted_by_name,submitted_at,content_snapshot,unsubmitted_by,unsubmitted_by_name,unsubmitted_at) VALUES(_company_id,rk,_period,_value#>>'{}',CASE WHEN _value#>>'{}'='submitted' THEN auth.uid() END,auth.jwt()->>'email',CASE WHEN _value#>>'{}'='submitted' THEN now() END,report,CASE WHEN _value#>>'{}'='draft' THEN auth.uid() END,auth.jwt()->>'email',CASE WHEN _value#>>'{}'='draft' THEN now() END) ON CONFLICT(company_id,report_key,period_key) DO UPDATE SET status=excluded.status,submitted_by=CASE WHEN excluded.status='submitted' THEN excluded.submitted_by ELSE insights_report_submissions.submitted_by END,submitted_at=CASE WHEN excluded.status='submitted' THEN now() ELSE insights_report_submissions.submitted_at END,unsubmitted_by=excluded.unsubmitted_by,unsubmitted_at=excluded.unsubmitted_at,content_snapshot=CASE WHEN excluded.status='submitted' THEN report ELSE insights_report_submissions.content_snapshot END,updated_at=now();END IF;
INSERT INTO public.insights_dashboard_changes(company_id,actor_id,actor_email,tab_id,period_key,target,old_value,new_value,reverted_change_id) VALUES(_company_id,auth.uid(),auth.jwt()->>'email',_tab,_period,_action||coalesce(':'||_tile,''),oldv,afterv,_revert_id) RETURNING id INTO aid;
RETURN jsonb_build_object('saved',true,'change_id',aid,'before',oldv,'after',afterv);END $$;
REVOKE ALL ON FUNCTION public.mcp_manage_insights_report(uuid,text,text,text,jsonb,jsonb,boolean,boolean,text,uuid) FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.mcp_manage_insights_report(uuid,text,text,text,jsonb,jsonb,boolean,boolean,text,uuid) TO authenticated;