\set ON_ERROR_STOP on
CREATE FUNCTION public.t(ok boolean, label text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'ok %', label; END $$;
SELECT t((SELECT count(*)=2 FROM lender_email_response_events), 'one event per send; mailbox copy and invite ignored');
SELECT t((SELECT replied AND response_hours=3 AND source='backfill' AND deal_id='00000000-0000-0000-0000-00000000d001' FROM lender_email_response_events WHERE message_ref='m1'), 'reply 3h, auto reply skipped, deal linked by name');
SELECT t((SELECT NOT replied AND replied_at IS NULL AND response_hours IS NULL FROM lender_email_response_events WHERE message_ref='m4'), 'unanswered');
SELECT t((SELECT sent_at='2026-11-01 10:00+00' AND first_response_at='2026-11-03 10:00+00' AND first_response_type='reviewing' AND timing_source='backfill' AND updated_at='2026-01-01' FROM deal_lenders WHERE id::text LIKE '%e001'), 'deal timing backfill, updated_at untouched');
SELECT t((SELECT sent_at IS NULL AND timing_source IS NULL FROM deal_lenders WHERE id::text LIKE '%e002'), 'no evidence, no timing');
SELECT t((SELECT count(*)=0 FROM webhooks), 'backfill fired no webhook');
SELECT t((SELECT count(*)=3 FROM lender_performance_score_history), 'initial + earlier copies');
SELECT t((SELECT reply_rate_pct=50 AND median_reply_hours=3 AND unresponsive_deals=2 AND emails_measured=4 AND window_used='last 12 months' FROM lender_performance_score_history WHERE lender_id::text LIKE '%b001' AND origin='initial'), 'structured columns');
SELECT t((SELECT lenders_emailed=2 AND emails_sent=2 AND emails_replied=1 AND reply_rate_pct=50 AND avg_reply_rate_pct_per_lender=50 AND median_response_hours=3 AND avg_of_lender_median_hours=3 AND lenders_unresponsive=1 AND pct_backfilled=100 FROM lender_responsiveness_monthly WHERE month='2026-11-01'), 'monthly November');
SELECT t((SELECT deals_sent=1 AND median_days_to_first_response=2 AND pct_responded_within_7_days=100 FROM lender_responsiveness_monthly WHERE month='2026-11-01'), 'monthly deal timing');
SELECT t((SELECT count(*)=2 AND bool_and(pct_backfilled IS NOT NULL) FROM lender_responsiveness_monthly), 'every month to now');
SELECT t((SELECT count(*)=1 FROM cron.job), 'daily job');

-- live: new send, then reply; no rewrite of status dates
UPDATE deal_lenders SET stage='on-deck' WHERE id::text LIKE '%e002';
UPDATE deal_lenders SET updated_at='2026-01-01' WHERE false;
INSERT INTO email_cache(user_id,gmail_message_id,thread_id,from_email,to_emails,subject,received_at) VALUES
 ('00000000-0000-0000-0000-0000000000a1','l1','t5','james@5th.co','{Bob <bob@beta.com>}','Acme Robotics package', now() - interval '5 hours');
SELECT t((SELECT source='live' AND NOT replied AND deal_id IS NOT NULL FROM lender_email_response_events WHERE message_ref='l1'), 'live send recorded');
SELECT t((SELECT sent_at IS NOT NULL AND first_response_at IS NULL AND timing_source='live' FROM deal_lenders WHERE id::text LIKE '%e002'), 'email sets sent_at');
ALTER TABLE deal_lenders DISABLE TRIGGER update_deal_lenders_updated_at; UPDATE deal_lenders SET updated_at='2026-01-02' WHERE id::text LIKE '%e002'; ALTER TABLE deal_lenders ENABLE TRIGGER update_deal_lenders_updated_at;
DELETE FROM webhooks;
INSERT INTO email_cache(user_id,gmail_message_id,thread_id,from_email,to_emails,subject,received_at) VALUES
 ('00000000-0000-0000-0000-0000000000a2','l2','other','colleague@beta.com','{james@5th.co}','RE: Acme Robotics package', now() - interval '1 hour');
SELECT t((SELECT replied AND response_hours=4 FROM lender_email_response_events WHERE message_ref='l1'), 'colleague reply in another mailbox, 4h');
SELECT t((SELECT first_response_at IS NOT NULL AND first_response_type='other' AND updated_at='2026-01-02' FROM deal_lenders WHERE id::text LIKE '%e002'), 'reply sets first response without touching updated_at');
SELECT t((SELECT count(*)=0 FROM webhooks), 'no webhook from timing fill');
INSERT INTO email_cache(user_id,gmail_message_id,thread_id,from_email,to_emails,subject,received_at) VALUES
 ('00000000-0000-0000-0000-0000000000a1','l3','t5','bob@beta.com','{james@5th.co}','Re: Acme Robotics package', now());
SELECT t((SELECT response_hours=4 FROM lender_email_response_events WHERE message_ref='l1'), 'reply recorded once');
UPDATE deal_lenders SET stage='passed' WHERE id::text LIKE '%e002';
SELECT t((SELECT first_response_type='other' FROM deal_lenders WHERE id::text LIKE '%e002'), 'first response never overwritten');
UPDATE deal_lenders SET first_response_at=null, sent_at=now() WHERE id::text LIKE '%e002';
SELECT t((SELECT first_response_at IS NOT NULL AND sent_at < now() - interval '4 hours' FROM deal_lenders WHERE id::text LIKE '%e002'), 'timing cannot be cleared or moved');
INSERT INTO deal_lenders(id,deal_id,master_lender_id,name,stage) VALUES ('00000000-0000-0000-0000-00000000e003','00000000-0000-0000-0000-00000000d002','00000000-0000-0000-0000-00000000b001','A','on-deck');
UPDATE deal_lenders SET stage='term-sheets' WHERE id::text LIKE '%e003';
SELECT t((SELECT first_response_type='term-sheet' AND timing_source='live' AND sent_at IS NULL FROM deal_lenders WHERE id::text LIKE '%e003'), 'stage change sets response');
-- guards
DO $$ BEGIN DELETE FROM lender_email_response_events; RAISE EXCEPTION 'FAIL delete'; EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF; END $$;
DO $$ BEGIN UPDATE lender_email_response_events SET sent_at=now(); RAISE EXCEPTION 'FAIL rewrite'; EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF; END $$;
-- scorecard write keeps the scores and adds a copy
UPDATE lender_performance_scores SET dimensions='{"responsiveness":{"driver":"replied to 80% (all time), median 1.5h"}}', computed_at=now() WHERE lender_id::text LIKE '%b001';
SELECT t((SELECT count(*)=1 FROM lender_performance_score_history WHERE origin='recompute' AND reply_rate_pct=80 AND median_reply_hours=1.5 AND emails_measured=10 AND unresponsive_deals=0), 'recompute copied');
SELECT t((SELECT count(*)=0 FROM ((SELECT * FROM lender_scorecards() EXCEPT SELECT * FROM lender_scorecards(current_date)) UNION ALL (SELECT * FROM lender_scorecards(current_date) EXCEPT SELECT * FROM lender_scorecards())) x), 'as_of today = current');
SELECT t((SELECT count(*)=1 AND min(reply_rate_pct)=40 FROM lender_scorecards('2026-12-01')), 'as_of past date');
-- permissions
SET test.uid='00000000-0000-0000-0000-0000000000a2'; SET ROLE authenticated;
SELECT t((SELECT emails_sent=3 FROM lender_responsiveness_period('00000000-0000-0000-0000-00000000c001','2026-11-01','2026-12-31')), 'member reads period');
SELECT t((SELECT count(*)>0 FROM lender_email_response_events), 'member sees events');
DO $$ BEGIN PERFORM rebuild_lender_responsiveness_monthly('00000000-0000-0000-0000-00000000c001'); RAISE EXCEPTION 'FAIL member rebuild'; EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
DO $$ BEGIN INSERT INTO lender_responsiveness_monthly(company_id,month,lenders_emailed,emails_sent,emails_replied,lenders_unresponsive,deals_sent,pct_backfilled) VALUES (gen_random_uuid(),'2026-01-01',0,0,0,0,0,0); RAISE EXCEPTION 'FAIL member write'; EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
SET test.uid='00000000-0000-0000-0000-0000000000a9';
SELECT t((SELECT count(*)=0 FROM lender_email_response_events), 'other workspace sees nothing');
DO $$ BEGIN PERFORM * FROM lender_responsiveness_period('00000000-0000-0000-0000-00000000c001','2026-11-01','2026-12-31'); RAISE EXCEPTION 'FAIL outsider'; EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
SET test.uid='00000000-0000-0000-0000-0000000000a1';
SELECT t((SELECT rebuild_lender_responsiveness_monthly('00000000-0000-0000-0000-00000000c001') >= 2), 'owner rebuilds');
RESET ROLE;
SELECT merge_master_lenders('00000000-0000-0000-0000-00000000b001', ARRAY['00000000-0000-0000-0000-00000000b002']::uuid[]);
SELECT t((SELECT count(*)=0 FROM lender_email_response_events WHERE master_lender_id::text LIKE '%b002'), 'merge carries events');
