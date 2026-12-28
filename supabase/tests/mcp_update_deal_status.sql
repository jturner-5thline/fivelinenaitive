-- Connector status changes (migration 0151, with the 0149 + 0150 deal rules).
-- Run ONLY against an empty, disposable Postgres:
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/mcp_update_deal_status.sql
-- It creates minimal stand-in tables and roles; never point it at the app database.
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT '11111111-1111-4111-8111-111111111111'::uuid $$;
CREATE TABLE public.deal_pipelines (id uuid PRIMARY KEY, company_id uuid, name text, is_default boolean, position int, stages jsonb);
CREATE TABLE public.crm_companies (id uuid PRIMARY KEY, org_company_id uuid);
CREATE TABLE public.deals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company text, company_id uuid, pipeline_id uuid, stage text, status text,
  notes text, notes_updated_at timestamptz, updated_at timestamptz DEFAULT now(), value numeric, narrative text,
  closing_date date, projected_close_date date, dashboard_closing_date date, deal_owner text, manager text,
  is_flagged boolean, flag_notes text, crm_company_id uuid, channel_partner_id uuid, deal_type text,
  success_fee_percent numeric, total_fee numeric GENERATED ALWAYS AS (value * success_fee_percent / 100) STORED);
CREATE TABLE public.deal_status_notes (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), deal_id uuid, note text, user_id uuid);
CREATE TABLE public.deal_activity (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), deal_id uuid, user_id uuid, source text, action_type text, before jsonb, after jsonb);
CREATE TABLE public.deal_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), deal_id uuid NOT NULL, user_id uuid,
  action_type text NOT NULL, entity_type text NOT NULL, entity_id text, entity_name text, metadata jsonb, source text);
INSERT INTO public.deal_pipelines VALUES
 ('b78ad452-b489-4c89-8a91-789347c05f79','44556c46-9127-4b12-b14e-d6fee784afcf','Active Deals',true,0,
  '[{"id":"pre-credit-needs","label":"Pre-Credit Needs"},{"id":"proposal-issued","label":"Proposal Issued"},{"id":"terms-issued","label":"Terms Issued"},{"id":"closed-lost","label":"Closed Lost"}]'),
 ('40b17dfb-9122-49e0-bf7c-5aa993d5d615','44556c46-9127-4b12-b14e-d6fee784afcf','In Development',false,1,
  '[{"id":"ndaneeds-list-sent","label":"NDA/Needs List Sent"}]');

\ir ../../drizzle/migrations/0149_require_closing_date_from_proposal_issued.sql
\ir ../../drizzle/migrations/0150_off_track_clears_closing_dates.sql

-- Stand-in for the Deal Type routine: saves the value, or reports an error.
CREATE FUNCTION public.mcp_set_deal_types(p_items jsonb, p_source text) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  IF p_items->0->>'deal_type' = 'bad' THEN RETURN '[{"status":"error","error":"changed since it was read"}]'::jsonb; END IF;
  UPDATE public.deals SET deal_type = p_items->0->>'deal_type' WHERE id = (p_items->0->>'deal_id')::uuid;
  RETURN '[{"status":"changed"}]'::jsonb;
END $$;

\ir ../../drizzle/migrations/0151_mcp_update_deal_status.sql

-- A column-specific trigger must not run for a column the call did not pass.
CREATE TABLE public.fired (what text);
CREATE FUNCTION public.note_fired() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO public.fired VALUES ('partner'); RETURN NEW; END $$;
CREATE TRIGGER partner_listed BEFORE UPDATE OF channel_partner_id ON public.deals FOR EACH ROW EXECUTE FUNCTION public.note_fired();

