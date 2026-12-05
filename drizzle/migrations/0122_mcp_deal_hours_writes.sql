CREATE TABLE public.mcp_hours_write_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid(),
  tool text NOT NULL,
  idempotency_key text,
  request jsonb NOT NULL DEFAULT '{}'::jsonb,
  result jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT ON public.mcp_hours_write_log TO authenticated;
GRANT ALL ON public.mcp_hours_write_log TO service_role;
ALTER TABLE public.mcp_hours_write_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users view own hours write log" ON public.mcp_hours_write_log
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY "Users add own hours write log" ON public.mcp_hours_write_log
  FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));
CREATE UNIQUE INDEX mcp_hours_write_log_idem_uq
  ON public.mcp_hours_write_log (user_id, tool, idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE OR REPLACE FUNCTION public.mcp_write_deal_hours(
  p_entries jsonb,
  p_dry_run boolean DEFAULT true,
  p_idempotency_key text DEFAULT NULL,
  p_allow_total_mismatch boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_prev jsonb;
  v_result jsonb;
  v_e jsonb;
  v_idx int;
  v_op text;
  v_deal uuid;
  v_week date;
  v_phase text;
  v_hours numeric;
  v_new numeric;
  v_before public.weekly_time_entries;
  v_after public.weekly_time_entries;
  v_found boolean;
  v_action text;
  v_company text;
  v_company_id uuid;
  v_pre numeric;
  v_post numeric;
  v_lpre numeric;
  v_lpost numeric;
  v_items jsonb := '[]'::jsonb;
  v_deals jsonb := '{}'::jsonb;
  v_weeks date[] := '{}';
  v_warnings jsonb := '[]'::jsonb;
  v_created int := 0; v_updated int := 0; v_deleted int := 0; v_unchanged int := 0;
  v_mismatch boolean := false;
  v_k text;
  v_w date;
  v_subs jsonb := '[]'::jsonb;
  v_task public.weekly_hours_tasks;
  v_cnt int;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF jsonb_typeof(p_entries) <> 'array' OR jsonb_array_length(p_entries) < 1 OR jsonb_array_length(p_entries) > 100 THEN
    RAISE EXCEPTION 'entries must be a list of 1 to 100 items';
  END IF;
  IF p_idempotency_key IS NOT NULL THEN
    SELECT result INTO v_prev FROM public.mcp_hours_write_log
     WHERE user_id = v_uid AND tool = 'write_deal_hours' AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN v_prev || jsonb_build_object('replayed', true, 'dry_run', p_dry_run,
        'message', 'This idempotency key was already applied; nothing was changed again.');
    END IF;
  END IF;

  BEGIN
    FOR v_e, v_idx IN SELECT value, (ordinality - 1)::int FROM jsonb_array_elements(p_entries) WITH ORDINALITY LOOP
      v_op := v_e->>'op';
      v_before := NULL; v_after := NULL; v_action := 'unchanged';
      IF v_op IN ('set','add') THEN
        v_deal := (v_e->>'deal_id')::uuid;
        v_week := (v_e->>'week_start_date')::date;
        v_phase := v_e->>'phase';
        v_hours := (v_e->>'hours')::numeric;
        IF v_deal IS NULL OR v_week IS NULL OR v_phase IS NULL OR v_hours IS NULL THEN
          RAISE EXCEPTION 'Entry %: deal_id, week_start_date, phase and hours are required', v_idx;
        END IF;
      ELSIF v_op IN ('update','delete') THEN
        SELECT * INTO v_before FROM public.weekly_time_entries WHERE id = (v_e->>'entry_id')::uuid;
        IF NOT FOUND THEN RAISE EXCEPTION 'Entry %: hours entry not found or access denied', v_idx; END IF;
        IF v_before.user_id <> v_uid THEN
          RAISE EXCEPTION 'Entry %: only the person who logged these hours can change them', v_idx;
        END IF;
        v_deal := v_before.deal_id;
        v_phase := v_before.phase;
        v_week := coalesce((v_e->>'week_start_date')::date, v_before.week_start_date);
        v_hours := coalesce((v_e->>'hours')::numeric, v_before.hours);
      ELSE
        RAISE EXCEPTION 'Entry %: unknown op', v_idx;
      END IF;

      IF v_phase NOT IN ('pre_signing','post_signing') THEN RAISE EXCEPTION 'Entry %: phase must be pre_signing or post_signing', v_idx; END IF;
      IF extract(isodow FROM v_week) <> 1 THEN RAISE EXCEPTION 'Entry %: week_start_date must be a Monday', v_idx; END IF;
      IF v_hours < 0 OR v_hours > 168 THEN RAISE EXCEPTION 'Entry %: hours must be between 0 and 168', v_idx; END IF;

      SELECT d.company, d.company_id, coalesce(d.pre_signing_hours, 0), coalesce(d.post_signing_hours, 0)
        INTO v_company, v_company_id, v_pre, v_post
        FROM public.deals d WHERE d.id = v_deal;
      IF NOT FOUND THEN RAISE EXCEPTION 'Entry %: deal not found or access denied', v_idx; END IF;
      IF v_company_id IS NULL OR NOT (v_company_id = ANY (public.get_user_company_ids(v_uid))) THEN
        RAISE EXCEPTION 'Entry %: hours can only be logged on deals in a workspace you belong to', v_idx;
      END IF;

      PERFORM pg_advisory_xact_lock(hashtext('deal_hours:' || v_deal::text));

      IF NOT v_deals ? v_deal::text THEN
        SELECT coalesce(sum(hours) FILTER (WHERE phase = 'pre_signing'), 0),
               coalesce(sum(hours) FILTER (WHERE phase = 'post_signing'), 0)
          INTO v_lpre, v_lpost FROM public.weekly_time_entries WHERE deal_id = v_deal;
        SELECT coalesce(d.pre_signing_hours, 0), coalesce(d.post_signing_hours, 0) INTO v_pre, v_post
          FROM public.deals d WHERE d.id = v_deal;
        v_deals := v_deals || jsonb_build_object(v_deal::text, jsonb_build_object(
          'deal_id', v_deal, 'company', v_company,
          'stored_before', jsonb_build_object('pre_signing_hours', v_pre, 'post_signing_hours', v_post),
          'logged_before', jsonb_build_object('pre_signing_hours', v_lpre, 'post_signing_hours', v_lpost),
          'total_mismatch_before', (v_pre <> v_lpre OR v_post <> v_lpost)));
      END IF;

      IF v_op IN ('set','add') THEN
        SELECT * INTO v_before FROM public.weekly_time_entries
         WHERE deal_id = v_deal AND user_id = v_uid AND week_start_date = v_week AND phase = v_phase
         FOR UPDATE;
        v_found := FOUND;
        IF NOT v_found THEN v_before := NULL; END IF;
        v_new := CASE WHEN v_op = 'add' AND v_found THEN v_before.hours + v_hours ELSE v_hours END;
        IF v_new > 168 THEN RAISE EXCEPTION 'Entry %: total for the week would exceed 168 hours', v_idx; END IF;
        IF v_found THEN
          IF v_new = 0 THEN
            DELETE FROM public.weekly_time_entries WHERE id = v_before.id;
            v_action := 'deleted';
          ELSIF v_new <> v_before.hours THEN
            UPDATE public.weekly_time_entries SET hours = v_new WHERE id = v_before.id RETURNING * INTO v_after;
            v_action := 'updated';
          ELSE
            v_after := v_before;
          END IF;
        ELSIF v_new > 0 THEN
          INSERT INTO public.weekly_time_entries(deal_id, user_id, week_start_date, phase, hours, source)
          VALUES (v_deal, v_uid, v_week, v_phase, v_new, 'mcp') RETURNING * INTO v_after;
          v_action := 'created';
        END IF;
      ELSIF v_op = 'update' THEN
        IF v_week <> v_before.week_start_date AND EXISTS (
          SELECT 1 FROM public.weekly_time_entries
           WHERE deal_id = v_deal AND user_id = v_uid AND week_start_date = v_week AND phase = v_phase AND id <> v_before.id) THEN
          RAISE EXCEPTION 'Entry %: you already have a % entry on this deal for the week of %; change that entry instead', v_idx, v_phase, v_week;
        END IF;
        IF v_week <> v_before.week_start_date OR v_hours <> v_before.hours THEN
          UPDATE public.weekly_time_entries SET hours = v_hours, week_start_date = v_week
           WHERE id = v_before.id RETURNING * INTO v_after;
          IF NOT FOUND THEN RAISE EXCEPTION 'Entry %: hours entry not found or access denied', v_idx; END IF;
          v_action := 'updated';
          v_weeks := v_weeks || v_before.week_start_date;
        ELSE
          v_after := v_before;
        END IF;
      ELSE
        DELETE FROM public.weekly_time_entries WHERE id = v_before.id;
        IF NOT FOUND THEN RAISE EXCEPTION 'Entry %: hours entry not found or access denied', v_idx; END IF;
        v_action := 'deleted';
      END IF;

      IF v_action = 'unchanged' THEN
        v_unchanged := v_unchanged + 1;
      ELSE
        IF v_action = 'created' THEN v_created := v_created + 1;
        ELSIF v_action = 'updated' THEN v_updated := v_updated + 1;
        ELSE v_deleted := v_deleted + 1; v_after := NULL; END IF;
        v_weeks := v_weeks || v_week;
        INSERT INTO public.deal_activity(deal_id, user_id, source, action_type, before, after)
        VALUES (v_deal, v_uid, 'mcp', 'hours_entry_' || v_action,
                coalesce(to_jsonb(v_before), '{}'::jsonb), coalesce(to_jsonb(v_after), '{}'::jsonb));
        INSERT INTO public.deal_audit_log(deal_id, user_id, action_type, entity_type, entity_id, entity_name, metadata, source)
        VALUES (v_deal, v_uid, 'hours_entry_' || v_action, 'weekly_time_entry',
                coalesce(v_after.id, v_before.id)::text,
                v_phase || ' hours, week of ' || v_week::text,
                jsonb_build_object('before', to_jsonb(v_before), 'after', to_jsonb(v_after), 'request', v_e), 'mcp');
      END IF;

      v_items := v_items || jsonb_build_object(
        'index', v_idx, 'action', v_action, 'deal_id', v_deal, 'company', v_company,
        'week_start_date', v_week, 'phase', v_phase,
        'entry_id', coalesce(v_after.id, v_before.id),
        'before', to_jsonb(v_before), 'after', CASE WHEN v_action = 'deleted' THEN NULL ELSE to_jsonb(v_after) END);
    END LOOP;

    FOR v_k IN SELECT jsonb_object_keys(v_deals) LOOP
      SELECT coalesce(d.pre_signing_hours, 0), coalesce(d.post_signing_hours, 0) INTO v_pre, v_post
        FROM public.deals d WHERE d.id = v_k::uuid;
      v_deals := jsonb_set(v_deals, ARRAY[v_k, 'stored_after'],
        jsonb_build_object('pre_signing_hours', v_pre, 'post_signing_hours', v_post, 'total_hours', v_pre + v_post));
      IF (v_deals->v_k->>'total_mismatch_before')::boolean
         AND (v_deals->v_k->'stored_before') IS DISTINCT FROM jsonb_build_object('pre_signing_hours', v_pre, 'post_signing_hours', v_post) THEN
        v_mismatch := true;
        v_warnings := v_warnings || to_jsonb(format(
          'Deal %s (%s): its stored totals did not match its logged entries, so saving replaces the stored totals with the sum of logged entries.',
          v_deals->v_k->>'company', v_k));
      END IF;
    END LOOP;

    FOR v_w IN SELECT DISTINCT unnest(v_weeks) LOOP
      SELECT count(DISTINCT deal_id) INTO v_cnt FROM public.weekly_time_entries
       WHERE user_id = v_uid AND week_start_date = v_w;
      UPDATE public.weekly_hours_tasks
         SET deals_submitted = v_cnt,
             status = CASE WHEN status = 'open' AND v_cnt > 0 THEN 'in_progress' ELSE status END
       WHERE user_id = v_uid AND week_start_date = v_w
         AND (deals_submitted <> v_cnt OR (status = 'open' AND v_cnt > 0))
       RETURNING * INTO v_task;
      IF FOUND THEN
        v_subs := v_subs || jsonb_build_object('week_start_date', v_w, 'status', v_task.status,
          'deals_submitted', v_task.deals_submitted, 'total_deals', v_task.total_deals);
      END IF;
    END LOOP;

    v_result := jsonb_build_object(
      'dry_run', p_dry_run,
      'summary', jsonb_build_object('created', v_created, 'updated', v_updated, 'deleted', v_deleted, 'unchanged', v_unchanged),
      'entries', v_items,
      'deals', (SELECT coalesce(jsonb_agg(value), '[]'::jsonb) FROM jsonb_each(v_deals)),
      'weekly_submissions_updated', v_subs,
      'warnings', v_warnings);

    IF v_mismatch AND NOT p_allow_total_mismatch THEN
      v_result := v_result || jsonb_build_object('blocked', true, 'dry_run', true,
        'message', 'Nothing was saved. At least one deal has stored totals that differ from its logged entries; saving would replace them. Repeat with acknowledge_total_mismatch=true to proceed.');
      RAISE EXCEPTION USING ERRCODE = 'P0D01', MESSAGE = v_result::text;
    END IF;
    IF p_dry_run THEN RAISE EXCEPTION USING ERRCODE = 'P0D01', MESSAGE = v_result::text; END IF;

    INSERT INTO public.mcp_hours_write_log(user_id, tool, idempotency_key, request, result)
    VALUES (v_uid, 'write_deal_hours', p_idempotency_key, p_entries, v_result);
  EXCEPTION WHEN SQLSTATE 'P0D01' THEN
    v_result := SQLERRM::jsonb;
  END;
  RETURN v_result;
END $function$;

CREATE OR REPLACE FUNCTION public.mcp_write_task_time(
  p_action text,
  p_task_id uuid DEFAULT NULL,
  p_entry_id uuid DEFAULT NULL,
  p_payload jsonb DEFAULT '{}'::jsonb,
  p_dry_run boolean DEFAULT true,
  p_idempotency_key text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_prev jsonb;
  v_result jsonb;
  v_before public.task_time_entries;
  v_after public.task_time_entries;
  v_task_id uuid;
  v_deal uuid;
  v_title text;
  v_minutes int;
  v_logged boolean := false;
  v_action text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF p_action NOT IN ('log','delete') THEN RAISE EXCEPTION 'Unknown action'; END IF;
  IF p_idempotency_key IS NOT NULL THEN
    SELECT result INTO v_prev FROM public.mcp_hours_write_log
     WHERE user_id = v_uid AND tool = 'task_time_' || p_action AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN v_prev || jsonb_build_object('replayed', true, 'dry_run', p_dry_run,
        'message', 'This idempotency key was already applied; nothing was changed again.');
    END IF;
  END IF;

  IF p_action = 'log' THEN
    v_task_id := p_task_id;
  ELSE
    SELECT * INTO v_before FROM public.task_time_entries WHERE id = p_entry_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Task time entry not found or access denied'; END IF;
    IF v_before.user_id <> v_uid THEN RAISE EXCEPTION 'Only the person who logged this time can delete it'; END IF;
    v_task_id := v_before.task_id;
  END IF;
  SELECT t.deal_id, t.title INTO v_deal, v_title FROM public.tasks t WHERE t.id = v_task_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Task not found or access denied'; END IF;

  BEGIN
    IF p_action = 'log' THEN
      v_minutes := (p_payload->>'duration_minutes')::int;
      IF v_minutes IS NULL OR v_minutes < 1 OR v_minutes > 1440 THEN
        RAISE EXCEPTION 'duration_minutes must be between 1 and 1440';
      END IF;
      INSERT INTO public.task_time_entries(task_id, user_id, duration_minutes, description, logged_date)
      VALUES (v_task_id, v_uid, v_minutes, nullif(btrim(p_payload->>'description'), ''),
              coalesce(nullif(p_payload->>'logged_date', '')::date, CURRENT_DATE))
      RETURNING * INTO v_after;
      v_action := 'task_time_logged';
    ELSE
      DELETE FROM public.task_time_entries WHERE id = p_entry_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Task time entry not found or access denied'; END IF;
      v_action := 'task_time_deleted';
    END IF;

    IF v_deal IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.deals d WHERE d.id = v_deal AND d.company_id = ANY (public.get_user_company_ids(v_uid))) THEN
      INSERT INTO public.deal_activity(deal_id, user_id, source, action_type, before, after)
      VALUES (v_deal, v_uid, 'mcp', v_action, coalesce(to_jsonb(v_before), '{}'::jsonb), coalesce(to_jsonb(v_after), '{}'::jsonb));
      INSERT INTO public.deal_audit_log(deal_id, user_id, action_type, entity_type, entity_id, entity_name, metadata, source)
      VALUES (v_deal, v_uid, v_action, 'task_time_entry', coalesce(v_after.id, v_before.id)::text, v_title,
              jsonb_build_object('before', to_jsonb(v_before), 'after', to_jsonb(v_after), 'task_id', v_task_id), 'mcp');
      v_logged := true;
    END IF;

    v_result := jsonb_build_object('dry_run', p_dry_run, 'action', p_action, 'task_id', v_task_id, 'task_title', v_title,
      'deal_id', v_deal, 'before', to_jsonb(v_before), 'after', to_jsonb(v_after),
      'deal_history_logged', v_logged,
      'task_total_minutes', (SELECT coalesce(sum(duration_minutes), 0) FROM public.task_time_entries WHERE task_id = v_task_id));
    IF p_dry_run THEN RAISE EXCEPTION USING ERRCODE = 'P0D01', MESSAGE = v_result::text; END IF;
    INSERT INTO public.mcp_hours_write_log(user_id, tool, idempotency_key, request, result)
    VALUES (v_uid, 'task_time_' || p_action, p_idempotency_key,
            jsonb_build_object('task_id', p_task_id, 'entry_id', p_entry_id, 'payload', p_payload), v_result);
  EXCEPTION WHEN SQLSTATE 'P0D01' THEN
    v_result := SQLERRM::jsonb;
  END;
  RETURN v_result;
END $function$;

CREATE OR REPLACE FUNCTION public.mcp_update_weekly_hours_submission(
  p_week date,
  p_action text,
  p_dry_run boolean DEFAULT true
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_before public.weekly_hours_tasks;
  v_after public.weekly_hours_tasks;
  v_cnt int;
  v_read int := 0;
  v_result jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF p_action NOT IN ('complete','reopen','refresh_progress') THEN RAISE EXCEPTION 'Unknown action'; END IF;
  SELECT * INTO v_before FROM public.weekly_hours_tasks WHERE user_id = v_uid AND week_start_date = p_week FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No weekly hours submission exists for you for the week of %', p_week; END IF;
  SELECT count(DISTINCT deal_id) INTO v_cnt FROM public.weekly_time_entries
   WHERE user_id = v_uid AND week_start_date = p_week;

  BEGIN
    IF p_action = 'complete' THEN
      UPDATE public.weekly_hours_tasks SET status = 'completed', completed_at = now()
       WHERE id = v_before.id RETURNING * INTO v_after;
      UPDATE public.flex_notifications SET read_at = now()
       WHERE user_id = v_uid AND alert_type = 'weekly_hours_reminder' AND read_at IS NULL;
      GET DIAGNOSTICS v_read = ROW_COUNT;
    ELSIF p_action = 'reopen' THEN
      UPDATE public.weekly_hours_tasks
         SET status = CASE WHEN v_cnt > 0 THEN 'in_progress' ELSE 'open' END, completed_at = NULL, deals_submitted = v_cnt
       WHERE id = v_before.id RETURNING * INTO v_after;
    ELSE
      UPDATE public.weekly_hours_tasks
         SET deals_submitted = v_cnt,
             status = CASE WHEN status = 'open' AND v_cnt > 0 THEN 'in_progress' ELSE status END
       WHERE id = v_before.id RETURNING * INTO v_after;
    END IF;
    v_result := jsonb_build_object('dry_run', p_dry_run, 'action', p_action, 'before', to_jsonb(v_before), 'after', to_jsonb(v_after),
      'deals_with_hours_this_week', v_cnt, 'reminder_notifications_marked_read', v_read);
    IF p_dry_run THEN RAISE EXCEPTION USING ERRCODE = 'P0D01', MESSAGE = v_result::text; END IF;
    INSERT INTO public.mcp_hours_write_log(user_id, tool, request, result)
    VALUES (v_uid, 'weekly_hours_submission_' || p_action, jsonb_build_object('week_start_date', p_week), v_result);
  EXCEPTION WHEN SQLSTATE 'P0D01' THEN
    v_result := SQLERRM::jsonb;
  END;
  RETURN v_result;
END $function$;

CREATE OR REPLACE FUNCTION public.mcp_recalculate_deal_hours(
  p_deal_id uuid,
  p_dry_run boolean DEFAULT true
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_company text;
  v_company_id uuid;
  v_pre numeric; v_post numeric; v_lpre numeric; v_lpost numeric;
  v_n int;
  v_before jsonb; v_after jsonb;
  v_result jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('deal_hours:' || p_deal_id::text));
  SELECT d.company, d.company_id, coalesce(d.pre_signing_hours, 0), coalesce(d.post_signing_hours, 0)
    INTO v_company, v_company_id, v_pre, v_post FROM public.deals d WHERE d.id = p_deal_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Deal not found or access denied'; END IF;
  IF v_company_id IS NULL OR NOT (v_company_id = ANY (public.get_user_company_ids(v_uid))) THEN
    RAISE EXCEPTION 'Hours can only be recalculated on deals in a workspace you belong to';
  END IF;
  SELECT count(*), coalesce(sum(hours) FILTER (WHERE phase = 'pre_signing'), 0),
         coalesce(sum(hours) FILTER (WHERE phase = 'post_signing'), 0)
    INTO v_n, v_lpre, v_lpost FROM public.weekly_time_entries WHERE deal_id = p_deal_id;
  v_before := jsonb_build_object('pre_signing_hours', v_pre, 'post_signing_hours', v_post, 'total_hours', v_pre + v_post);
  v_after := jsonb_build_object('pre_signing_hours', v_lpre, 'post_signing_hours', v_lpost, 'total_hours', v_lpre + v_lpost);
  v_result := jsonb_build_object('dry_run', p_dry_run, 'deal_id', p_deal_id, 'company', v_company,
    'logged_entries', v_n, 'stored_totals', v_before, 'logged_totals', v_after);
  IF v_n = 0 THEN
    RETURN v_result || jsonb_build_object('changed', false, 'refused', true,
      'message', 'This deal has no logged weekly entries, so its stored totals were left alone (recalculating would set them to zero).');
  END IF;
  IF v_pre = v_lpre AND v_post = v_lpost THEN
    RETURN v_result || jsonb_build_object('changed', false, 'message', 'Stored totals already match the logged entries.');
  END IF;

  BEGIN
    UPDATE public.deals SET pre_signing_hours = v_lpre, post_signing_hours = v_lpost WHERE id = p_deal_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'You are not allowed to update this deal'; END IF;
    INSERT INTO public.deal_activity(deal_id, user_id, source, action_type, before, after)
    VALUES (p_deal_id, v_uid, 'mcp', 'hours_totals_recalculated', v_before, v_after);
    INSERT INTO public.deal_audit_log(deal_id, user_id, action_type, entity_type, entity_id, entity_name, metadata, source)
    VALUES (p_deal_id, v_uid, 'hours_totals_recalculated', 'deal', p_deal_id::text, v_company,
            jsonb_build_object('before', v_before, 'after', v_after, 'logged_entries', v_n), 'mcp');
    v_result := v_result || jsonb_build_object('changed', true);
    IF p_dry_run THEN RAISE EXCEPTION USING ERRCODE = 'P0D01', MESSAGE = v_result::text; END IF;
    INSERT INTO public.mcp_hours_write_log(user_id, tool, request, result)
    VALUES (v_uid, 'recalculate_deal_hours', jsonb_build_object('deal_id', p_deal_id), v_result);
  EXCEPTION WHEN SQLSTATE 'P0D01' THEN
    v_result := SQLERRM::jsonb;
  END;
  RETURN v_result;
END $function$;

REVOKE ALL ON FUNCTION public.mcp_write_deal_hours(jsonb, boolean, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mcp_write_task_time(text, uuid, uuid, jsonb, boolean, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mcp_update_weekly_hours_submission(date, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mcp_recalculate_deal_hours(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mcp_write_deal_hours(jsonb, boolean, text, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mcp_write_task_time(text, uuid, uuid, jsonb, boolean, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mcp_update_weekly_hours_submission(date, text, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mcp_recalculate_deal_hours(uuid, boolean) TO authenticated, service_role;