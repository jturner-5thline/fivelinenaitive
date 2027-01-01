-- Run from the project root against an EMPTY throwaway Postgres only (creates stand-in tables and roles).
-- Policies below are copied from the live database as they stood before 0155.
\set ON_ERROR_STOP on
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('email', current_setting('test.email', true)) $$;
GRANT USAGE ON SCHEMA auth, public TO anon, authenticated, service_role;

-- Workspace A is 5th Line, B is another workspace.
\set A '44556c46-9127-4b12-b14e-d6fee784afcf'
\set B '99999999-9999-9999-9999-999999999999'
CREATE TABLE public.companies(id uuid PRIMARY KEY);
INSERT INTO companies VALUES (:'A'), (:'B');
CREATE TABLE public.company_members(user_id uuid, company_id uuid, role text DEFAULT 'member', UNIQUE(company_id,user_id));
-- 1 editor in A, 2 member of A, 3 member of B only, 4 former member of A, 5 no workspace, 6 member of A and B.
INSERT INTO company_members(user_id,company_id) VALUES
 ('00000000-0000-0000-0000-000000000001', :'A'), ('00000000-0000-0000-0000-000000000002', :'A'),
 ('00000000-0000-0000-0000-000000000003', :'B'),
 ('00000000-0000-0000-0000-000000000006', :'A'), ('00000000-0000-0000-0000-000000000006', :'B');
CREATE FUNCTION public.get_user_company_id(_user_id uuid) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$ SELECT company_id FROM public.company_members WHERE user_id = _user_id LIMIT 1 $$;
CREATE FUNCTION public.get_user_company_ids(_user_id uuid) RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$ SELECT COALESCE(array_agg(company_id), '{}') FROM public.company_members WHERE user_id = _user_id $$;
ALTER TABLE company_members ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members can view company members" ON company_members FOR SELECT USING (company_id = get_user_company_id(auth.uid()));

CREATE TABLE public.insights_metric_targets(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_user_id uuid NOT NULL, company_id uuid REFERENCES companies(id) ON DELETE CASCADE,
 metric_key text NOT NULL, metric_label text NOT NULL, period_month text, target_value numeric NOT NULL,
 scenario text NOT NULL DEFAULT 'operating' CHECK (scenario IN ('operating','reach')), updated_at timestamptz DEFAULT now(),
 -- The scope rule as it stood before 0154, which replaces it.
 CONSTRAINT insights_metric_targets_scenario_scope CHECK (scenario = 'operating' OR (metric_key ~ '^plan:(financials|finserv-financial-metrics|consolidated-debt-pipeline):' AND metric_key !~ '^plan:financials:[a-z]+:ttm-' AND metric_key !~ '^plan:financials:firm:')));
CREATE UNIQUE INDEX insights_metric_targets_company_metric_period_scenario_uidx ON insights_metric_targets (company_id, metric_key, period_month, scenario) NULLS NOT DISTINCT;
ALTER TABLE insights_metric_targets ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Org members delete metric targets" ON insights_metric_targets FOR DELETE TO authenticated USING (company_id IS NOT NULL AND company_id IN (SELECT company_members.company_id FROM company_members WHERE company_members.user_id = auth.uid()));
CREATE POLICY "Org members insert metric targets" ON insights_metric_targets FOR INSERT TO authenticated WITH CHECK (company_id IS NOT NULL AND company_id IN (SELECT company_members.company_id FROM company_members WHERE company_members.user_id = auth.uid()));
CREATE POLICY "Org members read metric targets" ON insights_metric_targets FOR SELECT TO authenticated USING (company_id IS NOT NULL AND company_id IN (SELECT company_members.company_id FROM company_members WHERE company_members.user_id = auth.uid()));
CREATE POLICY "Org members update metric targets" ON insights_metric_targets FOR UPDATE TO authenticated USING (company_id IS NOT NULL AND company_id IN (SELECT company_members.company_id FROM company_members WHERE company_members.user_id = auth.uid())) WITH CHECK (company_id IS NOT NULL AND company_id IN (SELECT company_members.company_id FROM company_members WHERE company_members.user_id = auth.uid()));
CREATE POLICY "Owners manage metric targets" ON insights_metric_targets FOR ALL TO authenticated USING (owner_user_id = auth.uid()) WITH CHECK (owner_user_id = auth.uid());

