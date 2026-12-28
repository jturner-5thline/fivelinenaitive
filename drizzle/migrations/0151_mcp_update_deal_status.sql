CREATE OR REPLACE FUNCTION public.mcp_update_deal_status(
  p_deal_id uuid,
  p_status text,
  p_note text,
  p_pipeline_id uuid,
  p_patch jsonb,
  p_deal_type jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $function$
DECLARE
  c_allowed constant text[] := ARRAY[
    'stage','value','closing_date','deal_owner','manager','narrative','is_flagged','flag_notes','crm_company_id',
    'channel_partner_id','sourced_via','referred_by_contact_id','referral_source_contact_id','referred_by_crm_company_id','referred_by','counted_as_referral',
    'dd_sale_types','dd_total_debt','dd_default_status','dd_asking_price','dd_arr','dd_net_retention','dd_ebitda','dd_months_of_cash',
    'dd_principal','dd_expected_price','dd_credit_bid','dd_bid_deadline','dd_auction_date','dd_close_deadline',
    'dd_intermediary_name','dd_intermediary_contact_id','success_fee_percent'];
  c_empty_notes constant text[] := ARRAY['', '<p></p>', '<p><br></p>'];
  v_patch jsonb := coalesce(p_patch, '{}'::jsonb);
  v_before public.deals; v_after public.deals; v_values public.deals; v_target public.deal_pipelines;
  v_stage jsonb; v_input text; v_key text; v_matches integer; v_set text; v_context text;
  v_old jsonb; v_new jsonb; v_type jsonb; v_old_name text; v_old_label text; v_new_name text; v_new_label text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501'; END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('on-track','at-risk','off-track','on-hold','archived') THEN
    RAISE EXCEPTION 'Invalid status. Valid values: on-track, at-risk, off-track, on-hold, archived, or null to clear.';
  END IF;
  IF coalesce(btrim(p_note), '') = ANY (c_empty_notes) THEN
    RAISE EXCEPTION 'A status change needs a fresh status note.';
  END IF;
  IF jsonb_typeof(v_patch) <> 'object' THEN RAISE EXCEPTION 'Invalid update fields'; END IF;
  FOR v_key IN SELECT jsonb_object_keys(v_patch) LOOP
    IF NOT v_key = ANY (c_allowed) THEN RAISE EXCEPTION 'Unsupported update field: %', v_key; END IF;
  END LOOP;

  SELECT * INTO v_before FROM public.deals WHERE id = p_deal_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Deal not found or you do not have permission to update it' USING ERRCODE = '42501'; END IF;

  IF v_patch ? 'crm_company_id' THEN
    PERFORM 1 FROM public.crm_companies WHERE id = (v_patch ->> 'crm_company_id')::uuid AND org_company_id = v_before.company_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'CRM company not found in this deal workspace or you do not have access' USING ERRCODE = '42501'; END IF;
  END IF;

  IF p_pipeline_id IS NOT NULL THEN
    v_input := btrim(coalesce(v_patch ->> 'stage', ''));
    IF v_input = '' THEN RAISE EXCEPTION 'stage is required when pipeline_id is passed'; END IF;
    SELECT * INTO v_target FROM public.deal_pipelines WHERE id = p_pipeline_id AND company_id = v_before.company_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Target pipeline not found or you do not have access to it in this deal workspace' USING ERRCODE = '42501'; END IF;
    SELECT s INTO v_stage FROM jsonb_array_elements(v_target.stages) s WHERE s ->> 'id' = v_input;
    IF v_stage IS NULL THEN
      SELECT count(*) INTO v_matches FROM jsonb_array_elements(v_target.stages) s WHERE lower(btrim(s ->> 'label')) = lower(v_input);
      IF v_matches > 1 THEN RAISE EXCEPTION 'Ambiguous stage label in target pipeline; use a stage id'; END IF;
      SELECT s INTO v_stage FROM jsonb_array_elements(v_target.stages) s WHERE lower(btrim(s ->> 'label')) = lower(v_input);
    END IF;
    IF v_stage IS NULL OR coalesce(v_stage ->> 'id', '') = '' THEN
      RAISE EXCEPTION 'Stage "%" does not exist in target pipeline "%"', v_input, v_target.name;
    END IF;
    v_patch := v_patch || jsonb_build_object('stage', v_stage ->> 'id', 'pipeline_id', p_pipeline_id);
  END IF;

  -- One UPDATE that names only the passed columns: column-specific triggers must
  -- not run for untouched fields, and the closing-date and Off Track rules must
  -- see the status, date and stage together, as they do for a save in the app.
  v_patch := v_patch || jsonb_build_object('status', p_status, 'notes', p_note, 'notes_updated_at', now());
  v_values := jsonb_populate_record(v_before, v_patch);
  SELECT string_agg(format('%I = r.%I', k, k), ', ') INTO v_set FROM jsonb_object_keys(v_patch) k;
  v_context := current_setting('naitive.mcp_pipeline_move', true);
  IF p_pipeline_id IS NOT NULL THEN PERFORM set_config('naitive.mcp_pipeline_move', 'true', true); END IF;
  EXECUTE format('UPDATE public.deals SET %s, updated_at = now() FROM (SELECT ($1).*) r WHERE deals.id = $2 RETURNING deals.*', v_set)
    INTO v_after USING v_values, p_deal_id;
  IF v_after.id IS NULL THEN RAISE EXCEPTION 'You do not have permission to update this deal' USING ERRCODE = '42501'; END IF;
  PERFORM set_config('naitive.mcp_pipeline_move', coalesce(v_context, ''), true);

  IF p_deal_type IS NOT NULL THEN
    v_type := public.mcp_set_deal_types(jsonb_build_array(p_deal_type || jsonb_build_object('deal_id', p_deal_id)), 'mcp update_deal') -> 0;
    IF v_type ->> 'status' = 'error' THEN RAISE EXCEPTION 'Deal Type was not saved: %', v_type ->> 'error'; END IF;
  END IF;
  SELECT * INTO v_after FROM public.deals WHERE id = p_deal_id;

  -- Previous note into the note history, as the other connector note writes do.
  IF NOT btrim(coalesce(v_before.notes, '')) = ANY (c_empty_notes) AND v_before.notes IS DISTINCT FROM v_after.notes THEN
    INSERT INTO public.deal_status_notes (deal_id, note, user_id) VALUES (p_deal_id, btrim(v_before.notes), auth.uid());
  END IF;
  INSERT INTO public.deal_activity (deal_id, user_id, source, action_type, before, after)
  VALUES (p_deal_id, auth.uid(), 'mcp update_deal', 'status_note_updated',
          jsonb_build_object('notes', coalesce(v_before.notes, '')), jsonb_build_object('notes', v_after.notes, 'mode', 'replace'));

  IF v_before.status IS DISTINCT FROM v_after.status THEN
    INSERT INTO public.deal_activity (deal_id, user_id, source, action_type, before, after)
    VALUES (p_deal_id, auth.uid(), 'mcp update_deal', 'status_changed',
            jsonb_build_object('status', v_before.status), jsonb_build_object('status', v_after.status));
    INSERT INTO public.deal_audit_log (deal_id, user_id, action_type, entity_type, entity_id, entity_name, metadata, source)
    VALUES (p_deal_id, auth.uid(), 'field_change', 'deal', p_deal_id::text, 'status',
            jsonb_build_object('field', 'status', 'old', v_before.status, 'new', v_after.status), 'mcp update_deal');
  END IF;

  IF v_before.pipeline_id IS DISTINCT FROM v_after.pipeline_id OR v_before.stage IS DISTINCT FROM v_after.stage THEN
    SELECT name, (SELECT s ->> 'label' FROM jsonb_array_elements(stages) s WHERE s ->> 'id' = v_before.stage)
      INTO v_old_name, v_old_label FROM public.deal_pipelines WHERE id = v_before.pipeline_id;
    SELECT name, (SELECT s ->> 'label' FROM jsonb_array_elements(stages) s WHERE s ->> 'id' = v_after.stage)
      INTO v_new_name, v_new_label FROM public.deal_pipelines WHERE id = v_after.pipeline_id;
    INSERT INTO public.deal_activity (deal_id, user_id, source, action_type, before, after)
    VALUES (p_deal_id, auth.uid(), 'mcp update_deal',
            CASE WHEN v_before.pipeline_id IS DISTINCT FROM v_after.pipeline_id THEN 'pipeline_changed' ELSE 'stage_changed' END,
            jsonb_build_object('pipeline_id', v_before.pipeline_id, 'pipeline_name', v_old_name, 'stage', v_before.stage, 'stage_label', coalesce(v_old_label, v_before.stage)),
            jsonb_build_object('pipeline_id', v_after.pipeline_id, 'pipeline_name', v_new_name, 'stage', v_after.stage, 'stage_label', coalesce(v_new_label, v_after.stage)));
  END IF;

  SELECT jsonb_object_agg(k, to_jsonb(v_before) -> k), jsonb_object_agg(k, to_jsonb(v_after) -> k) INTO v_old, v_new
    FROM jsonb_object_keys(coalesce(p_patch, '{}'::jsonb)) k
   WHERE k <> 'stage' AND (to_jsonb(v_before) -> k) IS DISTINCT FROM (to_jsonb(v_after) -> k);
  IF v_old IS NOT NULL THEN
    INSERT INTO public.deal_activity (deal_id, user_id, source, action_type, before, after)
    VALUES (p_deal_id, auth.uid(), 'mcp update_deal', 'deal_updated', v_old, v_new);
  END IF;

  RETURN to_jsonb(v_after);
END
$function$;

REVOKE EXECUTE ON FUNCTION public.mcp_update_deal_status(uuid, text, text, uuid, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mcp_update_deal_status(uuid, text, text, uuid, jsonb, jsonb) TO authenticated;