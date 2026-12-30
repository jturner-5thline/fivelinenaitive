-- Run from the project root against an EMPTY throwaway Postgres only (creates stand-in tables and roles).
\set ON_ERROR_STOP on
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('email', current_setting('test.email', true)) $$;
GRANT USAGE ON SCHEMA auth, public TO authenticated;
CREATE TABLE public.companies(id uuid PRIMARY KEY);
INSERT INTO companies VALUES ('44556c46-9127-4b12-b14e-d6fee784afcf'), ('99999999-9999-9999-9999-999999999999');
CREATE TABLE public.company_members(user_id uuid, company_id uuid);
INSERT INTO company_members VALUES
  ('00000000-0000-0000-0000-000000000001','44556c46-9127-4b12-b14e-d6fee784afcf'),
  ('00000000-0000-0000-0000-000000000002','44556c46-9127-4b12-b14e-d6fee784afcf'),
  ('00000000-0000-0000-0000-000000000003','99999999-9999-9999-9999-999999999999');
CREATE TABLE public.insights_metric_targets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, owner_user_id uuid, metric_key text, metric_label text, period_month text, target_value numeric, scenario text NOT NULL DEFAULT 'operating', updated_at timestamptz DEFAULT now(), UNIQUE(company_id,metric_key,period_month,scenario));
CREATE TABLE public.master_plan_mcp_audit(company_id uuid,user_id uuid,kind text CONSTRAINT master_plan_mcp_audit_kind_check CHECK (kind IN ('targets','headcount')),cell_key text,period text,before_value numeric,after_value numeric,change_reason text,scenario text);
CREATE TABLE public.monthly_entity_headcount(id uuid, company_id uuid, realm_id text, month date, headcount numeric, updated_by uuid, updated_at timestamptz);
GRANT SELECT, INSERT, UPDATE, DELETE ON company_members, insights_metric_targets, master_plan_mcp_audit, monthly_entity_headcount TO authenticated;
ALTER TABLE master_plan_mcp_audit ENABLE ROW LEVEL SECURITY;
CREATE POLICY audit_read ON master_plan_mcp_audit FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY audit_insert ON master_plan_mcp_audit FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid() AND auth.jwt()->>'email' IN ('jturner@5thline.co','jmoffitt@5thline.co','ffustinoni@5thline.co'));

\i drizzle/migrations/0153_master_plan_brand_awareness.sql

