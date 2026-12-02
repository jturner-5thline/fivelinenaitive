CREATE TABLE public.mcp_deal_create_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  company_id uuid,
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 200),
  deal_id uuid REFERENCES public.deals(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX mcp_deal_create_log_deal_id_idx ON public.mcp_deal_create_log (deal_id);
GRANT SELECT, INSERT ON public.mcp_deal_create_log TO authenticated;
GRANT ALL ON public.mcp_deal_create_log TO service_role;
ALTER TABLE public.mcp_deal_create_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users read own MCP deal create log" ON public.mcp_deal_create_log
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY "Users insert own MCP deal create log" ON public.mcp_deal_create_log
  FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));

CREATE OR REPLACE FUNCTION public.mcp_create_deal(
  p_row jsonb,
  p_milestones jsonb DEFAULT '[]'::jsonb,
  p_contacts jsonb DEFAULT '[]'::jsonb,
  p_aliases jsonb DEFAULT '[]'::jsonb,
  p_claap_meeting_id uuid DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL,
  p_allow_duplicate boolean DEFAULT false,
  p_dry_run boolean DEFAULT true,
  p_request jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_company uuid;
  v_allowed text[] := ARRAY[
    'company','value','status','stage','engagement_type','deal_type','referred_by','manager','pre_signing_hours',
    'post_signing_hours','retainer_fee','milestone_fee','success_fee_percent','success_fee_minimum','exclusivity',
    'deal_owner','deal_owner_user_id','analyst','owned_by','is_flagged','flag_notes','on_hold','notes','narrative',
    'contact','contact_info','contact_email','contact_title','company_url','business_model','pipeline_id',
    'closing_date','projected_close_date','sourced_via','crm_company_id','deal_class','lead_source','referral_source',
    'referral_source_id','referral_source_contact_id','referred_by_contact_id','referred_by_crm_company_id',
    'opportunity_type','client_type','services_offered','fee_type','mrr','one_time_revenue','contract_start_date',
    'contract_end_date','icp_category','prospect_type','next_step','next_step_date','dm_present','dm_name','outcome',
    'why_not_moving_forward','pain_points_confirmed','objections_raised','competitors_mentioned','key_signal',
    'product_gap_flagged','tags','pricing','current_lender_id','current_lender_name'];
  v_bad text[];
  v_name text;
  v_norm text;
  v_pipeline public.deal_pipelines;
  v_is_dd boolean;
  v_log public.mcp_deal_create_log;
  v_existing jsonb;
  v_dups jsonb;
  v_payload jsonb;
  v_edited jsonb;
  v_cols text;
  v_deal public.deals;
  v_item jsonb;
  v_contacts jsonb := '[]'::jsonb;
  v_aliases jsonb := '[]'::jsonb;
  v_claap jsonb;
  v_result jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501'; END IF;
  IF p_row IS NULL OR jsonb_typeof(p_row) <> 'object' THEN RAISE EXCEPTION 'Invalid deal input'; END IF;
  v_company := public.get_user_company_id(v_uid);
  IF v_company IS NULL THEN RAISE EXCEPTION 'Caller is not a member of any workspace' USING ERRCODE = '42501'; END IF;

  SELECT array_agg(k ORDER BY k) INTO v_bad FROM jsonb_object_keys(p_row) k WHERE k <> ALL (v_allowed);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'Field(s) not accepted by create_deal (system-managed or unknown): %', array_to_string(v_bad, ', ');
  END IF;

  v_name := btrim(regexp_replace(coalesce(p_row->>'company', ''), '\s+', ' ', 'g'));
  IF v_name = '' OR length(v_name) > 300 THEN RAISE EXCEPTION 'company must contain 1 to 300 characters'; END IF;
  v_norm := lower(v_name);

  -- Idempotent replay
  IF p_idempotency_key IS NOT NULL THEN
    IF length(p_idempotency_key) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'idempotency_key must contain 1 to 200 characters'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('mcp_create_deal:key:' || v_uid::text || ':' || p_idempotency_key));
    SELECT * INTO v_log FROM public.mcp_deal_create_log WHERE user_id = v_uid AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      SELECT to_jsonb(d) INTO v_existing FROM public.deals d WHERE d.id = v_log.deal_id;
      RETURN jsonb_build_object('created', false, 'idempotent_replay', true, 'dry_run', p_dry_run,
        'deal', v_existing, 'deal_id', v_log.deal_id, 'first_created_at', v_log.created_at,
        'message', CASE WHEN v_existing IS NULL THEN 'This idempotency_key already created a deal that no longer exists or is not visible to you.'
                        ELSE 'This idempotency_key already created this deal; nothing was changed.' END);
    END IF;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('mcp_create_deal:name:' || v_company::text || ':' || v_norm));

  -- Pipeline (workspace-scoped) and Distressed Debt isolation
  IF nullif(p_row->>'pipeline_id', '') IS NULL THEN RAISE EXCEPTION 'pipeline_id is required'; END IF;
  SELECT * INTO v_pipeline FROM public.deal_pipelines WHERE id = (p_row->>'pipeline_id')::uuid AND company_id = v_company;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pipeline not found in your workspace' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v_pipeline.stages) = 'array' THEN v_pipeline.stages ELSE '[]'::jsonb END) s WHERE s->>'id' = p_row->>'stage') THEN
    RAISE EXCEPTION 'Stage "%" is not a stage of pipeline "%"', p_row->>'stage', v_pipeline.name;
  END IF;
  v_is_dd := v_pipeline.name = 'Distressed Debt';
  IF v_is_dd <> (coalesce(p_row->>'deal_class', 'standard') = 'distressed') THEN
    RAISE EXCEPTION 'Distressed Debt deals must use deal_class "distressed", and deal_class "distressed" is only allowed in the Distressed Debt pipeline';
  END IF;

  -- Linked records must belong to the caller's workspace
  IF p_row ? 'crm_company_id' AND p_row->>'crm_company_id' IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.crm_companies WHERE id = (p_row->>'crm_company_id')::uuid AND org_company_id = v_company) THEN
    RAISE EXCEPTION 'crm_company_id is not a CRM company in your workspace' USING ERRCODE = '42501';
  END IF;
  IF p_row ? 'referred_by_crm_company_id' AND p_row->>'referred_by_crm_company_id' IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.crm_companies WHERE id = (p_row->>'referred_by_crm_company_id')::uuid AND org_company_id = v_company) THEN
    RAISE EXCEPTION 'referred_by_crm_company_id is not a CRM company in your workspace' USING ERRCODE = '42501';
  END IF;
  IF p_row ? 'referred_by_contact_id' AND p_row->>'referred_by_contact_id' IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.contacts WHERE id = (p_row->>'referred_by_contact_id')::uuid AND org_company_id = v_company) THEN
    RAISE EXCEPTION 'referred_by_contact_id is not a contact in your workspace' USING ERRCODE = '42501';
  END IF;
  IF p_row ? 'referral_source_contact_id' AND p_row->>'referral_source_contact_id' IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.contacts WHERE id = (p_row->>'referral_source_contact_id')::uuid AND org_company_id = v_company) THEN
    RAISE EXCEPTION 'referral_source_contact_id is not a contact in your workspace' USING ERRCODE = '42501';
  END IF;
  IF p_row ? 'referral_source_id' AND p_row->>'referral_source_id' IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.referral_sources WHERE id = (p_row->>'referral_source_id')::uuid AND company_id = v_company) THEN
    RAISE EXCEPTION 'referral_source_id is not a referral source in your workspace' USING ERRCODE = '42501';
  END IF;
  IF p_row ? 'current_lender_id' AND p_row->>'current_lender_id' IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.master_lenders WHERE id = (p_row->>'current_lender_id')::uuid) THEN
    RAISE EXCEPTION 'current_lender_id is not a funding source you can access' USING ERRCODE = '42501';
  END IF;
  IF p_row ? 'deal_owner_user_id' AND p_row->>'deal_owner_user_id' IS NOT NULL
     AND NOT public.is_company_member((p_row->>'deal_owner_user_id')::uuid, v_company) THEN
    RAISE EXCEPTION 'deal_owner_user_id is not a member of your workspace' USING ERRCODE = '42501';
  END IF;

  -- Duplicate protection (company name or alias, any pipeline visible to the caller)
  SELECT coalesce(jsonb_agg(x), '[]'::jsonb) INTO v_dups FROM (
    SELECT d.id, d.company, d.pipeline_id, p.name AS pipeline_name, d.stage,
      coalesce((SELECT s->>'label' FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p.stages) = 'array' THEN p.stages ELSE '[]'::jsonb END) s
                WHERE s->>'id' = d.stage LIMIT 1), d.stage) AS stage_label,
      CASE WHEN lower(btrim(regexp_replace(d.company, '\s+', ' ', 'g'))) = v_norm THEN 'company_name' ELSE 'alias' END AS matched_on
    FROM public.deals d
    LEFT JOIN public.deal_pipelines p ON p.id = d.pipeline_id
    WHERE d.merged_into IS NULL
      AND (lower(btrim(regexp_replace(d.company, '\s+', ' ', 'g'))) = v_norm
           OR EXISTS (SELECT 1 FROM public.deal_aliases a WHERE a.deal_id = d.id AND a.alias_normalized = v_norm))
    ORDER BY d.created_at DESC
    LIMIT 10
  ) x;
  IF jsonb_array_length(v_dups) > 0 AND NOT coalesce(p_allow_duplicate, false) THEN
    RETURN jsonb_build_object('created', false, 'dry_run', p_dry_run, 'error', 'duplicate_deal',
      'message', 'A deal with this company name or alias already exists. Use the existing deal, or pass allow_duplicate: true to create another.',
      'duplicates', v_dups);
  END IF;

  -- Build the insert payload: caller identity and workspace come from the session, never the input
  v_payload := (p_row - 'user_id' - 'company_id') || jsonb_build_object('company', v_name);
  SELECT coalesce(jsonb_object_agg(k, true), '{}'::jsonb) INTO v_edited FROM jsonb_object_keys(v_payload) k;
  v_payload := v_payload || jsonb_build_object('user_id', v_uid, 'company_id', v_company, 'user_edited_fields', v_edited);
  IF nullif(p_row->>'notes', '') IS NOT NULL THEN v_payload := v_payload || jsonb_build_object('notes_updated_at', now()); END IF;
  SELECT string_agg(quote_ident(k), ', ') INTO v_cols FROM jsonb_object_keys(v_payload) k;

  BEGIN
    EXECUTE format('INSERT INTO public.deals (%1$s) SELECT %1$s FROM jsonb_populate_record(NULL::public.deals, $1) RETURNING *', v_cols)
      INTO v_deal USING v_payload;

    INSERT INTO public.deal_milestones (deal_id, user_id, title, due_date, completed, position)
    SELECT v_deal.id, v_uid, m->>'title', nullif(m->>'due_date', '')::timestamptz, false, coalesce((m->>'position')::int, 0)
    FROM jsonb_array_elements(coalesce(p_milestones, '[]'::jsonb)) m;

    FOR v_item IN SELECT * FROM jsonb_array_elements(coalesce(p_contacts, '[]'::jsonb)) LOOP
      v_contacts := v_contacts || jsonb_build_array(public.mcp_mutate_deal_relationship(v_deal.id, 'link_deal_contact', v_item));
    END LOOP;
    FOR v_item IN SELECT * FROM jsonb_array_elements(coalesce(p_aliases, '[]'::jsonb)) LOOP
      v_aliases := v_aliases || jsonb_build_array(public.mcp_mutate_deal_relationship(v_deal.id, 'add_deal_alias', jsonb_build_object('alias', v_item #>> '{}')));
    END LOOP;
    IF p_claap_meeting_id IS NOT NULL THEN
      v_claap := public.mcp_update_claap_meeting_deal(p_claap_meeting_id, v_deal.id, 'Linked when the deal was created by MCP create_deal');
    END IF;

    INSERT INTO public.deal_activity (deal_id, user_id, source, action_type, before, after)
    VALUES (v_deal.id, v_uid, 'mcp create_deal', 'deal_created', '{}'::jsonb,
      jsonb_build_object('deal', to_jsonb(v_deal), 'idempotency_key', p_idempotency_key,
        'allow_duplicate', coalesce(p_allow_duplicate, false), 'duplicates_overridden', v_dups));
    IF nullif(p_row->>'notes', '') IS NOT NULL THEN
      INSERT INTO public.deal_activity (deal_id, user_id, source, action_type, before, after)
      VALUES (v_deal.id, v_uid, 'mcp create_deal', 'status_note_updated', jsonb_build_object('notes', ''),
        jsonb_build_object('notes', v_deal.notes, 'mode', 'replace'));
    END IF;
    INSERT INTO public.deal_audit_log (deal_id, user_id, action_type, entity_type, entity_id, entity_name, metadata, source)
    VALUES (v_deal.id, v_uid, 'deal_created', 'deal', v_deal.id::text, v_deal.company,
      jsonb_build_object('request', coalesce(p_request, '{}'::jsonb), 'inserted', v_payload,
        'milestones', jsonb_array_length(coalesce(p_milestones, '[]'::jsonb)), 'contacts', v_contacts,
        'aliases', v_aliases, 'claap', v_claap, 'duplicates_overridden', v_dups), 'mcp');
    IF p_idempotency_key IS NOT NULL THEN
      INSERT INTO public.mcp_deal_create_log (user_id, company_id, idempotency_key, deal_id)
      VALUES (v_uid, v_company, p_idempotency_key, v_deal.id);
    END IF;

    SELECT * INTO v_deal FROM public.deals WHERE id = v_deal.id;
    v_result := jsonb_build_object(
      'created', NOT p_dry_run,
      'dry_run', p_dry_run,
      'deal', to_jsonb(v_deal),
      'inserted_fields', v_payload,
      'duplicates_overridden', v_dups,
      'milestones', (SELECT coalesce(jsonb_agg(jsonb_build_object('title', title, 'due_date', due_date, 'position', position) ORDER BY position), '[]'::jsonb)
                     FROM public.deal_milestones WHERE deal_id = v_deal.id),
      'stage_history', (SELECT coalesce(jsonb_agg(jsonb_build_object('from_stage', from_stage, 'to_stage', to_stage, 'changed_at', changed_at, 'changed_by', changed_by, 'pipeline_id', pipeline_id)), '[]'::jsonb)
                        FROM public.deal_stage_history WHERE deal_id = v_deal.id),
      'contacts', v_contacts,
      'aliases', v_aliases,
      'claap', v_claap);
    IF p_dry_run THEN RAISE EXCEPTION USING ERRCODE = 'P0D01', MESSAGE = v_result::text; END IF;
  EXCEPTION WHEN SQLSTATE 'P0D01' THEN
    v_result := SQLERRM::jsonb;
  END;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.mcp_create_deal(jsonb, jsonb, jsonb, jsonb, uuid, text, boolean, boolean, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mcp_create_deal(jsonb, jsonb, jsonb, jsonb, uuid, text, boolean, boolean, jsonb) TO authenticated, service_role;