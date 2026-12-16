-- One-time, idempotent data fix for deal Ocean AI (1a7b5b87-cfa7-4742-874c-04235a6ed7e3) only.
-- Reason: Backfilled real stage dates; corrected current stage to Agreement Pending.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.deals'::regclass AND NOT tgisinternal AND tgenabled <> 'O'
  ) THEN
    RAISE EXCEPTION 'A deals trigger is not in its normal enabled state; aborting so re-enabling does not change it';
  END IF;
END $$;

-- Pause every user trigger on deals for this transaction only (table stays locked until commit).
ALTER TABLE public.deals DISABLE TRIGGER USER;

-- 1. Deal: current stage and stage dates.
WITH old AS (
  SELECT id, stage, stage_entered_at, created_at, proposal_issued_at
  FROM public.deals
  WHERE id = '1a7b5b87-cfa7-4742-874c-04235a6ed7e3'
  FOR UPDATE
), upd AS (
  UPDATE public.deals d
     SET stage = 'agreement-pending',
         stage_entered_at = '2026-12-10T15:41:00Z',
         created_at = '2026-11-17T01:55:21Z',
         proposal_issued_at = '2026-12-02T20:49:47Z'
    FROM old
   WHERE d.id = old.id
     AND (old.stage IS DISTINCT FROM 'agreement-pending'
       OR old.stage_entered_at IS DISTINCT FROM '2026-12-10T15:41:00Z'::timestamptz
       OR old.created_at IS DISTINCT FROM '2026-11-17T01:55:21Z'::timestamptz
       OR old.proposal_issued_at IS DISTINCT FROM '2026-12-02T20:49:47Z'::timestamptz)
  RETURNING d.id
)
INSERT INTO public.deal_audit_log (deal_id, user_id, action_type, entity_type, entity_id, entity_name, metadata, source)
SELECT old.id, NULL, 'field_change', 'deal', old.id::text, v.field,
       jsonb_build_object('field', v.field, 'old', v.old_value, 'new', v.new_value,
                          'reason', 'Backfilled real stage dates; corrected current stage to Agreement Pending'),
       'data_fix_ocean_ai_stage_dates'
FROM old JOIN upd ON upd.id = old.id
CROSS JOIN LATERAL (VALUES
  ('stage', old.stage, 'agreement-pending', old.stage IS DISTINCT FROM 'agreement-pending'),
  ('stage_entered_at', to_char(old.stage_entered_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), '2026-12-10T15:41:00Z', old.stage_entered_at IS DISTINCT FROM '2026-12-10T15:41:00Z'::timestamptz),
  ('created_at', to_char(old.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), '2026-11-17T01:55:21Z', old.created_at IS DISTINCT FROM '2026-11-17T01:55:21Z'::timestamptz),
  ('proposal_issued_at', to_char(old.proposal_issued_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), '2026-12-02T20:49:47Z', old.proposal_issued_at IS DISTINCT FROM '2026-12-02T20:49:47Z'::timestamptz)
) AS v(field, old_value, new_value, changed)
WHERE v.changed;

ALTER TABLE public.deals ENABLE TRIGGER USER;

-- 2. Remove the stage-history row for the move that never happened.
WITH del AS (
  DELETE FROM public.deal_stage_history
  WHERE deal_id = '1a7b5b87-cfa7-4742-874c-04235a6ed7e3'
    AND from_stage = 'agreement-pending' AND to_stage = 'final-credit-items'
  RETURNING *
)
INSERT INTO public.deal_audit_log (deal_id, user_id, action_type, entity_type, entity_id, entity_name, metadata, source)
SELECT del.deal_id, NULL, 'data_correction', 'deal_stage_history', del.id::text, 'stage history row removed',
       jsonb_build_object('field', 'deal_stage_history row', 'old', to_jsonb(del), 'new', NULL,
                          'reason', 'Backfilled real stage dates; corrected current stage to Agreement Pending'),
       'data_fix_ocean_ai_stage_dates'
FROM del;