CREATE FUNCTION pg_temp.expect(label text, got text, want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF got IS DISTINCT FROM want THEN RAISE EXCEPTION 'FAIL: % (got "%", expected "%")', label, got, want; END IF;
  RAISE NOTICE 'ok: %', label;
END $$;
-- Returns '' when the call saved, else the refusal message.
CREATE FUNCTION pg_temp.run(p_company text, p_status text, p_note text, p_patch jsonb DEFAULT '{}', p_pipeline uuid DEFAULT NULL, p_type jsonb DEFAULT NULL)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.mcp_update_deal_status((SELECT id FROM public.deals WHERE company = p_company), p_status, p_note, p_pipeline, p_patch, p_type);
  RETURN '';
EXCEPTION WHEN others THEN RETURN SQLERRM;
END $$;
CREATE FUNCTION pg_temp.state(p_company text) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws('|', coalesce(status,'-'), coalesce(notes,'-'), stage, coalesce(closing_date::text,'-'),
    (SELECT count(*) FROM public.deal_status_notes n WHERE n.deal_id = d.id),
    (SELECT count(*) FROM public.deal_audit_log l WHERE l.deal_id = d.id AND l.entity_name = 'status'),
    (SELECT count(*) FROM public.deal_activity a WHERE a.deal_id = d.id AND a.action_type = 'status_changed'))
  FROM public.deals d WHERE company = p_company $$;

\set co '''44556c46-9127-4b12-b14e-d6fee784afcf'''
\set ad '''b78ad452-b489-4c89-8a91-789347c05f79'''
\set dev '''40b17dfb-9122-49e0-bf7c-5aa993d5d615'''

INSERT INTO deals(company,company_id,pipeline_id,stage,status,notes,closing_date,value) VALUES
 ('a',:co,:ad,'terms-issued','on-track','<p>old</p>','2027-01-08',100),
 ('b',:co,:ad,'pre-credit-needs','on-track','<p>old</p>','2027-02-01',100);

SELECT pg_temp.expect('a change without a note is refused', pg_temp.run('a','at-risk','<p></p>'), 'A status change needs a fresh status note.');
SELECT pg_temp.expect('an unknown status is refused', left(pg_temp.run('a','great','<p>n</p>'), 14), 'Invalid status');
SELECT pg_temp.expect('an unlisted field is refused', pg_temp.run('a','at-risk','<p>n</p>','{"company":"x"}'), 'Unsupported update field: company');
SELECT pg_temp.expect('nothing was written', pg_temp.state('a'), 'on-track|<p>old</p>|terms-issued|2027-01-08|0|0|0');

SELECT pg_temp.expect('status and note save together', pg_temp.run('a','at-risk','<p>slipping</p>'), '');
SELECT pg_temp.expect('note archived, change logged', pg_temp.state('a'), 'at-risk|<p>slipping</p>|terms-issued|2027-01-08|1|1|1');
SELECT pg_temp.expect('old and new status kept',
  (SELECT concat_ws(',', metadata->>'old', metadata->>'new') FROM deal_audit_log WHERE entity_name='status'), 'on-track,at-risk');
SELECT pg_temp.expect('notes timestamp bumped', (SELECT (notes_updated_at IS NOT NULL)::text FROM deals WHERE company='a'), 'true');
SELECT pg_temp.expect('untouched columns are not listed in the update', (SELECT count(*)::text FROM fired), '0');

SELECT pg_temp.expect('moving to Off Track', pg_temp.run('a','off-track','<p>stalled</p>'), '');
SELECT pg_temp.expect('the closing date is cleared', pg_temp.state('a'), 'off-track|<p>stalled</p>|terms-issued|-|2|2|2');

SELECT pg_temp.expect('leaving Off Track without a date is refused', pg_temp.run('a','on-track','<p>back</p>'), 'Add a closing date before taking this deal off Off Track.');
SELECT pg_temp.expect('the refusal left status and note alone', pg_temp.state('a'), 'off-track|<p>stalled</p>|terms-issued|-|2|2|2');
SELECT pg_temp.expect('leaving Off Track with a date in the same call', pg_temp.run('a','on-track','<p>back</p>','{"closing_date":"2027-05-01"}'), '');
SELECT pg_temp.expect('saved with the date', pg_temp.state('a'), 'on-track|<p>back</p>|terms-issued|2027-05-01|3|3|3');

-- A failure after the deal row is updated must undo the status and the note.
SELECT pg_temp.expect('a failing Deal Type refuses the call', pg_temp.run('a','at-risk','<p>x</p>','{}',NULL,'{"deal_type":"bad"}'), 'Deal Type was not saved: changed since it was read');
SELECT pg_temp.expect('and leaves no half save', pg_temp.state('a'), 'on-track|<p>back</p>|terms-issued|2027-05-01|3|3|3');

SELECT pg_temp.expect('status with a stage change', pg_temp.run('b','off-track','<p>n</p>','{"stage":"terms-issued","closing_date":"2027-03-01"}'), '');
SELECT pg_temp.expect('both saved, date cleared', pg_temp.state('b'), 'off-track|<p>n</p>|terms-issued|-|1|1|1');
SELECT pg_temp.expect('stage change logged', (SELECT count(*)::text FROM deal_activity a JOIN deals d ON d.id=a.deal_id WHERE d.company='b' AND a.action_type='stage_changed'), '1');

SELECT pg_temp.expect('status with a pipeline move by stage label',
  pg_temp.run('b','on-hold','<p>parked</p>','{"stage":"NDA/Needs List Sent","channel_partner_id":null}', :dev), '');
SELECT pg_temp.expect('moved with the status', pg_temp.state('b'), 'on-hold|<p>parked</p>|ndaneeds-list-sent|-|2|2|2');
SELECT pg_temp.expect('a passed column does run its trigger', (SELECT count(*)::text FROM fired), '1');

SELECT pg_temp.expect('null clears the status', pg_temp.run('b',NULL,'<p>cleared</p>'), '');
SELECT pg_temp.expect('cleared', pg_temp.state('b'), '-|<p>cleared</p>|ndaneeds-list-sent|-|3|3|3');
