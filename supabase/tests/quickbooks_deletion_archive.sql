-- Run from the project root against an EMPTY throwaway Postgres only (creates stand-in tables and roles).
-- Rules under test: deleted QuickBooks rows are archived whole before they leave the live table; nothing
-- is removed while the switch is off, or when one run would remove more than 20 rows or 2% of a realm,
-- whichever is larger; the archive is visible to the same people as its source table.
\set ON_ERROR_STOP on
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth, public TO anon, authenticated, service_role;

CREATE TABLE public.company_members(company_id uuid, user_id uuid);
CREATE TABLE public.quickbooks_expenses(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL,
  realm_id text NOT NULL, qb_id text NOT NULL, total_amt numeric, metadata jsonb, UNIQUE(realm_id, qb_id));
CREATE TABLE public.quickbooks_bills(LIKE public.quickbooks_expenses INCLUDING ALL);
GRANT SELECT ON company_members TO authenticated;
GRANT ALL ON quickbooks_expenses, quickbooks_bills TO service_role;

\i drizzle/migrations/0157_quickbooks_deleted_records.sql

\set ME '00000000-0000-0000-0000-000000000001'
\set MATE '00000000-0000-0000-0000-000000000002'
\set OUTSIDER '00000000-0000-0000-0000-000000000003'
INSERT INTO company_members VALUES ('aaaaaaaa-0000-0000-0000-000000000000', :'ME'),
  ('aaaaaaaa-0000-0000-0000-000000000000', :'MATE'), ('bbbbbbbb-0000-0000-0000-000000000000', :'OUTSIDER');
INSERT INTO quickbooks_expenses(user_id, realm_id, qb_id, total_amt, metadata)
  SELECT :'ME', 'small', g::text, g, jsonb_build_object('Id', g::text) FROM generate_series(1, 100) g;
INSERT INTO quickbooks_expenses(user_id, realm_id, qb_id, total_amt)
  SELECT :'ME', 'big', g::text, g FROM generate_series(1, 2000) g;
INSERT INTO quickbooks_bills(user_id, realm_id, qb_id, total_amt) VALUES (:'ME', 'small', '1', 50);

CREATE FUNCTION public.expect_error(sql text, pattern text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE sql; EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE pattern THEN RETURN; END IF;
    RAISE EXCEPTION 'wrong error for %: %', sql, SQLERRM;
  END;
  RAISE EXCEPTION 'expected an error: %', sql;
END $$;
CREATE FUNCTION public.ids(a int, b int) RETURNS text[] LANGUAGE sql AS $$ SELECT array_agg(g::text) FROM generate_series(a, b) g $$;

SET ROLE service_role;
-- The switch starts off: nothing moves.
SELECT expect_error($q$ SELECT archive_deleted_quickbooks_rows('expense','small',ARRAY['1'],'test') $q$, '%switched off%');
RESET ROLE;
UPDATE quickbooks_deletion_settings SET removal_enabled = true;
SET ROLE service_role;

-- 100 rows: the limit is 20 (more than 2%), so 21 is refused and 20 is allowed.
SELECT expect_error($q$ SELECT archive_deleted_quickbooks_rows('expense','small',ids(1,21),'test') $q$, '%safety stop%');
-- 2000 rows: the limit is 2% = 40, so 41 is refused and 40 is allowed.
SELECT expect_error($q$ SELECT archive_deleted_quickbooks_rows('expense','big',ids(1,41),'test') $q$, '%safety stop%');
DO $$ BEGIN
  IF (SELECT count(*) FROM quickbooks_expenses) <> 2100 OR (SELECT count(*) FROM quickbooks_expenses_archive) <> 0
  THEN RAISE EXCEPTION 'a refused call changed rows'; END IF;
  IF archive_deleted_quickbooks_rows('expense','small',ids(1,20),'deleted in QuickBooks') <> 20 THEN RAISE EXCEPTION 'small'; END IF;
  IF archive_deleted_quickbooks_rows('expense','big',ids(1,40),'deleted in QuickBooks') <> 40 THEN RAISE EXCEPTION 'big'; END IF;
  IF (SELECT count(*) FROM quickbooks_expenses) <> 2040 THEN RAISE EXCEPTION 'live count'; END IF;
  IF (SELECT count(*) FROM quickbooks_expenses_archive) <> 60 THEN RAISE EXCEPTION 'archive count'; END IF;
  IF NOT EXISTS (SELECT 1 FROM quickbooks_expenses_archive WHERE realm_id = 'small' AND qb_id = '7'
      AND reason = 'deleted in QuickBooks' AND removed_at IS NOT NULL
      AND row_data->>'total_amt' = '7' AND row_data->'metadata'->>'Id' = '7' AND row_data ? 'id')
  THEN RAISE EXCEPTION 'the full row was not saved'; END IF;
  IF archive_deleted_quickbooks_rows('bill','small',ARRAY['1'],'deleted in QuickBooks') <> 1 THEN RAISE EXCEPTION 'bill'; END IF;
END $$;
RESET ROLE;

-- Same access as the source tables: teammates read, outsiders and anonymous do not, nobody writes.
GRANT SELECT ON quickbooks_expenses TO authenticated;
SET ROLE authenticated;
SET test.uid = :'MATE';
DO $$ BEGIN
  IF (SELECT count(*) FROM quickbooks_expenses_archive) <> 60 OR (SELECT count(*) FROM quickbooks_bills_archive) <> 1
  THEN RAISE EXCEPTION 'teammate cannot read'; END IF;
END $$;
SET test.uid = :'OUTSIDER';
DO $$ BEGIN
  IF (SELECT count(*) FROM quickbooks_expenses_archive) + (SELECT count(*) FROM quickbooks_bills_archive)
     + (SELECT count(*) FROM quickbooks_deletion_runs) <> 0 THEN RAISE EXCEPTION 'outsider can read'; END IF;
END $$;
SELECT expect_error($q$ DELETE FROM quickbooks_expenses_archive $q$, '%permission denied%');
SELECT expect_error($q$ SELECT archive_deleted_quickbooks_rows('expense','big',ARRAY['100'],'x') $q$, '%permission denied%');
SELECT expect_error($q$ SELECT * FROM quickbooks_deletion_settings $q$, '%permission denied%');
RESET ROLE;
SET ROLE anon;
SELECT expect_error($q$ SELECT * FROM quickbooks_expenses_archive $q$, '%permission denied%');
RESET ROLE;
\echo 'quickbooks deletion archive: all checks passed'
