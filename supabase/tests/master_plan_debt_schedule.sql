-- Run from the project root against an EMPTY throwaway Postgres only (creates stand-in tables and roles).
\set ON_ERROR_STOP on
CREATE ROLE authenticated;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('email', current_setting('test.email', true)) $$;
GRANT USAGE ON SCHEMA auth, public TO authenticated;
CREATE TABLE public.company_members(user_id uuid, company_id uuid);
INSERT INTO company_members VALUES
  ('00000000-0000-0000-0000-000000000001','44556c46-9127-4b12-b14e-d6fee784afcf'),
  ('00000000-0000-0000-0000-000000000002','44556c46-9127-4b12-b14e-d6fee784afcf');
CREATE TABLE public.insights_metric_targets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, owner_user_id uuid, metric_key text, metric_label text, period_month text, target_value numeric NOT NULL, scenario text NOT NULL DEFAULT 'operating', updated_at timestamptz DEFAULT now(), UNIQUE(company_id,metric_key,period_month,scenario),
 -- The scope rule as it stands before this migration (0142/0143).
 CONSTRAINT insights_metric_targets_scenario_scope CHECK (scenario = 'operating' OR (metric_key ~ '^plan:(financials|finserv-financial-metrics|consolidated-debt-pipeline):' AND metric_key !~ '^plan:financials:[a-z]+:ttm-' AND metric_key !~ '^plan:financials:firm:')));
CREATE TABLE public.master_plan_mcp_audit(company_id uuid,user_id uuid,kind text,cell_key text,period text,before_value numeric,after_value numeric,change_reason text,scenario text);
CREATE TABLE public.monthly_entity_headcount(id uuid, company_id uuid, realm_id text, month date, headcount numeric, updated_by uuid, updated_at timestamptz);
GRANT SELECT, INSERT, UPDATE, DELETE ON company_members, insights_metric_targets, master_plan_mcp_audit, monthly_entity_headcount TO authenticated;

-- Figures already saved before the migration, including the shared Debt Service value.
INSERT INTO insights_metric_targets(company_id,metric_key,period_month,target_value) VALUES
 ('44556c46-9127-4b12-b14e-d6fee784afcf','plan:financials:firm:debt-service','2027-01',4200),
 ('44556c46-9127-4b12-b14e-d6fee784afcf','plan:financials:firm:opex-core','2027-01',100);
CREATE TABLE before_rows AS SELECT * FROM insights_metric_targets;

\i drizzle/migrations/0154_master_plan_debt_schedule.sql

