-- Run from the project root against an EMPTY throwaway Postgres only (creates stand-in tables and roles).
-- Rule under test (0156): you can add yourself to a workspace only if you created it, it has no members,
-- and you join as owner. Owners and admins can still add people.
\set ON_ERROR_STOP on
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth, public TO anon, authenticated, service_role;

CREATE TYPE public.company_role AS ENUM ('owner','admin','member');
CREATE TABLE public.companies(id uuid PRIMARY KEY, created_by uuid DEFAULT auth.uid());
CREATE TABLE public.company_members(company_id uuid NOT NULL REFERENCES companies(id), user_id uuid NOT NULL, role company_role NOT NULL DEFAULT 'member', UNIQUE(company_id,user_id));
CREATE FUNCTION public.get_user_company_id(_user_id uuid) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$ SELECT company_id FROM public.company_members WHERE user_id = _user_id LIMIT 1 $$;
CREATE FUNCTION public.is_company_admin(_user_id uuid, _company_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$ SELECT EXISTS (SELECT 1 FROM public.company_members WHERE user_id = _user_id AND company_id = _company_id AND role IN ('owner','admin')) $$;
ALTER TABLE companies ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Authenticated users can create company" ON companies FOR INSERT TO authenticated WITH CHECK (created_by = auth.uid());
ALTER TABLE company_members ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members can view company members" ON company_members FOR SELECT USING (company_id = get_user_company_id(auth.uid()));
-- The insert rule as it stood before 0156, which replaces its condition.
CREATE POLICY "Members can be added by admins or company creator" ON company_members FOR INSERT TO authenticated
 WITH CHECK (is_company_admin(auth.uid(), company_id) OR (user_id = auth.uid() AND NOT EXISTS (SELECT 1 FROM company_members cm WHERE cm.company_id = company_members.company_id)));
GRANT SELECT, INSERT ON companies, company_members TO anon, authenticated, service_role;

\i drizzle/migrations/0156_close_workspace_self_add.sql

-- Users: 1 owner of A, 2 admin of A, 3 member of B, 4 outsider, 5 second outsider, 6 founder.
\set A 'aaaaaaaa-0000-0000-0000-000000000000'
\set B 'bbbbbbbb-0000-0000-0000-000000000000'
\set EMPTY 'eeeeeeee-0000-0000-0000-000000000000'
\set NOCREATOR 'ffffffff-0000-0000-0000-000000000000'
\set NEW 'dddddddd-0000-0000-0000-000000000000'
\set U1 '00000000-0000-0000-0000-000000000001'
\set U2 '00000000-0000-0000-0000-000000000002'
\set U3 '00000000-0000-0000-0000-000000000003'
\set U4 '00000000-0000-0000-0000-000000000004'
\set U5 '00000000-0000-0000-0000-000000000005'
\set U6 '00000000-0000-0000-0000-000000000006'
INSERT INTO companies(id,created_by) VALUES (:'A',:'U1'), (:'B',:'U3'), (:'EMPTY',:'U5'), (:'NOCREATOR',NULL);
INSERT INTO company_members VALUES (:'A',:'U1','owner'), (:'A',:'U2','admin'), (:'B',:'U3','member');

CREATE FUNCTION t(cond boolean, name text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', name; END IF; RAISE NOTICE 'pass: %', name; END $$;
-- Add a membership as the current role: true if saved, false if the access rule refused it.
CREATE FUNCTION add(ws uuid, who uuid, r company_role) RETURNS boolean LANGUAGE plpgsql AS $$ BEGIN INSERT INTO company_members VALUES (ws, who, r); RETURN true; EXCEPTION WHEN insufficient_privilege THEN RETURN false; END $$;

SET ROLE authenticated;
SET test.uid = '00000000-0000-0000-0000-000000000004';
SELECT t(NOT add(:'A',:'U4',r), 'outsider cannot join a workspace as ' || r) FROM unnest(enum_range(NULL::company_role)) r;
SELECT t(NOT add(:'A',:'U5','member'), 'outsider cannot add someone else');
SELECT t(NOT add(:'EMPTY',:'U4','owner'), 'outsider cannot claim an empty workspace someone else created');
SELECT t(NOT add(:'NOCREATOR',:'U4','owner'), 'nobody can claim an empty workspace with no recorded creator');
SET test.uid = '00000000-0000-0000-0000-000000000003';
SELECT t(NOT add(:'A',:'U3',r), 'member of another workspace cannot join as ' || r) FROM unnest(enum_range(NULL::company_role)) r;
SET test.uid = '00000000-0000-0000-0000-000000000005';
SELECT t(NOT add(:'EMPTY',:'U5','member') AND NOT add(:'EMPTY',:'U5','admin'), 'creator of an empty workspace cannot join below owner');
SELECT t(add(:'EMPTY',:'U5','owner'), 'creator of an empty workspace can join as owner');
SET test.uid = '00000000-0000-0000-0000-000000000006';
INSERT INTO companies(id) VALUES (:'NEW');
SELECT t(add(:'NEW',:'U6','owner'), 'creating a workspace still adds its creator as owner');
SET test.uid = '00000000-0000-0000-0000-000000000002';
SELECT t(add(:'A',:'U4','member'), 'admin can still add a member');
SET test.uid = '00000000-0000-0000-0000-000000000001';
SELECT t(add(:'A',:'U5','member'), 'owner can still add a member');
RESET ROLE;

SET ROLE anon;
SET test.uid = '';
SELECT t(NOT add(:'A',:'U6',r), 'signed-out caller cannot add anyone as ' || r) FROM unnest(enum_range(NULL::company_role)) r;
RESET ROLE;
SELECT t(NOT has_function_privilege('anon','public.can_claim_company_as_owner(uuid)','execute')
     AND has_function_privilege('authenticated','public.can_claim_company_as_owner(uuid)','execute'), 'only signed-in users can run the helper');
