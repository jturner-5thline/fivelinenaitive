DO $$ BEGIN IF current_database()<>'insights_guard_test' THEN RAISE EXCEPTION 'Use isolated insights_guard_test only'; END IF; END $$;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.user_id',true),'')::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('email',current_setting('request.email',true),'client_id',current_setting('request.client_id',true)) $$;
GRANT USAGE ON SCHEMA public,auth TO authenticated,anon,service_role;
CREATE TABLE public.companies(id uuid PRIMARY KEY);
CREATE TABLE public.company_members(user_id uuid,company_id uuid);
GRANT SELECT ON public.company_members TO authenticated;
CREATE FUNCTION public.is_company_member(u uuid,c uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT 1 FROM public.company_members WHERE user_id=u AND company_id=c) $$;
CREATE TABLE public.company_settings(company_id uuid PRIMARY KEY,fpa_dashboard_config jsonb,updated_at timestamptz);
CREATE TABLE public.insights_report_submissions(company_id uuid,report_key text,period_key text,status text,submitted_by uuid,submitted_by_name text,submitted_at timestamptz,content_snapshot jsonb,unsubmitted_by uuid,unsubmitted_by_name text,unsubmitted_at timestamptz,updated_at timestamptz,UNIQUE(company_id,report_key,period_key));
CREATE TABLE public.metric_manual_inputs(company_id uuid,user_id uuid,metric_key text,month_key text,value numeric,updated_at timestamptz,UNIQUE(company_id,metric_key,month_key));
CREATE TABLE public.qir_section_notes(company_id uuid,report_key text,section_key text,body text,updated_by uuid,updated_at timestamptz,UNIQUE(company_id,report_key,section_key));
INSERT INTO public.companies VALUES('44556c46-9127-4b12-b14e-d6fee784afcf'),('33333333-3333-4333-8333-333333333333');
INSERT INTO public.company_members VALUES('11111111-1111-4111-8111-111111111111','44556c46-9127-4b12-b14e-d6fee784afcf'),('22222222-2222-4222-8222-222222222222','44556c46-9127-4b12-b14e-d6fee784afcf');
INSERT INTO public.company_settings VALUES('44556c46-9127-4b12-b14e-d6fee784afcf','{}',now());

CREATE TABLE public.qir_report_versions(id uuid DEFAULT gen_random_uuid(),company_id uuid,report_key text,period_key text,content jsonb,source text,saved_by uuid,saved_by_name text,created_at timestamptz DEFAULT now());
CREATE TABLE public.custom_metrics(id uuid PRIMARY KEY,user_id uuid,company_id uuid,name text,description text,formula jsonb,result_type text,format_options jsonb,updated_at timestamptz);
CREATE TABLE public.insights_agenda(company_id uuid,user_id uuid,period_type text,period_key text,content_json jsonb,updated_at timestamptz,UNIQUE(company_id,period_type,period_key));
CREATE TABLE public.dashboard_grid_layouts(company_id uuid,dashboard_id text,layout jsonb,UNIQUE(company_id,dashboard_id));
CREATE FUNCTION public.save_dashboard_grid_layout(c uuid,k text,v jsonb) RETURNS void LANGUAGE sql AS $$ INSERT INTO public.dashboard_grid_layouts VALUES(c,k,v) ON CONFLICT(company_id,dashboard_id) DO UPDATE SET layout=excluded.layout $$;
GRANT SELECT ON public.company_settings,public.custom_metrics,public.insights_report_submissions,public.insights_agenda,public.dashboard_grid_layouts TO authenticated;
CREATE TABLE public.quickbooks_guard_sentinel(value numeric);
CREATE TABLE public.qbo_guard_sentinel(value numeric);
CREATE TABLE public.harvest_guard_sentinel(value numeric);
INSERT INTO public.quickbooks_guard_sentinel VALUES(100);INSERT INTO public.qbo_guard_sentinel VALUES(200);INSERT INTO public.harvest_guard_sentinel VALUES(10);
\ir ../../../../../drizzle/migrations/0110_insights_report_mcp_audit.sql
\ir ../../../../../drizzle/migrations/0111_insights_report_write_validation.sql
\ir ../../../../../drizzle/migrations/0112_insights_report_explicit_kpi_selection.sql
\ir ../../../../../drizzle/migrations/0113_insights_drafts_overrides_and_locks.sql
\ir ../../../../../drizzle/migrations/0114_insights_history_and_formula_operations.sql
\ir ../../../../../drizzle/migrations/0115_insights_audited_page_editing.sql
\ir ../../../../../drizzle/migrations/0116_insights_guarded_saves_provider_protection.sql
