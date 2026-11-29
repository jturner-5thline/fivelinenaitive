CREATE TABLE public.insights_dashboard_changes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),company_id uuid NOT NULL REFERENCES public.companies(id),actor_id uuid NOT NULL,actor_email text,tab_id text NOT NULL,period_key text,target text NOT NULL,old_value jsonb,new_value jsonb,reverted_change_id uuid REFERENCES public.insights_dashboard_changes(id),created_at timestamptz NOT NULL DEFAULT now());
GRANT SELECT ON public.insights_dashboard_changes TO authenticated; GRANT ALL ON public.insights_dashboard_changes TO service_role;
ALTER TABLE public.insights_dashboard_changes ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members read report changes" ON public.insights_dashboard_changes FOR SELECT TO authenticated USING(public.is_company_member(auth.uid(),company_id));
CREATE FUNCTION public.mcp_write_insights_report(_company_id uuid,_tab_id text,_period_key text,_target text,_value jsonb,_expected jsonb,_dry_run boolean DEFAULT true,_confirm boolean DEFAULT false,_revert_id uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE ck text; oldv jsonb; cfg jsonb; report jsonb; aid uuid; metric text; v numeric; note_key text; prior public.insights_dashboard_changes; k jsonb; oldk jsonb;
BEGIN
IF auth.uid() IS NULL OR NOT public.is_company_member(auth.uid(),_company_id) OR _company_id<>'44556c46-9127-4b12-b14e-d6fee784afcf' THEN RAISE EXCEPTION 'Forbidden: 5th Line workspace membership required'; END IF;
IF NOT _dry_run AND NOT _confirm THEN RAISE EXCEPTION 'Explicit confirmation required to save'; END IF;
IF _tab_id !~ '^(jt|jm|sw|custom-[a-z0-9-]{1,60})$' THEN RAISE EXCEPTION 'Invalid report tab'; END IF;
PERFORM pg_advisory_xact_lock(hashtextextended(_company_id::text||':insights-report',0));
SELECT coalesce(fpa_dashboard_config,'{}') INTO cfg FROM public.company_settings WHERE company_id=_company_id FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'Workspace settings not found'; END IF;
IF _revert_id IS NOT NULL THEN
SELECT * INTO prior FROM public.insights_dashboard_changes WHERE id=_revert_id AND company_id=_company_id;
IF NOT FOUND OR prior.tab_id<>_tab_id OR prior.target<>_target OR prior.period_key IS DISTINCT FROM _period_key THEN RAISE EXCEPTION 'Revert target does not match original change'; END IF;
_value:=prior.old_value; _expected:=prior.new_value;
END IF;
ck:=CASE _tab_id WHEN 'jt' THEN 'report-1' WHEN 'jm' THEN 'report-2' WHEN 'sw' THEN 'report-3' ELSE _tab_id END;
IF _target<>'layout' AND EXISTS(SELECT 1 FROM public.insights_report_submissions WHERE company_id=_company_id AND report_key=ck AND period_key=_period_key AND status='submitted') THEN RAISE EXCEPTION 'Submitted report is locked'; END IF;
IF _target='layout' THEN
IF lower(coalesce(auth.jwt()->>'email',''))<>'jturner@5thline.co' THEN RAISE EXCEPTION 'Only the existing Insights layout editor may change layout'; END IF;
ck:='insights-report-layout'; oldv:=cfg->ck;
IF _value IS NOT NULL AND _value<>'null'::jsonb THEN
IF jsonb_typeof(_value)<>'object' OR jsonb_typeof(_value->'tabs')<>'array' OR jsonb_array_length(_value->'tabs')>20 THEN RAISE EXCEPTION 'Invalid tab layout'; END IF;
FOR k IN SELECT * FROM jsonb_array_elements(_value->'tabs') LOOP
IF coalesce(k->>'id','') !~ '^(jt|jm|sw|custom-[a-z0-9-]{1,60})$' OR coalesce(length(k->>'label'),0) NOT BETWEEN 1 AND 80 THEN RAISE EXCEPTION 'Invalid tab ID or label'; END IF;
END LOOP;
IF (SELECT count(*) FROM jsonb_array_elements(_value->'tabs'))<>(SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(_value->'tabs') x) THEN RAISE EXCEPTION 'Duplicate tab IDs'; END IF;
END IF;
ELSIF _target LIKE 'manual:%' THEN
IF coalesce(_period_key,'') !~ '^20[0-9]{2}-(0[1-9]|1[0-2]|Q[1-4])$' THEN RAISE EXCEPTION 'Manual inputs require YYYY-MM or YYYY-QN'; END IF;
metric:=substr(_target,8);
IF metric<>ALL(ARRAY['ba-website-users','ba-seo-clicks','ba-seo-impressions','ba-linkedin-impressions','ba-linkedin-interactions','ba-ai-search-readiness-score','ba-market-awareness-score','util_pct_scott','util_pct_siddhi','util_pct_kris','revenue_per_hour_hours']) THEN RAISE EXCEPTION 'Calculated or unsupported metric is read-only'; END IF;
IF (_tab_id='jm' AND metric NOT LIKE 'ba-%') OR (_tab_id='sw' AND metric LIKE 'ba-%') OR _tab_id NOT IN ('jm','sw') THEN RAISE EXCEPTION 'Manual metric does not belong to this tab'; END IF;
SELECT to_jsonb(value) INTO oldv FROM public.metric_manual_inputs WHERE company_id=_company_id AND metric_key=metric AND month_key=_period_key FOR UPDATE;
IF _value IS NOT NULL AND _value<>'null'::jsonb AND jsonb_typeof(_value)<>'number' THEN RAISE EXCEPTION 'Manual value must be numeric or null'; END IF;
v:=CASE WHEN _value IS NULL OR _value='null'::jsonb THEN NULL ELSE (_value::text)::numeric END;
ELSIF _target LIKE 'note:%' THEN
note_key:=substr(_target,6);
IF coalesce(length(note_key),0) NOT BETWEEN 1 AND 100 OR (_value IS NOT NULL AND _value<>'null'::jsonb AND (jsonb_typeof(_value)<>'string' OR length(_value#>>'{}')>8000)) THEN RAISE EXCEPTION 'Invalid section note'; END IF;
SELECT to_jsonb(body) INTO oldv FROM public.qir_section_notes WHERE company_id=_company_id AND report_key=ck AND section_key=note_key FOR UPDATE;
ELSE
IF _target<>ALL(ARRAY['narrative','preparedDate','authors','goalsPriorities','risks','goals','initiatives','initiativeOwnerFilter','coverTitle','coverSubtitle','coverTitlesByPeriod','coverSubtitlesByPeriod','asanaGoalFilters','asanaGoalOverride','asanaGoalExactMatch','narrativeAttachments','kpis','narrativeKpis']) THEN RAISE EXCEPTION 'Calculated or unsupported field is read-only'; END IF;
IF coalesce(_period_key,'') !~ '^(monthly:[a-z]+-20[0-9]{2}|quarterly:q[1-4]-20[0-9]{2})$' THEN RAISE EXCEPTION 'Invalid report period'; END IF;
ck:='qir:'||ck||':'||_period_key; report:=coalesce(cfg->ck,'{}'); oldv:=report->_target;
IF _value IS NOT NULL AND _value<>'null'::jsonb THEN
IF _target IN ('kpis','narrativeKpis') THEN
IF jsonb_typeof(_value)<>'array' OR jsonb_array_length(_value)>(CASE WHEN _target='kpis' THEN 8 ELSE 5 END) THEN RAISE EXCEPTION 'Invalid KPI list or limit'; END IF;
FOR k IN SELECT * FROM jsonb_array_elements(_value) LOOP
IF jsonb_typeof(k)<>'object' OR coalesce(k->>'id','')='' OR coalesce(k->>'label','')='' OR coalesce(k->>'format','') NOT IN ('currency','currencyK','percent','number') THEN RAISE EXCEPTION 'Invalid KPI'; END IF;
IF k->>'template' IS NOT NULL OR k->'templateConfig'->>'metricSourceId' IS NOT NULL OR k->'templateConfig'->>'customMetricId' IS NOT NULL THEN
SELECT x INTO oldk FROM jsonb_array_elements(coalesce(oldv,'[]')) x WHERE x->>'id'=k->>'id';
IF coalesce(k->>'actual','0') IS DISTINCT FROM coalesce(oldk->>'actual','0') THEN RAISE EXCEPTION 'Calculated KPI actual is read-only; edit its source manual input instead'; END IF;
END IF;
END LOOP;
ELSIF _target IN ('narrative','preparedDate','initiativeOwnerFilter','coverTitle','coverSubtitle') AND jsonb_typeof(_value)<>'string' THEN RAISE EXCEPTION 'Text field expected';
ELSIF _target IN ('authors','goalsPriorities','risks','goals','initiatives','narrativeAttachments') AND jsonb_typeof(_value)<>'array' THEN RAISE EXCEPTION 'List expected';
ELSIF _target='asanaGoalExactMatch' AND jsonb_typeof(_value)<>'boolean' THEN RAISE EXCEPTION 'Boolean expected'; END IF;
END IF;
END IF;
IF coalesce(oldv,'null') IS DISTINCT FROM coalesce(_expected,'null') THEN RAISE EXCEPTION 'Data changed since preview; reread before saving'; END IF;
IF _dry_run THEN RETURN jsonb_build_object('dry_run',true,'target',_target,'before',oldv,'after',_value); END IF;
IF coalesce(oldv,'null') IS NOT DISTINCT FROM coalesce(_value,'null') THEN RETURN jsonb_build_object('saved',false,'unchanged',true); END IF;
IF _target='layout' THEN
UPDATE public.company_settings SET fpa_dashboard_config=CASE WHEN _value IS NULL OR _value='null'::jsonb THEN cfg-ck ELSE cfg||jsonb_build_object(ck,_value) END,updated_at=now() WHERE company_id=_company_id;
ELSIF _target LIKE 'manual:%' THEN
INSERT INTO public.metric_manual_inputs(company_id,user_id,metric_key,month_key,value) VALUES(_company_id,auth.uid(),metric,_period_key,v) ON CONFLICT(company_id,metric_key,month_key) DO UPDATE SET value=excluded.value,updated_at=now();
ELSIF _target LIKE 'note:%' THEN
INSERT INTO public.qir_section_notes(company_id,report_key,section_key,body,updated_by) VALUES(_company_id,ck,note_key,coalesce(_value#>>'{}',''),auth.uid()) ON CONFLICT(company_id,report_key,section_key) DO UPDATE SET body=excluded.body,updated_by=auth.uid(),updated_at=now();
ELSE
report:=CASE WHEN _value IS NULL OR _value='null'::jsonb THEN report-_target ELSE report||jsonb_build_object(_target,_value) END;
UPDATE public.company_settings SET fpa_dashboard_config=cfg||jsonb_build_object(ck,report),updated_at=now() WHERE company_id=_company_id;
END IF;
INSERT INTO public.insights_dashboard_changes(company_id,actor_id,actor_email,tab_id,period_key,target,old_value,new_value,reverted_change_id) VALUES(_company_id,auth.uid(),auth.jwt()->>'email',_tab_id,_period_key,_target,oldv,_value,_revert_id) RETURNING id INTO aid;
RETURN jsonb_build_object('saved',true,'change_id',aid,'before',oldv,'after',_value);
END; $$;
REVOKE ALL ON FUNCTION public.mcp_write_insights_report(uuid,text,text,text,jsonb,jsonb,boolean,boolean,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.mcp_write_insights_report(uuid,text,text,text,jsonb,jsonb,boolean,boolean,uuid) TO authenticated;