-- 3. Remove the matching stage-change activity entry.
WITH del AS (
  DELETE FROM public.activity_logs
  WHERE deal_id = '1a7b5b87-cfa7-4742-874c-04235a6ed7e3'
    AND activity_type = 'stage_change'
    AND metadata->>'from' = 'agreement-pending' AND metadata->>'to' = 'final-credit-items'
  RETURNING *
)
INSERT INTO public.deal_audit_log (deal_id, user_id, action_type, entity_type, entity_id, entity_name, metadata, source)
SELECT del.deal_id, NULL, 'data_correction', 'activity_logs', del.id::text, 'stage change activity removed',
       jsonb_build_object('field', 'activity_logs row', 'old', to_jsonb(del), 'new', NULL,
                          'reason', 'Backfilled real stage dates; corrected current stage to Agreement Pending'),
       'data_fix_ocean_ai_stage_dates'
FROM del;

-- 4. Real dates on the remaining stage-history rows (matched on to_stage).
WITH m(to_stage, ts) AS (VALUES
  ('ndaneeds-list-sent',    '2026-11-17T01:55:21Z'::timestamptz),
  ('pre-credit-needs',      '2026-11-19T03:23:29Z'::timestamptz),
  ('initial-lender-review', '2026-12-02T19:27:05Z'::timestamptz),
  ('proposal-issued',       '2026-12-02T20:49:47Z'::timestamptz),
  ('agreement-pending',     '2026-12-10T15:41:00Z'::timestamptz)
), old AS (
  SELECT h.id, h.deal_id, h.to_stage, h.changed_at, m.ts
  FROM public.deal_stage_history h JOIN m ON m.to_stage = h.to_stage
  WHERE h.deal_id = '1a7b5b87-cfa7-4742-874c-04235a6ed7e3'
    AND h.changed_at IS DISTINCT FROM m.ts
), upd AS (
  UPDATE public.deal_stage_history h SET changed_at = old.ts
  FROM old WHERE h.id = old.id
  RETURNING h.id
)
INSERT INTO public.deal_audit_log (deal_id, user_id, action_type, entity_type, entity_id, entity_name, metadata, source)
SELECT old.deal_id, NULL, 'field_change', 'deal_stage_history', old.id::text, 'changed_at (' || old.to_stage || ')',
       jsonb_build_object('field', 'changed_at', 'to_stage', old.to_stage,
                          'old', to_char(old.changed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
                          'new', to_char(old.ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                          'reason', 'Backfilled real stage dates; corrected current stage to Agreement Pending'),
       'data_fix_ocean_ai_stage_dates'
FROM old JOIN upd ON upd.id = old.id;

-- 5. Same dates on the matching stage-change activity entries.
WITH m(to_stage, ts) AS (VALUES
  ('pre-credit-needs',      '2026-11-19T03:23:29Z'::timestamptz),
  ('initial-lender-review', '2026-12-02T19:27:05Z'::timestamptz),
  ('proposal-issued',       '2026-12-02T20:49:47Z'::timestamptz),
  ('agreement-pending',     '2026-12-10T15:41:00Z'::timestamptz)
), old AS (
  SELECT a.id, a.deal_id, m.to_stage, a.created_at, m.ts
  FROM public.activity_logs a JOIN m ON m.to_stage = a.metadata->>'to'
  WHERE a.deal_id = '1a7b5b87-cfa7-4742-874c-04235a6ed7e3'
    AND a.activity_type = 'stage_change'
    AND a.created_at IS DISTINCT FROM m.ts
), upd AS (
  UPDATE public.activity_logs a SET created_at = old.ts
  FROM old WHERE a.id = old.id
  RETURNING a.id
)
INSERT INTO public.deal_audit_log (deal_id, user_id, action_type, entity_type, entity_id, entity_name, metadata, source)
SELECT old.deal_id, NULL, 'field_change', 'activity_logs', old.id::text, 'created_at (stage change to ' || old.to_stage || ')',
       jsonb_build_object('field', 'created_at', 'to_stage', old.to_stage,
                          'old', to_char(old.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
                          'new', to_char(old.ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                          'reason', 'Backfilled real stage dates; corrected current stage to Agreement Pending'),
       'data_fix_ocean_ai_stage_dates'
FROM old JOIN upd ON upd.id = old.id;