CREATE TABLE public.master_plan_mcp_audit(company_id uuid,user_id uuid,kind text CONSTRAINT master_plan_mcp_audit_kind_check CHECK (kind IN ('targets','headcount')),cell_key text,period text,before_value numeric,after_value numeric,change_reason text,scenario text);
ALTER TABLE master_plan_mcp_audit ENABLE ROW LEVEL SECURITY;
CREATE POLICY master_plan_audit_insert ON master_plan_mcp_audit FOR INSERT TO authenticated WITH CHECK (user_id=auth.uid() AND company_id=:'A' AND lower(coalesce(auth.jwt()->>'email','')) IN ('jturner@5thline.co','jmoffitt@5thline.co','ffustinoni@5thline.co') AND EXISTS (SELECT 1 FROM company_members cm WHERE cm.user_id=auth.uid() AND cm.company_id=master_plan_mcp_audit.company_id));
CREATE TABLE public.monthly_entity_headcount(id uuid, company_id uuid, realm_id text, month date, headcount numeric, updated_by uuid, updated_at timestamptz);
GRANT SELECT, INSERT, UPDATE, DELETE ON company_members, master_plan_mcp_audit, monthly_entity_headcount TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON insights_metric_targets TO anon, authenticated, service_role;

\i drizzle/migrations/0153_master_plan_brand_awareness.sql
\i drizzle/migrations/0154_master_plan_debt_schedule.sql

