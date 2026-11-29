-- Isolated database only. This guard refuses production/application databases.
DO $$ BEGIN IF current_database()<>'insights_report_test' THEN RAISE EXCEPTION 'Use an isolated insights_report_test database only'; END IF; END $$;
CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.user_id',true),'')::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('email',current_setting('request.email',true)) $$;
GRANT USAGE ON SCHEMA public,auth TO authenticated,anon,service_role;
CREATE TABLE public.companies(id uuid PRIMARY KEY);
CREATE TABLE public.company_members(user_id uuid,company_id uuid);
GRANT SELECT ON public.company_members TO authenticated;
CREATE FUNCTION public.is_company_member(u uuid,c uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT 1 FROM public.company_members WHERE user_id=u AND company_id=c) $$;
CREATE TABLE public.company_settings(company_id uuid PRIMARY KEY,fpa_dashboard_config jsonb,updated_at timestamptz);
CREATE TABLE public.insights_report_submissions(company_id uuid,report_key text,period_key text,status text);
CREATE TABLE public.metric_manual_inputs(company_id uuid,user_id uuid,metric_key text,month_key text,value numeric,updated_at timestamptz,UNIQUE(company_id,metric_key,month_key));
CREATE TABLE public.qir_section_notes(company_id uuid,report_key text,section_key text,body text,updated_by uuid,updated_at timestamptz,UNIQUE(company_id,report_key,section_key));
INSERT INTO public.companies VALUES('44556c46-9127-4b12-b14e-d6fee784afcf'),('33333333-3333-4333-8333-333333333333');
INSERT INTO public.company_members VALUES('11111111-1111-4111-8111-111111111111','44556c46-9127-4b12-b14e-d6fee784afcf'),('22222222-2222-4222-8222-222222222222','44556c46-9127-4b12-b14e-d6fee784afcf');
INSERT INTO public.company_settings VALUES('44556c46-9127-4b12-b14e-d6fee784afcf','{}',now());
\ir ../../../../../drizzle/migrations/0110_insights_report_mcp_audit.sql
\ir ../../../../../drizzle/migrations/0111_insights_report_write_validation.sql
SET ROLE authenticated;
SET request.user_id='11111111-1111-4111-8111-111111111111';
SET request.email='jturner@5thline.co';
DO $$ DECLARE c uuid:='44556c46-9127-4b12-b14e-d6fee784afcf'; r jsonb; change_id uuid; n int; BEGIN
 r:=public.mcp_write_insights_report(c,'jt','monthly:november-2026','narrative','"draft"',NULL,true,false);
 IF r->>'dry_run'<>'true' OR (SELECT count(*) FROM public.insights_dashboard_changes)<>0 THEN RAISE EXCEPTION 'Dry run wrote data'; END IF;
 r:=public.mcp_write_insights_report(c,'jt','monthly:november-2026','narrative','"draft"',NULL,false,true);
 change_id:=(r->>'change_id')::uuid;
 IF (SELECT new_value FROM public.insights_dashboard_changes WHERE id=change_id)<>'"draft"'::jsonb THEN RAISE EXCEPTION 'Audit missing'; END IF;
 BEGIN PERFORM public.mcp_write_insights_report(c,'jt','monthly:november-2026','narrative','"stale"',NULL,false,true); RAISE EXCEPTION 'Expected stale failure'; EXCEPTION WHEN OTHERS THEN IF SQLERRM='Expected stale failure' THEN RAISE; END IF; END;
 r:=public.mcp_write_insights_report(c,'jt','monthly:november-2026','narrative',NULL,NULL,false,true,change_id);
 IF r->'after'<>'null'::jsonb OR (SELECT count(*) FROM public.insights_dashboard_changes)<>2 THEN RAISE EXCEPTION 'Revert failed'; END IF;
 BEGIN PERFORM public.mcp_write_insights_report(c,'jt','monthly:november-2026','narrative','"not confirmed"',NULL,false,false); RAISE EXCEPTION 'Expected confirm failure'; EXCEPTION WHEN OTHERS THEN IF SQLERRM='Expected confirm failure' THEN RAISE; END IF; END;
 BEGIN PERFORM public.mcp_write_insights_report(c,'jt','monthly:november-2026','calculated_revenue','99',NULL,false,true); RAISE EXCEPTION 'Expected calculated failure'; EXCEPTION WHEN OTHERS THEN IF SQLERRM='Expected calculated failure' THEN RAISE; END IF; END;
 BEGIN PERFORM public.mcp_write_insights_report(c,'jt','monthly:november-2026','kpis','[{"id":"live","label":"Revenue","format":"currency","actual":"99","target":"0","templateConfig":{"metricSourceId":"finserv-total-revenue"}}]',NULL,false,true); RAISE EXCEPTION 'Expected live actual failure'; EXCEPTION WHEN OTHERS THEN IF SQLERRM='Expected live actual failure' THEN RAISE; END IF; END;
 PERFORM public.mcp_write_insights_report(c,'jm','2026-11','manual:ba-seo-clicks','82',NULL,false,true);
 r:=public.mcp_write_insights_report(c,'sw','monthly:november-2026','note:summary','"note"',NULL,false,true);
 IF r->>'saved'<>'true' THEN RAISE EXCEPTION 'Note save failed'; END IF;
