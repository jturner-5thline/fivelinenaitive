CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE SCHEMA private; CREATE SCHEMA cron;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
CREATE TABLE cron.job(name text, schedule text, command text);
CREATE FUNCTION cron.schedule(a text,b text,c text) RETURNS void LANGUAGE sql AS $$ INSERT INTO cron.job VALUES(a,b,c) $$;
GRANT USAGE ON SCHEMA auth, public TO authenticated, anon;
CREATE TABLE profiles(user_id uuid, email text);
CREATE TABLE company_members(company_id uuid, user_id uuid, role text);
CREATE FUNCTION is_company_member(u uuid,c uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM company_members WHERE user_id=u AND company_id=c) $$;
CREATE FUNCTION is_company_admin(u uuid,c uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM company_members WHERE user_id=u AND company_id=c AND role IN ('owner','admin')) $$;
GRANT SELECT ON company_members TO authenticated;
CREATE TABLE deals(id uuid PRIMARY KEY, company_id uuid, company text);
CREATE TABLE master_lenders(id uuid PRIMARY KEY, company_id uuid, name text, email text, resp_emails_sent int, resp_emails_sent_l12m int, resp_reply_rate_l12m numeric, resp_median_hours_to_reply numeric, created_at timestamptz DEFAULT now());
CREATE TABLE lender_contacts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), lender_id uuid, email text, is_primary boolean, created_at timestamptz DEFAULT now());
CREATE TABLE deal_lenders(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), deal_id uuid, master_lender_id uuid, name text, stage text, submitted_at timestamptz, updated_at timestamptz DEFAULT now());
CREATE FUNCTION upd() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at=now(); RETURN NEW; END $$;
CREATE TRIGGER update_deal_lenders_updated_at BEFORE UPDATE ON deal_lenders FOR EACH ROW EXECUTE FUNCTION upd();
CREATE FUNCTION st() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF current_setting('app.dl_raw_timestamps',true)='on' THEN RETURN NEW; END IF; IF NEW.submitted_at IS NULL AND NEW.stage<>'on-deck' THEN NEW.submitted_at=now(); END IF; RETURN NEW; END $$;
CREATE TRIGGER trg_deal_lenders_status_timestamps BEFORE INSERT OR UPDATE ON deal_lenders FOR EACH ROW EXECUTE FUNCTION st();
CREATE TABLE webhooks(n int);
CREATE FUNCTION wh() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF current_setting('app.crm_company_merge',true)='on' THEN RETURN NEW; END IF; INSERT INTO webhooks VALUES(1); RETURN NEW; END $$;
CREATE TRIGGER webhook_sync_deal_lenders_update AFTER UPDATE ON deal_lenders FOR EACH ROW EXECUTE FUNCTION wh();
CREATE TABLE deal_lender_stage_events(id uuid DEFAULT gen_random_uuid(), company_id uuid, deal_lender_id uuid, deal_id uuid, to_stage text, changed_at timestamptz, source text);
CREATE TABLE lender_stage_configs(company_id uuid, stages jsonb);
CREATE TABLE email_cache(id uuid DEFAULT gen_random_uuid(), user_id uuid, gmail_message_id text, thread_id text, from_email text, to_emails text[], subject text, received_at timestamptz, provider text DEFAULT 'gmail');
CREATE TABLE gmail_messages(id uuid DEFAULT gen_random_uuid(), user_id uuid, gmail_message_id text, thread_id text, from_email text, to_emails text[], subject text, received_at timestamptz, is_demo_seed boolean);
CREATE TABLE contact_activities(source text, activity_type text, subject text, occurred_at timestamptz, metadata jsonb);
CREATE TABLE deal_emails(deal_id uuid, gmail_message_id text);
CREATE TABLE lender_performance_scores(id uuid DEFAULT gen_random_uuid(), company_id uuid, lender_id uuid UNIQUE, computed_at timestamptz, window_days int, dimensions jsonb, overall_label text, version text, updated_by uuid, updated_at timestamptz DEFAULT now());
CREATE TABLE lender_performance_history(company_id uuid, lender_id uuid, merged_from uuid, computed_at timestamptz, window_days int, dimensions jsonb, overall_label text, version text, written_by uuid, written_at timestamptz);
GRANT SELECT ON lender_performance_scores, master_lenders TO authenticated;
CREATE FUNCTION merge_master_lenders(_keep_id uuid, _merge_ids uuid[]) RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  DELETE FROM public.master_lenders WHERE id = ANY(_merge_ids);
END $$;
CREATE TABLE mcp_lender_write_log(lender_id uuid);
CREATE FUNCTION private.merge_lender_retained_refs(p_keep uuid, p_merge uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  UPDATE public.mcp_lender_write_log SET lender_id = p_keep WHERE lender_id = p_merge;
END $$;

-- data: workspace C with owner U1 and member U2
INSERT INTO profiles VALUES ('00000000-0000-0000-0000-0000000000a1','james@5th.co'),('00000000-0000-0000-0000-0000000000a2','sam@5th.co'),('00000000-0000-0000-0000-0000000000a9','out@other.co');
INSERT INTO company_members VALUES ('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-0000000000a1','owner'),('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-0000000000a2','member'),('00000000-0000-0000-0000-00000000c002','00000000-0000-0000-0000-0000000000a9','owner');
INSERT INTO deals VALUES ('00000000-0000-0000-0000-00000000d001','00000000-0000-0000-0000-00000000c001','Acme Robotics'),('00000000-0000-0000-0000-00000000d002','00000000-0000-0000-0000-00000000c001','test deal');
INSERT INTO master_lenders(id,company_id,name,resp_emails_sent,resp_emails_sent_l12m,resp_reply_rate_l12m,resp_median_hours_to_reply) VALUES
 ('00000000-0000-0000-0000-00000000b001','00000000-0000-0000-0000-00000000c001','Alpha Capital',10,4,0.5,3),
 ('00000000-0000-0000-0000-00000000b002','00000000-0000-0000-0000-00000000c001','Beta Credit',2,null,null,null);
INSERT INTO lender_contacts(lender_id,email) VALUES ('00000000-0000-0000-0000-00000000b001','ann@alpha.com'),('00000000-0000-0000-0000-00000000b002','bob@beta.com');
INSERT INTO deal_lenders(id,deal_id,master_lender_id,name,stage,updated_at) VALUES
 ('00000000-0000-0000-0000-00000000e001','00000000-0000-0000-0000-00000000d001','00000000-0000-0000-0000-00000000b001','Alpha','reviewing-drl','2026-01-01'),
 ('00000000-0000-0000-0000-00000000e002','00000000-0000-0000-0000-00000000d001','00000000-0000-0000-0000-00000000b002','Beta','on-deck','2026-01-01');
INSERT INTO deal_lender_stage_events(company_id,deal_lender_id,deal_id,to_stage,changed_at,source) VALUES
 ('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-00000000e001','00000000-0000-0000-0000-00000000d001','submitted','2026-11-01 10:00+00','seed_from_timestamps'),
 ('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-00000000e001','00000000-0000-0000-0000-00000000d001','reviewing-drl','2026-11-03 10:00+00','trigger');
-- thread t1: james -> ann (Nov 10 09:00), sam's mailbox copy, ann replies 12:00; follow-up thread unanswered; auto reply ignored
INSERT INTO email_cache(user_id,gmail_message_id,thread_id,from_email,to_emails,subject,received_at) VALUES
 ('00000000-0000-0000-0000-0000000000a1','m1','t1','james@5th.co','{ann@alpha.com}','Acme Robotics intro','2026-11-10 09:00+00'),
 ('00000000-0000-0000-0000-0000000000a2','m1copy','t9','james@5th.co','{ann@alpha.com}','Acme Robotics intro','2026-11-10 09:00:20+00'),
 ('00000000-0000-0000-0000-0000000000a1','m2','t1','ann@alpha.com','{james@5th.co}','Automatic reply: Acme Robotics intro','2026-11-10 09:01+00'),
 ('00000000-0000-0000-0000-0000000000a1','m3','t1','ann@alpha.com','{james@5th.co}','Re: Acme Robotics intro','2026-11-10 12:00+00'),
 ('00000000-0000-0000-0000-0000000000a1','m4','t2','james@5th.co','{bob@beta.com}','Checking in on appetite','2026-11-12 09:00+00'),
 ('00000000-0000-0000-0000-0000000000a1','m5','t3','james@5th.co','{bob@beta.com}','Invitation: Catch up','2026-11-12 10:00+00');
INSERT INTO lender_performance_scores(company_id,lender_id,computed_at,window_days,dimensions,overall_label,version) VALUES
 ('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-00000000b001','2026-12-20',730,'{"responsiveness":{"score":50,"driver":"replied to 50% (last 12 months), median 3h; unresponsive on 2 deal(s)"}}','mixed','perf-v1'),
 ('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-00000000b002','2026-12-20',730,'{"responsiveness":{"score":null,"driver":"no email history to measure"}}','weak','perf-v1');
INSERT INTO lender_performance_history VALUES ('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-00000000b001',null,'2026-11-30',730,'{"responsiveness":{"score":40,"driver":"replied to 40% (all time), median 9h"}}','weak','perf-v1',null,'2026-11-30 18:00+00');
