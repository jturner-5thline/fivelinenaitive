-- Off Track date clearing and closing-date exemption (migrations 0149 + 0150).
-- Run ONLY against an empty, disposable Postgres:
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/off_track_dates.sql
-- It creates minimal stand-in tables and roles; never point it at the app database.
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
CREATE TABLE public.deal_pipelines (id uuid PRIMARY KEY, company_id uuid, name text, is_default boolean, position int, stages jsonb);
CREATE TABLE public.deals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company text, company_id uuid, pipeline_id uuid, stage text, status text,
  closing_date date, projected_close_date date, dashboard_closing_date date, narrative text, external_id text UNIQUE);
CREATE TABLE public.deal_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), deal_id uuid NOT NULL REFERENCES public.deals(id), user_id uuid,
  action_type text NOT NULL, entity_type text NOT NULL, entity_id text, entity_name text, metadata jsonb, source text,
  CHECK (user_id IS NOT NULL OR source IS NOT NULL));
INSERT INTO public.deal_pipelines VALUES
 ('b78ad452-b489-4c89-8a91-789347c05f79','44556c46-9127-4b12-b14e-d6fee784afcf','Active Deals',true,0,
  '[{"id":"on-hold","label":"Deal/Diligence Paused/On Hold"},{"id":"pre-credit-needs","label":"Pre-Credit Needs"},{"id":"proposal-issued","label":"Proposal Issued"},{"id":"terms-issued","label":"Terms Issued"},{"id":"in-due-diligence","label":"In Due Diligence"},{"id":"closed-lost","label":"Closed Lost"}]'),
 ('40b17dfb-9122-49e0-bf7c-5aa993d5d615','44556c46-9127-4b12-b14e-d6fee784afcf','In Development',false,1,
  '[{"id":"ndaneeds-list-sent","label":"NDA/Needs List Sent"}]');

\ir ../../drizzle/migrations/0149_require_closing_date_from_proposal_issued.sql
\ir ../../drizzle/migrations/0150_off_track_clears_closing_dates.sql