END $$;
RESET ROLE;
INSERT INTO public.insights_report_submissions VALUES('44556c46-9127-4b12-b14e-d6fee784afcf','report-2','quarterly:q4-2026','submitted');
SET ROLE authenticated;
DO $$ DECLARE c uuid:='44556c46-9127-4b12-b14e-d6fee784afcf'; BEGIN
 BEGIN PERFORM public.mcp_write_insights_report(c,'jm','quarterly:q4-2026','narrative','"locked"',NULL,false,true); RAISE EXCEPTION 'Expected submitted failure'; EXCEPTION WHEN OTHERS THEN IF SQLERRM='Expected submitted failure' THEN RAISE; END IF; END;
 BEGIN PERFORM public.mcp_write_insights_report(c,'jm','2026-11','manual:ba-seo-clicks','99','82',false,true); RAISE EXCEPTION 'Expected source lock failure'; EXCEPTION WHEN OTHERS THEN IF SQLERRM='Expected source lock failure' THEN RAISE; END IF; END;
END $$;
SET request.email='teammate@example.test';
DO $$ BEGIN
 BEGIN PERFORM public.mcp_write_insights_report('44556c46-9127-4b12-b14e-d6fee784afcf','jt',NULL,'layout','{"tabs":[]}',NULL,false,true); RAISE EXCEPTION 'Expected layout editor failure'; EXCEPTION WHEN OTHERS THEN IF SQLERRM='Expected layout editor failure' THEN RAISE; END IF; END;
END $$;
SET request.user_id='44444444-4444-4444-8444-444444444444';
DO $$ BEGIN
 IF (SELECT count(*) FROM public.insights_dashboard_changes)<>0 THEN RAISE EXCEPTION 'Unauthorized history read'; END IF;
 BEGIN PERFORM public.mcp_write_insights_report('44556c46-9127-4b12-b14e-d6fee784afcf','jt','monthly:november-2026','narrative','"forbidden"',NULL,false,true); RAISE EXCEPTION 'Expected membership failure'; EXCEPTION WHEN OTHERS THEN IF SQLERRM='Expected membership failure' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT fpa_dashboard_config->'qir:report-1:monthly:november-2026'->'narrative' FROM public.company_settings) IS NOT NULL THEN RAISE EXCEPTION 'Revert did not restore absent field'; END IF;
 IF (SELECT value FROM public.metric_manual_inputs WHERE metric_key='ba-seo-clicks')<>82 THEN RAISE EXCEPTION 'Failed write mutated source'; END IF;
 IF (SELECT count(*) FROM public.insights_dashboard_changes)<>4 THEN RAISE EXCEPTION 'Unexpected audit count'; END IF;
END $$;
SELECT 'Insights report transaction, audit, revert, locks and tenant-isolation assertions passed' AS result;
