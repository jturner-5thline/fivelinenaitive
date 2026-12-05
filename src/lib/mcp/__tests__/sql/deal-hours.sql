\set ON_ERROR_STOP 1
-- U1, U2 members of workspace A; U9 other workspace. D1 clean, D2 legacy totals without entries, D9 other workspace.
INSERT INTO company_members VALUES('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111'),('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','22222222-2222-4222-8222-222222222222'),('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','99999999-9999-4999-8999-999999999999');
INSERT INTO deals VALUES
 ('d0000000-0000-4000-8000-000000000001','Test One','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',NULL,0,0),
 ('d0000000-0000-4000-8000-000000000002','Test Legacy','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',NULL,45,12),
 ('d0000000-0000-4000-8000-000000000009','Other','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',NULL,0,0);
INSERT INTO weekly_hours_tasks(user_id,week_start_date,total_deals) VALUES('11111111-1111-4111-8111-111111111111','2026-11-30',2);
INSERT INTO flex_notifications(user_id,alert_type) VALUES('11111111-1111-4111-8111-111111111111','weekly_hours_reminder'),('22222222-2222-4222-8222-222222222222','weekly_hours_reminder');
INSERT INTO tasks VALUES('70000000-0000-4000-8000-000000000001','d0000000-0000-4000-8000-000000000001','Task A','11111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111');
SET ROLE authenticated;
SELECT set_config('request.user_id','11111111-1111-4111-8111-111111111111',false);
CREATE FUNCTION pg_temp.fails(q text, pat text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN EXECUTE q; RAISE EXCEPTION 'expected failure: %', q; EXCEPTION WHEN OTHERS THEN IF SQLERRM LIKE 'expected failure%' OR SQLERRM NOT ILIKE '%'||pat||'%' THEN RAISE EXCEPTION 'wrong outcome for %: %', q, SQLERRM; END IF; END $$;
DO $$
DECLARE r jsonb; e uuid; n int;
  D1 text := 'd0000000-0000-4000-8000-000000000001'; D2 text := 'd0000000-0000-4000-8000-000000000002';
BEGIN
  -- dry run (default) saves nothing and logs nothing
  r := mcp_write_deal_hours(jsonb_build_array(jsonb_build_object('op','set','deal_id',D1,'week_start_date','2026-11-30','phase','pre_signing','hours',5)));
  ASSERT (r->>'dry_run')::boolean AND (r->'summary'->>'created')::int = 1, 'dry run preview';
  ASSERT (r->'deals'->0->'stored_after'->>'pre_signing_hours')::numeric = 5, 'preview totals';
  ASSERT NOT EXISTS(SELECT 1 FROM weekly_time_entries) AND NOT EXISTS(SELECT 1 FROM deal_activity) AND NOT EXISTS(SELECT 1 FROM mcp_hours_write_log), 'dry run wrote';
  ASSERT (SELECT deals_submitted FROM weekly_hours_tasks) = 0, 'dry run touched submission';
  -- real set: pre + post on one deal = one deal submitted
  r := mcp_write_deal_hours(jsonb_build_array(
    jsonb_build_object('op','set','deal_id',D1,'week_start_date','2026-11-30','phase','pre_signing','hours',5),
    jsonb_build_object('op','set','deal_id',D1,'week_start_date','2026-11-30','phase','post_signing','hours',2)), false, 'k1');
  ASSERT (r->'summary'->>'created')::int = 2, 'created';
  ASSERT (SELECT pre_signing_hours = 5 AND post_signing_hours = 2 FROM deals WHERE id = D1::uuid), 'totals';
  ASSERT (SELECT deals_submitted = 1 AND status = 'in_progress' FROM weekly_hours_tasks), 'distinct deal progress';
  ASSERT (SELECT count(*) FROM deal_activity) = 2 AND (SELECT count(*) FROM deal_audit_log WHERE source='mcp') = 2, 'history';
  -- retry with the same key changes nothing
  r := mcp_write_deal_hours(jsonb_build_array(jsonb_build_object('op','add','deal_id',D1,'week_start_date','2026-11-30','phase','pre_signing','hours',5)), false, 'k1');
  ASSERT (r->>'replayed')::boolean AND (SELECT hours FROM weekly_time_entries WHERE phase='pre_signing') = 5, 'replay';
  -- same value = unchanged, no history
  r := mcp_write_deal_hours(jsonb_build_array(jsonb_build_object('op','set','deal_id',D1,'week_start_date','2026-11-30','phase','pre_signing','hours',5)), false);
  ASSERT (r->'summary'->>'unchanged')::int = 1 AND (SELECT count(*) FROM deal_activity) = 2, 'unchanged';
  -- add accumulates; history keeps old and new
  r := mcp_write_deal_hours(jsonb_build_array(jsonb_build_object('op','add','deal_id',D1,'week_start_date','2026-11-30','phase','pre_signing','hours',1.5)), false);
  ASSERT (SELECT hours FROM weekly_time_entries WHERE phase='pre_signing') = 6.5, 'add';
  ASSERT (SELECT (before->>'hours')::numeric = 5 AND (after->>'hours')::numeric = 6.5 FROM deal_activity WHERE action_type='hours_entry_updated'), 'old/new';
  -- edit by id: move week; set 0 deletes
  SELECT id INTO e FROM weekly_time_entries WHERE phase='post_signing';
  r := mcp_write_deal_hours(jsonb_build_array(jsonb_build_object('op','update','entry_id',e,'week_start_date','2026-11-23','hours',3)), false);
  ASSERT (SELECT week_start_date = '2026-11-23' AND hours = 3 FROM weekly_time_entries WHERE id = e), 'edit';
  r := mcp_write_deal_hours(jsonb_build_array(jsonb_build_object('op','set','deal_id',D1,'week_start_date','2026-11-23','phase','post_signing','hours',0)), false);
  ASSERT (r->'summary'->>'deleted')::int = 1 AND NOT EXISTS(SELECT 1 FROM weekly_time_entries WHERE id = e), 'zero deletes';
  -- batch is all-or-nothing
  BEGIN
    PERFORM mcp_write_deal_hours(jsonb_build_array(
      jsonb_build_object('op','set','deal_id',D1,'week_start_date','2026-11-16','phase','pre_signing','hours',4),
      jsonb_build_object('op','set','deal_id',D1,'week_start_date','2026-11-17','phase','pre_signing','hours',4)), false);
    RAISE EXCEPTION 'should have failed';
  EXCEPTION WHEN OTHERS THEN ASSERT SQLERRM ILIKE '%Monday%', SQLERRM; END;
  ASSERT NOT EXISTS(SELECT 1 FROM weekly_time_entries WHERE week_start_date='2026-11-16'), 'partial batch';
  -- legacy totals: blocked unless acknowledged
  r := mcp_write_deal_hours(jsonb_build_array(jsonb_build_object('op','set','deal_id',D2,'week_start_date','2026-11-30','phase','pre_signing','hours',1)), false);
  ASSERT (r->>'blocked')::boolean AND (SELECT pre_signing_hours FROM deals WHERE id = D2::uuid) = 45, 'legacy guard';
  r := mcp_write_deal_hours(jsonb_build_array(jsonb_build_object('op','set','deal_id',D2,'week_start_date','2026-11-30','phase','pre_signing','hours',1)), false, NULL, true);
  ASSERT (SELECT pre_signing_hours = 1 AND post_signing_hours = 0 FROM deals WHERE id = D2::uuid), 'acknowledged';
  ASSERT (SELECT deals_submitted FROM weekly_hours_tasks) = 2, 'two deals';
  -- recalculation: in sync; refuses with no entries
  r := mcp_recalculate_deal_hours(D1::uuid, false);
  ASSERT NOT (r->>'changed')::boolean, 'in sync';
  -- task time
  r := mcp_write_task_time('log','70000000-0000-4000-8000-000000000001',NULL,'{"duration_minutes":30,"description":"x"}');
  ASSERT NOT EXISTS(SELECT 1 FROM task_time_entries), 'task dry run';
  r := mcp_write_task_time('log','70000000-0000-4000-8000-000000000001',NULL,'{"duration_minutes":30,"description":"x"}',false,'t1');
  r := mcp_write_task_time('log','70000000-0000-4000-8000-000000000001',NULL,'{"duration_minutes":30,"description":"x"}',false,'t1');
  ASSERT (SELECT count(*) FROM task_time_entries) = 1 AND (r->>'replayed')::boolean, 'task idempotent';
  ASSERT EXISTS(SELECT 1 FROM deal_audit_log WHERE action_type='task_time_logged'), 'task history';
  -- submission: complete marks only own reminders read
  r := mcp_update_weekly_hours_submission('2026-11-30','complete');
  ASSERT (SELECT status FROM weekly_hours_tasks) = 'in_progress', 'submission dry run';
  r := mcp_update_weekly_hours_submission('2026-11-30','complete',false);
  ASSERT (SELECT status = 'completed' AND completed_at IS NOT NULL FROM weekly_hours_tasks) AND (r->>'reminder_notifications_marked_read')::int = 1, 'complete';
  r := mcp_update_weekly_hours_submission('2026-11-30','reopen',false);
  ASSERT (SELECT status = 'in_progress' AND completed_at IS NULL FROM weekly_hours_tasks), 'reopen';
END $$;
SELECT pg_temp.fails($$SELECT mcp_write_deal_hours('[{"op":"set","deal_id":"d0000000-0000-4000-8000-000000000009","week_start_date":"2026-11-30","phase":"pre_signing","hours":1}]',false)$$,'deal not found');
SELECT pg_temp.fails($$SELECT mcp_write_deal_hours('[{"op":"set","deal_id":"d0000000-0000-4000-8000-000000000001","week_start_date":"2026-11-30","phase":"pre_signing","hours":200}]',false)$$,'between 0 and 168');
SELECT pg_temp.fails($$SELECT mcp_update_weekly_hours_submission('2026-01-05','complete',false)$$,'No weekly hours submission');
-- U2: same workspace, cannot change or delete U1's hours or task time
SELECT set_config('request.user_id','22222222-2222-4222-8222-222222222222',false);
SELECT pg_temp.fails(format($$SELECT mcp_write_deal_hours(jsonb_build_array(jsonb_build_object('op','delete','entry_id','%s')),false)$$,(SELECT id FROM weekly_time_entries WHERE deal_id='d0000000-0000-4000-8000-000000000001' LIMIT 1)),'only the person who logged');
SELECT pg_temp.fails(format($$SELECT mcp_write_task_time('delete',NULL,'%s','{}',false)$$,gen_random_uuid()),'not found');
DO $$ DECLARE r jsonb; BEGIN
  r := mcp_write_deal_hours('[{"op":"set","deal_id":"d0000000-0000-4000-8000-000000000001","week_start_date":"2026-11-30","phase":"pre_signing","hours":2}]',false);
  ASSERT (SELECT count(*) FROM weekly_time_entries WHERE deal_id='d0000000-0000-4000-8000-000000000001' AND week_start_date='2026-11-30' AND phase='pre_signing') = 2, 'one entry per user';
  ASSERT (SELECT pre_signing_hours FROM deals WHERE id='d0000000-0000-4000-8000-000000000001') = 8.5, 'combined total';
  ASSERT (SELECT count(*) FROM mcp_hours_write_log) = 1, 'own log only';
END $$;
-- U9: other workspace sees nothing
SELECT set_config('request.user_id','99999999-9999-4999-8999-999999999999',false);
SELECT pg_temp.fails($$SELECT mcp_write_deal_hours('[{"op":"set","deal_id":"d0000000-0000-4000-8000-000000000001","week_start_date":"2026-11-30","phase":"pre_signing","hours":1}]',false)$$,'deal not found');
SELECT pg_temp.fails($$SELECT mcp_recalculate_deal_hours('d0000000-0000-4000-8000-000000000001',false)$$,'Deal not found');
SELECT pg_temp.fails($$SELECT mcp_write_task_time('log','70000000-0000-4000-8000-000000000001',NULL,'{"duration_minutes":5}',false)$$,'Task not found');
RESET ROLE;
-- recalculation fixes a drifted total and refuses a deal without entries
UPDATE deals SET pre_signing_hours = 99 WHERE id='d0000000-0000-4000-8000-000000000001';
INSERT INTO deals VALUES('d0000000-0000-4000-8000-000000000003','Test Empty','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',NULL,45,12);
SET ROLE authenticated;
SELECT set_config('request.user_id','11111111-1111-4111-8111-111111111111',false);
DO $$ DECLARE r jsonb; BEGIN
  r := mcp_recalculate_deal_hours('d0000000-0000-4000-8000-000000000001');
  ASSERT (r->>'changed')::boolean AND (SELECT pre_signing_hours FROM deals WHERE id='d0000000-0000-4000-8000-000000000001') = 99, 'recalc dry run';
  r := mcp_recalculate_deal_hours('d0000000-0000-4000-8000-000000000001', false);
  ASSERT (SELECT pre_signing_hours FROM deals WHERE id='d0000000-0000-4000-8000-000000000001') = 8.5, 'recalc';
  ASSERT EXISTS(SELECT 1 FROM deal_audit_log WHERE action_type='hours_totals_recalculated'), 'recalc history';
  r := mcp_recalculate_deal_hours('d0000000-0000-4000-8000-000000000003', false);
  ASSERT (r->>'refused')::boolean AND (SELECT pre_signing_hours FROM deals WHERE id='d0000000-0000-4000-8000-000000000003') = 45, 'refuse empty';
END $$;
RESET ROLE;
SELECT 'deal hours connector: all assertions passed' AS result;
