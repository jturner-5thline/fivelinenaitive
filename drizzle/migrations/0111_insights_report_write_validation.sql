CREATE INDEX insights_dashboard_changes_company_created_idx ON public.insights_dashboard_changes(company_id,created_at DESC);
CREATE INDEX insights_dashboard_changes_revert_idx ON public.insights_dashboard_changes(reverted_change_id);
ALTER POLICY "Members read report changes" ON public.insights_dashboard_changes USING(company_id IN (SELECT company_id FROM public.company_members WHERE user_id=(SELECT auth.uid())));
DO $patch$
DECLARE d text; original text;
BEGIN
SELECT pg_get_functiondef('public.mcp_write_insights_report(uuid,text,text,text,jsonb,jsonb,boolean,boolean,uuid)'::regprocedure) INTO d;
original:=d;
d:=replace(d,'ck:=CASE _tab_id', E'IF _target LIKE ''manual:%'' AND EXISTS (SELECT 1 FROM public.insights_report_submissions sub WHERE sub.company_id=_company_id AND sub.report_key=CASE _tab_id WHEN ''jm'' THEN ''report-2'' ELSE ''report-3'' END AND sub.status=''submitted'' AND (sub.period_key=CASE WHEN _period_key ~ ''^20[0-9]{2}-Q[1-4]$'' THEN ''quarterly:''||lower(split_part(_period_key,''-'',2))||''-''||split_part(_period_key,''-'',1) WHEN _period_key ~ ''^20[0-9]{2}-(0[1-9]|1[0-2])$'' THEN ''monthly:''||lower(trim(to_char(to_date(_period_key||''-01'',''YYYY-MM-DD''),''Month'')))||''-''||split_part(_period_key,''-'',1) ELSE '''' END OR (_period_key ~ ''^20[0-9]{2}-(0[1-9]|1[0-2])$'' AND sub.period_key=''quarterly:q''||ceil(split_part(_period_key,''-'',2)::numeric/3)::int::text||''-''||split_part(_period_key,''-'',1)))) THEN RAISE EXCEPTION ''Submitted report source input is locked''; END IF;\nck:=CASE _tab_id');
d:=replace(d,'jsonb_typeof(_value->''tabs'')<>''array''','coalesce(jsonb_typeof(_value->''tabs''),'''')<>''array''');
d:=replace(d,'FOR k IN SELECT * FROM jsonb_array_elements(_value) LOOP',E'IF (SELECT count(*) FROM jsonb_array_elements(_value))<>(SELECT count(DISTINCT x->>''id'') FROM jsonb_array_elements(_value) x) THEN RAISE EXCEPTION ''Duplicate widget IDs''; END IF;\nFOR k IN SELECT * FROM jsonb_array_elements(_value) LOOP');
d:=replace(d,'IF k->>''template'' IS NOT NULL', E'IF k ? ''width'' AND (jsonb_typeof(k->''width'')<>''number'' OR (k->>''width'')::numeric NOT BETWEEN 1 AND 4 OR (k->>''width'')::numeric<>trunc((k->>''width'')::numeric)) THEN RAISE EXCEPTION ''Widget width must be 1 through 4''; END IF;\nIF k->>''template'' IS NOT NULL');
d:=replace(d,'ELSIF _target=''asanaGoalExactMatch''',E'ELSIF _target IN (''coverTitlesByPeriod'',''coverSubtitlesByPeriod'',''asanaGoalFilters'',''asanaGoalOverride'') AND jsonb_typeof(_value)<>''object'' THEN RAISE EXCEPTION ''Object expected'';\nELSIF _target=''asanaGoalExactMatch''');
IF d=original THEN RAISE EXCEPTION 'Report function patch did not match'; END IF;
EXECUTE d;
END $patch$;