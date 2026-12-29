-- Run from the project root against an EMPTY throwaway Postgres only (creates stand-in tables).
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '00000000-0000-0000-0000-000000000001'::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"email":"jturner@5thline.co"}'::jsonb $$;
CREATE TABLE public.company_members(user_id uuid, company_id uuid);
INSERT INTO company_members VALUES ('00000000-0000-0000-0000-000000000001','44556c46-9127-4b12-b14e-d6fee784afcf');
CREATE TABLE public.insights_metric_targets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, owner_user_id uuid, metric_key text, metric_label text, period_month text, target_value numeric, scenario text, updated_at timestamptz DEFAULT now(), UNIQUE(company_id,metric_key,period_month,scenario));
CREATE TABLE public.master_plan_mcp_audit(company_id uuid,user_id uuid,kind text,cell_key text,period text,before_value numeric,after_value numeric,change_reason text,scenario text);
CREATE TABLE public.monthly_entity_headcount(id uuid, company_id uuid, realm_id text, month date, headcount numeric, updated_by uuid, updated_at timestamptz);
\i drizzle/migrations/0152_master_plan_cash_balance_rows.sql
CREATE FUNCTION w(k text, p text, sc text DEFAULT 'operating', val numeric DEFAULT 5) RETURNS text LANGUAGE plpgsql AS $$ BEGIN
 PERFORM public.mcp_write_master_plan('targets', jsonb_build_array(jsonb_build_object('metric_key',k,'period',p,'value',val,'metric_label','x')), false, true, NULL, sc); RETURN 'ok';
 EXCEPTION WHEN others THEN RETURN SQLERRM; END $$;
CREATE FUNCTION t(cond boolean, name text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', name; END IF; RAISE NOTICE 'pass: %', name; END $$;
SELECT t(bool_and(w('plan:financials:'||s||':ending-cash-balance','2027-01',sc)='ok'), 'ending cash saves in all units and scenarios') FROM unnest(ARRAY['consolidated','finserv','debt','tech']) s, unnest(ARRAY['operating','reach']) sc;
SELECT t(w('plan:financials:consolidated:adjusted-free-cash-balance','2027-01','operating',-10)='ok' AND w('plan:financials:consolidated:adjusted-free-cash-balance','2027-01','reach',20)='ok', 'adjusted free cash saves per scenario');
SELECT t((SELECT string_agg(target_value::text,',' ORDER BY scenario) FROM insights_metric_targets WHERE metric_key='plan:financials:consolidated:adjusted-free-cash-balance')='-10,20', 'scenarios stored apart');
SELECT t(w('plan:consolidated-debt-pipeline:channel-revenue','2027-01','reach')='ok' AND w('plan:consolidated-debt-pipeline:channel-revenue','2027-01')='ok', 'channel revenue saves');
SELECT t(w('plan:financials:consolidated:adjusted-free-cash-balance','2027-Q1') LIKE 'Cash balance rows%' AND w('plan:financials:tech:ending-cash-balance','2027-Q1') LIKE 'Cash balance rows%', 'quarters refused');
SELECT t(w('plan:financials:'||s||':adjusted-free-cash-balance','2027-01')='Invalid Master Plan metric key', 'adjusted refused outside consolidated: '||s) FROM unnest(ARRAY['finserv','debt','tech','firm']) s;
SELECT t(w('plan:financials:firm:ending-cash-balance','2027-01')='Invalid Master Plan metric key', 'no firm ending cash');
SELECT t(w('plan:financials:debt:revenue','2027-Q1')='ok' AND w('plan:financials:debt:cashflow-from-ops','2027-Q1') LIKE 'Cashflow from Ops%', 'existing rules unchanged');