CREATE FUNCTION t(cond boolean, name text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', name; END IF; RAISE NOTICE 'pass: %', name; END $$;
-- Run a statement as the current role: rows affected, or the error.
CREATE FUNCTION x(q text) RETURNS text LANGUAGE plpgsql AS $$ DECLARE n int; BEGIN EXECUTE q; GET DIAGNOSTICS n = ROW_COUNT; RETURN n::text; EXCEPTION WHEN others THEN RETURN SQLERRM; END $$;
-- Insert (or upsert, as the screens do) a target as the signed-in user.
CREATE FUNCTION ins(ws uuid, k text, val numeric, p text DEFAULT '2027-01', sc text DEFAULT 'operating', upsert boolean DEFAULT true) RETURNS text LANGUAGE sql AS $$
 SELECT x(format('INSERT INTO insights_metric_targets(company_id,owner_user_id,metric_key,metric_label,period_month,target_value,scenario) VALUES (%L,%L,%L,''x'',%L,%s,%L) %s',
  ws, auth.uid(), k, p, val, sc, CASE WHEN upsert THEN 'ON CONFLICT (company_id,metric_key,period_month,scenario) DO UPDATE SET company_id=excluded.company_id, owner_user_id=excluded.owner_user_id, target_value=excluded.target_value' ELSE '' END)) $$;
CREATE FUNCTION upd(k text, setting text) RETURNS text LANGUAGE sql AS $$ SELECT x(format('UPDATE insights_metric_targets SET %s WHERE metric_key=%L', setting, k)) $$;
CREATE FUNCTION del(k text) RETURNS text LANGUAGE sql AS $$ SELECT x(format('DELETE FROM insights_metric_targets WHERE metric_key=%L', k)) $$;
CREATE FUNCTION seen(ws uuid) RETURNS bigint LANGUAGE sql AS $$ SELECT count(*) FROM insights_metric_targets WHERE company_id=ws $$;
CREATE FUNCTION mcp(k text, val numeric, p text DEFAULT '2027-01', sc text DEFAULT 'operating') RETURNS text LANGUAGE sql AS $$
 SELECT x(format('SELECT public.mcp_write_master_plan(''targets'', %L::jsonb, false, true, ''why'', %L)', jsonb_build_array(jsonb_build_object('metric_key',k,'period',p,'value',val,'metric_label','x')), sc)) $$;
CREATE FUNCTION denied(r text) RETURNS boolean LANGUAGE sql AS $$ SELECT r LIKE '%row-level security%' $$;

-- Figures saved before the fix: the editor's, a former member's, one in B.
INSERT INTO insights_metric_targets(owner_user_id,company_id,metric_key,metric_label,period_month,target_value) VALUES
 ('00000000-0000-0000-0000-000000000001', :'A', 'editor-row', 'x', '2027-01', 10),
 ('00000000-0000-0000-0000-000000000004', :'A', 'former-row', 'x', '2027-01', 20),
 ('00000000-0000-0000-0000-000000000003', :'B', 'b-row', 'x', '2027-01', 30);

------------------------------------------------------------------ BEFORE: the gap (rolled back)
BEGIN;
SET ROLE authenticated;
SET test.uid = '00000000-0000-0000-0000-000000000003';
SELECT t(ins(:'A','intruder',1,'2027-01','operating',false)='1', 'BEFORE: non-member can insert into A');
SELECT t(upd('intruder','target_value=2')='1', 'BEFORE: non-member can update the row it added to A');
SELECT t(seen(:'A')=1, 'BEFORE: non-member reads only the A row it owns');
SELECT t(upd('editor-row','target_value=0')='0' AND del('editor-row')='0', 'BEFORE: non-member cannot touch a row someone else saved');
SELECT t(upd('b-row',format('company_id=%L', :'A'))='1', 'BEFORE: non-member can move its own row into A');
SELECT t(del('intruder')='1', 'BEFORE: non-member can delete its row in A');
SET test.uid = '00000000-0000-0000-0000-000000000004';
SELECT t(seen(:'A')=1 AND upd('former-row','target_value=99')='1' AND del('former-row')='1', 'BEFORE: removed member still reads, changes and deletes rows they saved');
SET test.uid = '00000000-0000-0000-0000-000000000002';
SELECT t(upd('editor-row',format('company_id=%L, owner_user_id=%L', :'B', auth.uid()))='1', 'BEFORE: member of A can push a row into a workspace they are not in');
ROLLBACK;

CREATE TABLE before_rows AS SELECT * FROM insights_metric_targets;
\i drizzle/migrations/0155_plan_targets_require_workspace_membership.sql
SELECT t((SELECT count(*) FROM (SELECT * FROM insights_metric_targets EXCEPT SELECT * FROM before_rows) d)=0 AND (SELECT count(*) FROM insights_metric_targets)=3, 'migration changes no row');

------------------------------------------------------------------ AFTER
SET ROLE authenticated;
-- Non-member of A (member of B).
SET test.uid = '00000000-0000-0000-0000-000000000003';
SELECT t(denied(ins(:'A','intruder',1,'2027-01','operating',false)) AND denied(ins(:'A','intruder',1)), 'non-member cannot insert or upsert into A');
SELECT t(denied(ins(:'A','editor-row',1)) AND upd('editor-row','target_value=0')='0' AND del('editor-row')='0', 'non-member cannot overwrite, update or delete in A');
SELECT t(denied(upd('b-row',format('company_id=%L', :'A'))) OR upd('b-row',format('company_id=%L', :'A')) LIKE '%cannot be moved%', 'non-member cannot move a row into A');
SELECT t(seen(:'A')=0, 'non-member reads nothing in A');
SELECT t(ins(:'B','b-row',31)='1' AND seen(:'B')=1, 'the same user still saves in their own workspace');
-- Former member of A.
SET test.uid = '00000000-0000-0000-0000-000000000004';
SELECT t(seen(:'A')=0 AND upd('former-row','target_value=99')='0' AND del('former-row')='0' AND denied(ins(:'A','former-row',99)), 'removed member can no longer read, change, delete or add');
-- No workspace at all.
SET test.uid = '00000000-0000-0000-0000-000000000005';
SELECT t(denied(ins(:'A','none',1)) AND denied(ins(NULL,'none',1)) AND seen(:'A')=0, 'user with no workspace writes nothing');

-- Ordinary member (not a Master Plan editor): as before.
SET test.uid = '00000000-0000-0000-0000-000000000002';
SET test.email = 'member@5thline.co';
SELECT t(ins(:'A','member-row',1)='1' AND ins(:'A','member-row',2)='1' AND upd('member-row','target_value=3')='1', 'member adds, re-saves and updates their own row');
SELECT t(ins(:'A','former-row',21)='1' AND upd('former-row','target_value=22')='1', 'member re-saves a colleague''s row, as before');
SELECT t(del('member-row')='1', 'member deletes their own row');
SELECT t(upd('former-row',format('company_id=%L', :'B')) LIKE '%cannot be moved%', 'member cannot move a row to another workspace');
SELECT t(upd('former-row','company_id=NULL') LIKE '%cannot be moved%', 'member cannot detach a row from its workspace');
SELECT t(mcp('plan:financials:consolidated:revenue',5) LIKE '%editor access required%', 'connector still refuses a non-editor');

-- A member of both workspaces: saves in both, moves in neither direction.
SET test.uid = '00000000-0000-0000-0000-000000000006';
SELECT t(ins(:'A','two-a',1)='1' AND ins(:'B','two-b',1)='1' AND ins(:'A','two-a',2)='1' AND ins(:'B','two-b',2)='1', 'member of two workspaces saves own rows in both');
SELECT t(upd('two-a',format('company_id=%L', :'B')) LIKE '%cannot be moved%' AND upd('two-b',format('company_id=%L', :'A')) LIKE '%cannot be moved%', 'and cannot move rows between them');

-- Approved Master Plan editor: screen path and connector.
SET test.uid = '00000000-0000-0000-0000-000000000001';
SET test.email = 'jturner@5thline.co';
SELECT t(ins(:'A','plan:financials:consolidated:revenue',100)='1' AND ins(:'A','plan:financials:consolidated:revenue',101)='1'
 AND ins(:'A','plan:financials:debt-schedule:amex-loc-balance',5,'2027-01','reach')='1'
 AND ins(:'A','plan:financials:firm:debt-service-override',0,'2027-01','reach')='1'
 AND ins(:'A','plan:brand-awareness:seo-clicks',7)='1', 'editor saves from the screen: Financials, Debt Schedule, override, Brand Awareness');
SELECT t(del('plan:financials:debt-schedule:amex-loc-balance')='1', 'editor clears a cell from the screen');
SELECT t(mcp('plan:financials:consolidated:revenue',102)='1' AND mcp('plan:financials:debt-schedule:headway-payments',9,'2027-02','reach')='1'
 AND mcp('plan:brand-awareness:blog-posts-published',3)='1' AND mcp('plan:financials:debt-schedule:headway-payments',NULL,'2027-02','reach')='1', 'editor saves and clears through mcp_write_master_plan');
SELECT t((SELECT target_value FROM insights_metric_targets WHERE metric_key='plan:financials:consolidated:revenue')=102, 'connector save stored');

-- Signed out.
RESET ROLE;
SET ROLE anon;
SET test.uid = '';
SELECT t(denied(ins(:'A','anon',1)) AND upd('editor-row','target_value=0')='0' AND del('editor-row')='0' AND seen(:'A')=0, 'signed-out visitor can do nothing');

-- Service role jobs are unaffected, including anything that reassigns a workspace.
RESET ROLE;
SET ROLE service_role;
SELECT t(x(format('INSERT INTO insights_metric_targets(company_id,owner_user_id,metric_key,metric_label,period_month,target_value) VALUES (%L,%L,''job'',''x'',''2027-01'',1)', :'A', '00000000-0000-0000-0000-000000000005'))='1'
 AND upd('job','target_value=2')='1' AND upd('job',format('company_id=%L', :'B'))='1' AND del('job')='1', 'service role inserts, updates, moves and deletes');
RESET ROLE;
SELECT t((SELECT target_value FROM insights_metric_targets WHERE metric_key='editor-row')=10, 'editor row untouched by every refused attempt');