CREATE FUNCTION t(cond boolean, name text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', name; END IF; RAISE NOTICE 'pass: %', name; END $$;
-- Connector save.
CREATE FUNCTION w(k text, p text, sc text DEFAULT 'operating', val numeric DEFAULT 5, dry boolean DEFAULT false) RETURNS text LANGUAGE plpgsql AS $$ BEGIN
 PERFORM public.mcp_write_master_plan('targets', jsonb_build_array(jsonb_build_object('metric_key',k,'period',p,'value',val,'metric_label','x')), dry, true, 'why', sc); RETURN 'ok';
 EXCEPTION WHEN others THEN RETURN SQLERRM; END $$;
-- Direct save, as the screen does it.
CREATE FUNCTION d(k text, p text, val numeric, sc text DEFAULT 'operating') RETURNS text LANGUAGE plpgsql AS $$ BEGIN
 INSERT INTO insights_metric_targets(company_id,owner_user_id,metric_key,metric_label,period_month,target_value,scenario)
 VALUES ('44556c46-9127-4b12-b14e-d6fee784afcf', auth.uid(), k, 'x', p, val, sc)
 ON CONFLICT (company_id,metric_key,period_month,scenario) DO UPDATE SET target_value = excluded.target_value;
 RETURN 'ok'; EXCEPTION WHEN others THEN RETURN SQLERRM; END $$;
CREATE FUNCTION v(k text, p text, sc text) RETURNS numeric LANGUAGE sql AS $$ SELECT target_value FROM public.insights_metric_targets WHERE metric_key=k AND period_month=p AND scenario=sc $$;

SELECT t((SELECT count(*) FROM (SELECT * FROM insights_metric_targets EXCEPT SELECT * FROM before_rows) x) = 0 AND (SELECT count(*) FROM insights_metric_targets) = 2, 'migration changes no saved figure');

SET ROLE authenticated;
SET test.uid = '00000000-0000-0000-0000-000000000001';
SET test.email = 'jturner@5thline.co';

SELECT t(bool_and(w('plan:financials:debt-schedule:'||r,'2027-01',sc)='ok'), 'all 27 entered rows save in both plans')
FROM unnest(ARRAY['amex-loc-balance','amex-loc-payments','headway-balance','headway-payments','mt-loc-balance','mt-loc-payments','revenued-sbg-balance','revenued-sbg-payments','sba-loan-balance','sba-loan-payments','jt-note-balance','jt-note-payments','jm-note-balance','jm-note-payments','scott-w-note-balance','scott-w-note-payments','credit-cards-balance','credit-cards-expense-payments','credit-cards-additional-payments','niki-backpay-balance','niki-backpay-payments','flor-backpay-balance','flor-backpay-payments','paz-backpay-balance','paz-backpay-payments','scott-backpay-balance','scott-backpay-payments']) r, unnest(ARRAY['operating','reach']) sc;
SELECT t((SELECT count(*) FROM master_plan_mcp_audit WHERE scenario='reach') = 27 AND (SELECT count(*) FROM master_plan_mcp_audit WHERE scenario='operating') = 27, 'each audit entry records the plan');
SELECT t(w('plan:financials:debt-schedule:headway-payments','2027-02','reach',9)='ok' AND v('plan:financials:debt-schedule:headway-payments','2027-02','reach')=9 AND v('plan:financials:debt-schedule:headway-payments','2027-02','operating') IS NULL, 'plans stored apart');
SELECT t(w('plan:financials:debt-schedule:'||r,'2027-01')='Calculated Debt Schedule rows cannot be written', 'calculated refused: '||r)
FROM unnest(ARRAY['credit-cards-payments','employee-backpay-balance','employee-backpay-payments','total-debt-balance','total-debt-payments']) r;
SELECT t(d('plan:financials:debt-schedule:total-debt-balance','2027-01',1) LIKE '%master_plan_debt_schedule_cells%' AND d('plan:financials:debt-schedule:made-up','2027-01',1) LIKE '%master_plan_debt_schedule_cells%', 'screen path refuses calculated and unknown rows');
SELECT t(w('plan:financials:debt-schedule:made-up','2027-01')='Invalid Master Plan metric key', 'unknown row refused');
SELECT t(w('plan:financials:debt-schedule:amex-loc-balance','2027-Q1') LIKE 'Debt Schedule rows are entered monthly%' AND w('plan:financials:firm:debt-service-override','2027-Q1') LIKE 'OPEX & Partner Comp rows%'
  AND d('plan:financials:debt-schedule:amex-loc-balance','2027-Q1',1) LIKE '%master_plan_debt_schedule_cells%' AND d('plan:financials:firm:debt-service-override','2027-Q1',1) LIKE '%master_plan_debt_schedule_cells%', 'quarters refused on both paths');
SELECT t(w('plan:financials:debt-schedule:amex-loc-payments','2027-03','operating',-1) LIKE '%zero or positive' AND d('plan:financials:firm:debt-service-override','2027-03',-1) LIKE '%master_plan_debt_schedule_cells%', 'negatives refused');
SELECT t(w('plan:financials:debt-schedule:amex-loc-balance','2027-03','operating',0)='ok', 'paid-off balance of 0 saves');

SELECT t(w('plan:financials:firm:debt-service-override','2027-01','reach',0)='ok' AND v('plan:financials:firm:debt-service-override','2027-01','reach')=0 AND v('plan:financials:firm:debt-service-override','2027-01','operating') IS NULL, 'override of 0 saves to Reach only');
SELECT t(d('plan:financials:firm:debt-service-override','2027-01',7)='ok' AND v('plan:financials:firm:debt-service-override','2027-01','reach')=0, 'screen sets the Operating override separately');
SELECT t(w('plan:financials:firm:debt-service-override','2027-01','reach',NULL)='ok' AND v('plan:financials:firm:debt-service-override','2027-01','reach') IS NULL AND v('plan:financials:firm:debt-service-override','2027-01','operating')=7, 'null removes that plan''s override only');
SELECT t(w('plan:financials:firm:debt-service-override','2027-02','reach',3,true)='ok' AND v('plan:financials:firm:debt-service-override','2027-02','reach') IS NULL, 'dry run writes nothing');
SELECT t(v('plan:financials:firm:debt-service','2027-01','operating')=4200 AND v('plan:financials:firm:opex-core','2027-01','operating')=100, 'saved shared rows unchanged');
SELECT t(d('plan:financials:firm:debt-service','2027-01',4200,'reach') LIKE '%scenario_scope%' AND d('plan:financials:firm:opex-core','2027-01',1,'reach') LIKE '%scenario_scope%', 'shared rows still have no Reach copy');
SELECT t(w('plan:financials:firm:debt-service','2027-04','reach',11)='ok' AND v('plan:financials:firm:debt-service','2027-04','operating')=11, 'the published connector still works');

SET test.uid = '00000000-0000-0000-0000-000000000002';
SET test.email = 'member@5thline.co';
SELECT t(w('plan:financials:debt-schedule:amex-loc-balance','2027-05')='Master Plan editor access required', 'non-editors refused by the connector path');