CREATE FUNCTION t(cond boolean, name text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', name; END IF; RAISE NOTICE 'pass: %', name; END $$;
-- Direct save, as the screen does it.
CREATE FUNCTION d(k text, p text, val numeric) RETURNS text LANGUAGE plpgsql AS $$ BEGIN
 INSERT INTO insights_metric_targets(company_id,owner_user_id,metric_key,metric_label,period_month,target_value,scenario)
 VALUES ('44556c46-9127-4b12-b14e-d6fee784afcf', auth.uid(), 'plan:brand-awareness:'||k, 'x', p, val, 'operating')
 ON CONFLICT (company_id,metric_key,period_month,scenario) DO UPDATE SET target_value = excluded.target_value;
 RETURN 'ok'; EXCEPTION WHEN others THEN RETURN SQLERRM; END $$;
-- Connector save.
CREATE FUNCTION r(items jsonb, dry boolean DEFAULT false, sc text DEFAULT 'operating') RETURNS text LANGUAGE plpgsql AS $$ BEGIN
 RETURN public.mcp_write_master_plan('targets', items, dry, true, 'why', sc)::text;
 EXCEPTION WHEN others THEN RETURN SQLERRM; END $$;
CREATE FUNCTION cell(k text, p text, v numeric DEFAULT 5) RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_build_object('metric_key', k, 'period', p, 'value', v, 'metric_label', 'x') $$;
CREATE FUNCTION cad(k text) RETURNS text LANGUAGE sql AS $$ SELECT cadence FROM public.master_plan_row_settings WHERE metric_key = 'plan:brand-awareness:'||k $$;

SELECT t((SELECT string_agg(split_part(metric_key,':',3)||'='||cadence, ',' ORDER BY metric_key) FROM master_plan_row_settings) =
 'ai-search-readiness-score=monthly,blog-posts-published=monthly,brand-perception=semiannual,contacts-added-to-sequences=monthly,deal-announcements=annual,email-campaign-deals-on-board=quarterly,email-clickthrough-rate=quarterly,email-open-rate=quarterly,inbound-deals-on-board=quarterly,industry-research-reports=quarterly,linkedin-followers=quarterly,market-awareness-score=quarterly,referrals-added=monthly,seo-clicks=monthly', '14 rows seeded with the requested cadences');
SELECT t((SELECT count(*) FROM insights_metric_targets) = 0, 'no targets written');

SET ROLE authenticated;
SET test.uid = '00000000-0000-0000-0000-000000000001';
SET test.email = 'jturner@5thline.co';
SELECT t(d('seo-clicks','2027-01',5)='ok' AND d('email-open-rate','2027-Q1',22.5)='ok' AND d('brand-perception','2027-H1',3)='ok' AND d('deal-announcements','2027',4)='ok', 'each cadence saves its own periods');
SELECT t(d('seo-clicks','2027-Q1',5) LIKE '%entered monthly%' AND d('email-open-rate','2027-01',5) LIKE '%entered quarterly%' AND d('brand-perception','2027',5) LIKE '%entered semiannual%' AND d('deal-announcements','2027-H1',5) LIKE '%entered annual%', 'other periods refused');
SELECT t(d('email-open-rate','2027-Q2',101) LIKE 'Percent%' AND d('seo-clicks','2027-02',-1) LIKE '%zero or positive' AND d('market-awareness-score','2027-Q1',1.234) LIKE '%2 decimals' AND d('market-awareness-score','2027-Q1',1.23)='ok' AND d('made-up','2027-01',1) LIKE 'Unknown Brand Awareness row%', 'value limits');

SELECT t(r(jsonb_build_array(cell('plan:brand-awareness:brand-perception','2027-H2'), cell('plan:brand-awareness:deal-announcements','2028'))) LIKE '%"updated": 2%', 'connector writes half-year and year periods');
SELECT t(r(jsonb_build_array(cell('plan:financials:debt:revenue','2027-H1')))='Invalid plan period' AND r(jsonb_build_array(cell('plan:financials:debt:revenue','2027')))='Invalid plan period', 'half-year and year stay Brand Awareness only');
SELECT t(r(jsonb_build_array(cell('plan:financials:debt:revenue','2027-01'), cell('plan:financials:debt:revenue','2027-Q1'))) LIKE '%"updated": 2%', 'existing rows unchanged');
SELECT t(r(jsonb_build_array(cell('plan:brand-awareness:seo-clicks','2027-Q1')), true) LIKE '%entered monthly%', 'dry run refuses a mismatched period');
SELECT t(r(jsonb_build_array(cell('plan:brand-awareness:seo-clicks','2027-03')), false, 'reach') LIKE 'Reach plans%', 'no Reach plan');
SELECT t(r(jsonb_build_array(cell('plan:brand-awareness:made-up','2027-03')))='Invalid Master Plan metric key', 'unknown brand key refused');

-- Cadence and a value at the new cadence in one batch.
SELECT t(r(jsonb_build_array(jsonb_build_object('metric_key','plan:brand-awareness:linkedin-followers','cadence','monthly'), cell('plan:brand-awareness:linkedin-followers','2027-02',100)), true) LIKE '%"would_update": 2%' AND cad('linkedin-followers')='quarterly', 'preview changes nothing');
SELECT t(r(jsonb_build_array(jsonb_build_object('metric_key','plan:brand-awareness:linkedin-followers','cadence','monthly'), cell('plan:brand-awareness:linkedin-followers','2027-02',100))) LIKE '%"updated": 2%' AND cad('linkedin-followers')='monthly', 'cadence and value saved together');
SELECT t((SELECT count(*)=1 AND min(before_value)=3 AND min(after_value)=1 AND min(change_reason)='why' FROM master_plan_mcp_audit WHERE kind='cadence'), 'cadence change audited once');
SELECT t(r(jsonb_build_array(jsonb_build_object('metric_key','plan:brand-awareness:linkedin-followers','cadence','monthly'))) LIKE '%"unchanged": 1%' AND (SELECT count(*) FROM master_plan_mcp_audit WHERE kind='cadence')=1, 'same cadence is a no-op');
SELECT t(r(jsonb_build_array(jsonb_build_object('metric_key','plan:brand-awareness:linkedin-followers','cadence','weekly'))) LIKE 'Cadence must be%', 'bad cadence refused');

-- A failed item rolls the cadence change back.
SELECT t(r(jsonb_build_array(jsonb_build_object('metric_key','plan:brand-awareness:blog-posts-published','cadence','annual'), cell('plan:brand-awareness:seo-clicks','2027-H1'))) LIKE '%entered monthly%' AND cad('blog-posts-published')='monthly', 'batch is atomic');

-- Old-cadence values survive a change and can still be cleared.
UPDATE master_plan_row_settings SET cadence='quarterly' WHERE metric_key='plan:brand-awareness:seo-clicks';
SELECT t((SELECT target_value=5 FROM insights_metric_targets WHERE metric_key='plan:brand-awareness:seo-clicks' AND period_month='2027-01'), 'old value kept');
SELECT t((SELECT count(*) FROM master_plan_mcp_audit WHERE kind='cadence' AND cell_key='plan:brand-awareness:seo-clicks')=1, 'screen cadence change audited');
SELECT t(r(jsonb_build_array(cell('plan:brand-awareness:seo-clicks','2027-01', NULL))) LIKE '%"updated": 1%', 'old value can be cleared');

-- Workspace member who is not an editor: reads, cannot change cadence.
SET test.uid = '00000000-0000-0000-0000-000000000002';
SET test.email = 'member@5thline.co';
UPDATE master_plan_row_settings SET cadence='annual';
SELECT t((SELECT count(*) FROM master_plan_row_settings WHERE cadence='annual')=1, 'non-editor cannot change cadence');
SELECT t(r(jsonb_build_array(cell('plan:brand-awareness:blog-posts-published','2027-01'))) = 'Master Plan editor access required', 'non-editor cannot save through the connector');
-- Another workspace sees nothing.
SET test.uid = '00000000-0000-0000-0000-000000000003';
SET test.email = 'jturner@5thline.co';
SELECT t((SELECT count(*) FROM master_plan_row_settings)=0, 'other workspace sees no settings');
RESET ROLE;