-- Runs a statement; returns '' when it saved, else the closing-date message.
CREATE FUNCTION pg_temp.run(sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sql; RETURN '';
EXCEPTION WHEN check_violation THEN RETURN SQLERRM;
END $$;
CREATE FUNCTION pg_temp.expect(label text, got text, want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF got IS DISTINCT FROM want THEN RAISE EXCEPTION 'FAIL: % (got "%", expected "%")', label, got, want; END IF;
  RAISE NOTICE 'ok: %', label;
END $$;
CREATE FUNCTION pg_temp.dates(p_company text) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws(',', coalesce(closing_date::text,'-'), coalesce(projected_close_date::text,'-'), coalesce(dashboard_closing_date::text,'-'))
    FROM public.deals WHERE company = p_company $$;
CREATE FUNCTION pg_temp.logs(p_company text) RETURNS text LANGUAGE sql AS $$
  SELECT count(*)::text FROM public.deal_audit_log l JOIN public.deals d ON d.id = l.deal_id
   WHERE d.company = p_company AND l.action_type = 'off_track_dates_cleared' $$;

\set co '''44556c46-9127-4b12-b14e-d6fee784afcf'''
\set ad '''b78ad452-b489-4c89-8a91-789347c05f79'''
\set dev '''40b17dfb-9122-49e0-bf7c-5aa993d5d615'''
\set stage_msg '''Add a closing date before moving to this stage.'''
\set off_msg '''Add a closing date before taking this deal off Off Track.'''

INSERT INTO deals(company,company_id,pipeline_id,stage,status,closing_date,projected_close_date,dashboard_closing_date) VALUES
 ('gabb',:co,:ad,'in-due-diligence','on-track','2027-01-08','2027-01-09','2026-09-01'),
 ('np',:co,NULL,'terms-issued',NULL,'2027-02-01',NULL,NULL),
 ('dev',:co,:dev,'ndaneeds-list-sent','on-track','2027-03-01','2027-03-02','2027-03-03');

-- 1. The change to Off Track clears all three dates, even in a stage that needs one.
SELECT pg_temp.expect('change to off track saves', pg_temp.run('UPDATE deals SET status=''off-track'' WHERE company=''gabb'''), '');
SELECT pg_temp.expect('all three dates cleared', pg_temp.dates('gabb'), '-,-,-');
SELECT pg_temp.expect('one audit entry', pg_temp.logs('gabb'), '1');
SELECT pg_temp.expect('audit keeps the old dates',
  (SELECT concat_ws(',', metadata->'old'->>'closing_date', metadata->'old'->>'projected_close_date', metadata->'old'->>'dashboard_closing_date', metadata->>'previous_status')
     FROM deal_audit_log l JOIN deals d ON d.id=l.deal_id WHERE d.company='gabb'),
  '2027-01-08,2027-01-09,2026-09-01,on-track');
SELECT pg_temp.expect('a later date on an off track deal is kept', pg_temp.run('UPDATE deals SET status=''off-track'', closing_date=''2027-06-01'' WHERE company=''gabb'''), '');
SELECT pg_temp.expect('later save does not clear', pg_temp.dates('gabb'), '2027-06-01,-,-');
SELECT pg_temp.expect('clearing on an off track deal is allowed', pg_temp.run('UPDATE deals SET closing_date=NULL WHERE company=''gabb'''), '');
SELECT pg_temp.expect('no extra audit entry', pg_temp.logs('gabb'), '1');
SELECT pg_temp.run('UPDATE deals SET status=''off-track'' WHERE company=''np''');
SELECT pg_temp.expect('no pipeline counts as Active Deals', pg_temp.dates('np'), '-,-,-');
SELECT pg_temp.run('UPDATE deals SET status=''off-track'' WHERE company=''dev''');
SELECT pg_temp.expect('other pipelines keep their dates', pg_temp.dates('dev'), '2027-03-01,2027-03-02,2027-03-03');
SELECT pg_temp.expect('other pipelines are not logged', pg_temp.logs('dev'), '0');

-- Create
SELECT pg_temp.expect('create off track in a required stage',
  pg_temp.run(format('INSERT INTO deals(company,company_id,pipeline_id,stage,status,closing_date) VALUES (''new'',%L,%L,''terms-issued'',''off-track'',''2027-07-01'')', :co, :ad)), '');
SELECT pg_temp.expect('created without the date', pg_temp.dates('new'), '-,-,-');
SELECT pg_temp.expect('the discarded date is logged', pg_temp.logs('new'), '1');
UPDATE deals SET external_id='x1' WHERE company='new';
UPDATE deals SET closing_date='2027-08-01' WHERE company='new';
INSERT INTO deals(id,company,company_id,pipeline_id,stage,status,closing_date)
  SELECT id,'new',:co,:ad,'terms-issued','off-track','2027-09-01' FROM deals WHERE company='new'
  ON CONFLICT (id) DO UPDATE SET closing_date=EXCLUDED.closing_date;
SELECT pg_temp.expect('upsert of an off track deal does not clear', pg_temp.dates('new'), '2027-09-01,-,-');

-- 2. Exemption while Off Track, required again when leaving it.
SELECT pg_temp.expect('off track moves between stages without a date', pg_temp.run('UPDATE deals SET stage=''terms-issued'' WHERE company=''gabb'''), '');
SELECT pg_temp.expect('to On Track without a date', pg_temp.run('UPDATE deals SET status=''on-track'' WHERE company=''gabb'''), :off_msg);
SELECT pg_temp.expect('to At Risk without a date', pg_temp.run('UPDATE deals SET status=''at-risk'' WHERE company=''gabb'''), :off_msg);
SELECT pg_temp.expect('to no status without a date', pg_temp.run('UPDATE deals SET status=NULL WHERE company=''gabb'''), :off_msg);
SELECT pg_temp.expect('to On Hold without a date', pg_temp.run('UPDATE deals SET status=''on-hold'' WHERE company=''gabb'''), '');
UPDATE deals SET status='off-track' WHERE company='gabb';
SELECT pg_temp.expect('to archived without a date', pg_temp.run('UPDATE deals SET status=''archived'' WHERE company=''gabb'''), '');
UPDATE deals SET status='off-track' WHERE company='gabb';
SELECT pg_temp.expect('with the date in the same save', pg_temp.run('UPDATE deals SET status=''on-track'', closing_date=''2027-04-01'' WHERE company=''gabb'''), '');
SELECT pg_temp.expect('date saved', pg_temp.dates('gabb'), '2027-04-01,-,-');
SELECT pg_temp.expect('on track deal cannot clear its date', pg_temp.run('UPDATE deals SET closing_date=NULL WHERE company=''gabb'''), :stage_msg);
UPDATE deals SET status='off-track' WHERE company='gabb';
SELECT pg_temp.expect('cleared again on the next change to off track', pg_temp.dates('gabb'), '-,-,-');
SELECT pg_temp.expect('leaving off track into an early stage needs no date',
  pg_temp.run('UPDATE deals SET status=''on-track'', stage=''pre-credit-needs'' WHERE company=''gabb'''), '');
SELECT pg_temp.expect('the stage rule still applies afterwards', pg_temp.run('UPDATE deals SET stage=''proposal-issued'' WHERE company=''gabb'''), :stage_msg);
