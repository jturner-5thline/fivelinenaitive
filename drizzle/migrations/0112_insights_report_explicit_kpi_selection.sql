DO $patch$ DECLARE d text; BEGIN
SELECT pg_get_functiondef('public.mcp_write_insights_report(uuid,text,text,text,jsonb,jsonb,boolean,boolean,uuid)'::regprocedure) INTO d;
IF strpos(d,'report:=CASE WHEN _value IS NULL')=0 THEN RAISE EXCEPTION 'Report function match not found'; END IF;
d:=replace(d,'report:=CASE WHEN _value IS NULL',E'IF _target=''kpis'' AND _tab_id IN (''jm'',''sw'') THEN report:=report||jsonb_build_object(CASE _tab_id WHEN ''jm'' THEN ''jmDefaultKpisApplied'' ELSE ''swDefaultKpisApplied'' END,true); END IF;\nreport:=CASE WHEN _value IS NULL');
EXECUTE d; END $patch$;