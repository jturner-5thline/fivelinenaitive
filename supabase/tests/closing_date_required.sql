-- Closing date rule (migration 0149). Run ONLY against an empty, disposable Postgres:
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/closing_date_required.sql
-- It creates minimal stand-in tables and roles; never point it at the app database.
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE TABLE public.deal_pipelines (id uuid PRIMARY KEY, company_id uuid, name text, is_default boolean, position int, stages jsonb);
CREATE TABLE public.deals (id serial PRIMARY KEY, company text, company_id uuid, pipeline_id uuid, stage text, closing_date date, narrative text);
INSERT INTO public.deal_pipelines VALUES
 ('b78ad452-b489-4c89-8a91-789347c05f79','44556c46-9127-4b12-b14e-d6fee784afcf','Active Deals',true,0,
  '[{"id":"on-hold","label":"Deal/Diligence Paused/On Hold"},{"id":"ndaneeds-list-sent","label":"NDA/Needs List Sent"},{"id":"pre-credit-needs","label":"Pre-Credit Needs"},{"id":"initial-lender-review","label":"Initial Lender Review"},{"id":"proposal-issued","label":"Proposal Issued"},{"id":"agreement-pending","label":"Agreement Pending"},{"id":"final-credit-items","label":"Final Credit Items"},{"id":"write-up-pending","label":"Write-Up Pending"},{"id":"submitted-to-lenders","label":"Submitted to Lenders"},{"id":"lenders-in-review","label":"Lenders in Review"},{"id":"terms-issued","label":"Terms Issued"},{"id":"in-due-diligence","label":"In Due Diligence"},{"id":"funded-invoiced","label":"Funded / Invoiced"},{"id":"closed-won","label":"Closed Won"},{"id":"closed-lost","label":"Closed Lost"}]'),
 ('40b17dfb-9122-49e0-bf7c-5aa993d5d615','44556c46-9127-4b12-b14e-d6fee784afcf','In Development',false,1,
  '[{"id":"agreement-pending","label":"Deal Had to be Benched"},{"id":"ndaneeds-list-sent","label":"Client Paused Deal"}]');
-- Existing rows without a date, created before the rule.
INSERT INTO public.deals (company, company_id, pipeline_id, stage) VALUES
 ('legacy','44556c46-9127-4b12-b14e-d6fee784afcf','b78ad452-b489-4c89-8a91-789347c05f79','final-credit-items');

\ir ../../drizzle/migrations/0149_require_closing_date_from_proposal_issued.sql

CREATE FUNCTION pg_temp.blocked(sql text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sql; RETURN false;
EXCEPTION WHEN check_violation THEN
  IF SQLERRM <> 'Add a closing date before moving to this stage.' THEN RAISE; END IF;
  RETURN true;
END $$;
CREATE FUNCTION pg_temp.expect(label text, got boolean, want boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF got IS DISTINCT FROM want THEN RAISE EXCEPTION 'FAIL: % (blocked=%, expected %)', label, got, want; END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

\set co '''44556c46-9127-4b12-b14e-d6fee784afcf'''
\set ad '''b78ad452-b489-4c89-8a91-789347c05f79'''
\set dev '''40b17dfb-9122-49e0-bf7c-5aa993d5d615'''

-- Create
SELECT pg_temp.expect('create in ' || s, pg_temp.blocked(format('INSERT INTO deals(company,company_id,pipeline_id,stage) VALUES (%L,%L,%L,%L)', s, :co, :ad, s)), true)
  FROM unnest(ARRAY['proposal-issued','agreement-pending','final-credit-items','write-up-pending','submitted-to-lenders','lenders-in-review','terms-issued','in-due-diligence','funded-invoiced','Proposal Issued']) s;
SELECT pg_temp.expect('create in ' || s, pg_temp.blocked(format('INSERT INTO deals(company,company_id,pipeline_id,stage) VALUES (%L,%L,%L,%L)', s, :co, :ad, s)), false)
  FROM unnest(ARRAY['on-hold','ndaneeds-list-sent','pre-credit-needs','initial-lender-review','Client Paused Deal','closed-won','closed-lost']) s;
SELECT pg_temp.expect('create without pipeline counts as Active Deals', pg_temp.blocked(format('INSERT INTO deals(company,company_id,stage) VALUES (''np'',%L,''terms-issued'')', :co)), true);
SELECT pg_temp.expect('create with date', pg_temp.blocked(format('INSERT INTO deals(company,company_id,pipeline_id,stage,closing_date) VALUES (''dated'',%L,%L,''proposal-issued'',''2027-03-01'')', :co, :ad)), false);
SELECT pg_temp.expect('other pipeline, same stage id', pg_temp.blocked(format('INSERT INTO deals(company,company_id,pipeline_id,stage) VALUES (''dev'',%L,%L,''agreement-pending'')', :co, :dev)), false);

-- Existing record without a date
SELECT pg_temp.expect('legacy: other edit allowed', pg_temp.blocked('UPDATE deals SET narrative=''x'' WHERE company=''legacy'''), false);
SELECT pg_temp.expect('legacy: re-saving same stage and empty date allowed', pg_temp.blocked('UPDATE deals SET stage=stage, closing_date=NULL WHERE company=''legacy'''), false);
SELECT pg_temp.expect('legacy: move to later stage blocked', pg_temp.blocked('UPDATE deals SET stage=''terms-issued'' WHERE company=''legacy'''), true);
SELECT pg_temp.expect('legacy: move to on hold allowed', pg_temp.blocked('UPDATE deals SET stage=''on-hold'' WHERE company=''legacy'''), false);

-- Moves and clearing
SELECT pg_temp.expect('clear date on required deal', pg_temp.blocked('UPDATE deals SET closing_date=NULL WHERE company=''dated'''), true);
SELECT pg_temp.expect('change date', pg_temp.blocked('UPDATE deals SET closing_date=''2027-04-01'' WHERE company=''dated'''), false);
SELECT pg_temp.expect('clear date while moving to closed lost', pg_temp.blocked('UPDATE deals SET closing_date=NULL, stage=''closed-lost'' WHERE company=''dated'''), false);
SELECT pg_temp.expect('reopen closed lost without date', pg_temp.blocked('UPDATE deals SET stage=''proposal-issued'' WHERE company=''dated'''), true);
SELECT pg_temp.expect('move with date in the same save', pg_temp.blocked('UPDATE deals SET stage=''proposal-issued'', closing_date=''2027-05-01'' WHERE company=''dated'''), false);
SELECT pg_temp.expect('other pipeline into Active Deals', pg_temp.blocked(format('UPDATE deals SET pipeline_id=%L WHERE company=''dev''', :ad)), true);
SELECT pg_temp.expect('other pipeline into an early stage', pg_temp.blocked(format('UPDATE deals SET pipeline_id=%L, stage=''ndaneeds-list-sent'' WHERE company=''dev''', :ad)), false);
