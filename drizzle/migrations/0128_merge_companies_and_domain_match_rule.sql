-- Company merge (dry run + audited merge), domain-based contact matching rule, and merge-time notification guards.

CREATE INDEX IF NOT EXISTS idx_crm_companies_additional_domains ON public.crm_companies USING gin (additional_domains);
CREATE INDEX IF NOT EXISTS idx_contact_company_match_audit_proposed ON public.contact_company_match_audit (proposed_company_id);

CREATE OR REPLACE FUNCTION public.crm_jsonb_blank(x jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $f$
  SELECT x IS NULL OR x IN ('null'::jsonb, '""'::jsonb, '[]'::jsonb, '{}'::jsonb)
      OR (jsonb_typeof(x) = 'string' AND btrim(x #>> '{}') = '')
$f$;

-- Companies in a workspace that own a domain (primary or additional), best match first:
-- a company linked to a funding source wins, otherwise the oldest company.
CREATE OR REPLACE FUNCTION public.crm_company_domain_candidates(p_org uuid, p_domain text) RETURNS uuid[]
LANGUAGE sql STABLE SET search_path TO 'public' AS $f$
  SELECT COALESCE(array_agg(c.id ORDER BY
           (EXISTS (SELECT 1 FROM public.master_lenders ml WHERE ml.crm_company_id = c.id)) DESC, c.created_at, c.id), '{}')
  FROM public.crm_companies c
  WHERE p_org IS NOT NULL AND nullif(btrim(coalesce(p_domain,'')),'') IS NOT NULL
    AND c.id IN (
      SELECT x.id FROM public.crm_companies x WHERE x.org_company_id = p_org AND x.domain_normalized = lower(btrim(p_domain))
      UNION
      SELECT x.id FROM public.crm_companies x WHERE x.org_company_id = p_org
        AND x.additional_domains && ARRAY[lower(btrim(p_domain)), 'www.' || lower(btrim(p_domain))])
$f$;
REVOKE ALL ON FUNCTION public.crm_company_domain_candidates(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_company_domain_candidates(uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.merge_companies(
  p_keep_company_id uuid, p_merge_company_ids uuid[], p_dry_run boolean DEFAULT true, p_confirm boolean DEFAULT false,
  p_source text DEFAULT NULL, p_change_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_keep uuid := p_keep_company_id;
  v_ids uuid[];
  a public.crm_companies; b public.crm_companies;
  aj jsonb; bj jsonb; nj jsonb; cur jsonb;
  k text; d text; t text;
  v_skip text[] := ARRAY['id','name','domain','additional_domains','notes','tags','org_company_id','created_at','updated_at',
                         'created_by','last_modified_by','domain_normalized','parent_company_id','dedupe_name','dedupe_domain'];
  v_quiet text[] := ARRAY['last_activity_date','next_activity_date','external_ids','custom_fields','source_system','hubspot_company_id','logo_url'];
  v_fill jsonb := '{}'; v_fill_from jsonb := '{}'; v_conflicts jsonb := '[]'; v_merge_list jsonb := '[]';
  v_domain text; v_domains text[]; v_added text[] := '{}'; v_tags text[]; v_tags_added text[] := '{}';
  v_notes text; v_notes_from text[] := '{}'; v_parent uuid;
  v_moves jsonb; v_drops jsonb := '{}'; v_warn jsonb := '[]'; v_lenders text[];
  v_total int; v_moved int; v_sets text; v_deleted int; v_summary text; v_result jsonb;
  v_src text := coalesce(nullif(btrim(p_source), ''), 'merge_companies');
  v_reason text := nullif(btrim(p_change_reason), '');
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501'; END IF;
  IF v_keep IS NULL THEN RAISE EXCEPTION 'keep_company_id is required'; END IF;
  v_ids := array(SELECT DISTINCT x FROM unnest(coalesce(p_merge_company_ids, '{}')) x WHERE x IS NOT NULL AND x <> v_keep ORDER BY x);
  IF cardinality(v_ids) = 0 THEN RAISE EXCEPTION 'Pick at least one other company to merge into the kept company'; END IF;
  IF cardinality(v_ids) > 50 THEN RAISE EXCEPTION 'At most 50 companies can be merged at once'; END IF;
  IF NOT coalesce(p_dry_run, true) THEN
    IF p_confirm IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'confirm: true is required to merge (use dry_run: true to preview)';
    END IF;
    PERFORM 1 FROM public.crm_companies WHERE id = ANY(v_ids || v_keep) ORDER BY id FOR UPDATE;
  END IF;

  SELECT * INTO a FROM public.crm_companies WHERE id = v_keep;
  IF a.id IS NULL THEN RAISE EXCEPTION 'Kept company not found' USING ERRCODE = '42501'; END IF;
  IF NOT (public.is_5thline_user(v_uid) OR (a.org_company_id IS NOT NULL AND public.is_company_member(v_uid, a.org_company_id))) THEN
    RAISE EXCEPTION 'Not allowed to merge these companies' USING ERRCODE = '42501';
  END IF;
  IF (SELECT count(*) FROM public.crm_companies c WHERE c.id = ANY(v_ids) AND c.org_company_id IS NOT DISTINCT FROM a.org_company_id) <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'Every company to merge must exist in the same workspace as the kept company' USING ERRCODE = '42501';
  END IF;

  aj := to_jsonb(a);
  v_domain := nullif(btrim(coalesce(a.domain, '')), '');
  v_domains := coalesce(a.additional_domains, '{}');
  v_tags := coalesce(a.tags, '{}');
  v_parent := CASE WHEN a.parent_company_id = ANY(v_ids) THEN NULL ELSE a.parent_company_id END;

  FOR b IN SELECT * FROM public.crm_companies WHERE id = ANY(v_ids) ORDER BY created_at, id LOOP
    bj := to_jsonb(b);
    v_merge_list := v_merge_list || jsonb_build_object('id', b.id, 'name', b.name, 'domain', b.domain, 'created_at', b.created_at);
    FOR k IN SELECT jsonb_object_keys(bj) LOOP
      IF k = ANY(v_skip) OR jsonb_typeof(bj->k) = 'boolean' OR public.crm_jsonb_blank(bj->k) THEN CONTINUE; END IF;
      cur := coalesce(v_fill->k, aj->k);
      IF public.crm_jsonb_blank(cur) THEN
        v_fill := v_fill || jsonb_build_object(k, bj->k);
        v_fill_from := v_fill_from || jsonb_build_object(k, b.name);
      ELSIF cur <> bj->k AND NOT (k = ANY(v_quiet)) THEN
        v_conflicts := v_conflicts || jsonb_build_object('field', k, 'kept_value', cur, 'merged_value', bj->k, 'merged_company', b.name);
      END IF;
    END LOOP;
    IF v_domain IS NULL AND nullif(btrim(coalesce(b.domain, '')), '') IS NOT NULL THEN
      v_domain := btrim(b.domain);
      v_fill := v_fill || jsonb_build_object('domain', v_domain);
      v_fill_from := v_fill_from || jsonb_build_object('domain', b.name);
    END IF;
    FOREACH d IN ARRAY array_remove(array_prepend(b.domain, coalesce(b.additional_domains, '{}')), NULL) LOOP
      d := coalesce(public.normalize_website_domain(d), nullif(lower(btrim(d)), ''));
      IF d IS NULL THEN CONTINUE; END IF;
      IF d = coalesce(public.normalize_website_domain(v_domain), lower(v_domain), '') THEN CONTINUE; END IF;
      IF EXISTS (SELECT 1 FROM unnest(v_domains) e WHERE coalesce(public.normalize_website_domain(e), lower(btrim(e))) = d) THEN CONTINUE; END IF;
      v_domains := v_domains || d;
      v_added := v_added || d;
    END LOOP;
    FOREACH t IN ARRAY coalesce(b.tags, '{}') LOOP
      IF t IS NOT NULL AND btrim(t) <> '' AND NOT (t = ANY(v_tags)) THEN v_tags := v_tags || t; v_tags_added := v_tags_added || t; END IF;
    END LOOP;
    IF nullif(btrim(coalesce(b.notes, '')), '') IS NOT NULL THEN
      v_notes := concat_ws(E'\n\n', v_notes, 'From merged record: ' || b.name || E'\n' || btrim(b.notes));
      v_notes_from := v_notes_from || b.name;
    END IF;
    IF v_parent IS NULL AND b.parent_company_id IS NOT NULL AND b.parent_company_id <> v_keep AND NOT (b.parent_company_id = ANY(v_ids)) THEN
      v_parent := b.parent_company_id;
    END IF;
  END LOOP;

  v_moves := jsonb_build_object(
    'contacts', (SELECT count(*) FROM public.contacts WHERE crm_company_id = ANY(v_ids)),
    'deals', (SELECT count(*) FROM public.deals WHERE crm_company_id = ANY(v_ids)),
    'deals_referred_by', (SELECT count(*) FROM public.deals WHERE referred_by_crm_company_id = ANY(v_ids)),
    'funding_sources', (SELECT count(*) FROM public.master_lenders WHERE crm_company_id = ANY(v_ids)),
    'funding_source_engagements', (SELECT count(*) FROM public.lender_engagements WHERE crm_company_id = ANY(v_ids)),
    'activities', (SELECT count(*) FROM public.crm_company_activities WHERE crm_company_id = ANY(v_ids)),
    'attachments', (SELECT count(*) FROM public.crm_company_attachments WHERE crm_company_id = ANY(v_ids)),
    'tasks', (SELECT count(*) FROM public.tasks WHERE crm_company_id = ANY(v_ids)),
    'claap_meetings', (SELECT count(*) FROM public.claap_meetings WHERE matched_crm_company_id = ANY(v_ids)),
    'child_companies', (SELECT count(*) FROM public.crm_companies WHERE parent_company_id = ANY(v_ids) AND id <> v_keep AND NOT (id = ANY(v_ids))),
    'contact_match_history', (SELECT count(*) FROM public.contact_company_match_audit WHERE proposed_company_id = ANY(v_ids)));

  SELECT count(*), count(DISTINCT x.user_id) FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.crm_company_team y WHERE y.crm_company_id = v_keep AND y.user_id = x.user_id))
    INTO v_total, v_moved FROM public.crm_company_team x WHERE x.crm_company_id = ANY(v_ids);
  v_moves := v_moves || jsonb_build_object('company_owners', v_moved);
  IF v_total > v_moved THEN v_drops := v_drops || jsonb_build_object('company_owners (same person already on the team)', v_total - v_moved); END IF;

  SELECT count(*), count(DISTINCT x.deal_id) FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.deal_related_parties y WHERE y.crm_company_id = v_keep AND y.deal_id = x.deal_id))
    INTO v_total, v_moved FROM public.deal_related_parties x WHERE x.crm_company_id = ANY(v_ids);
  v_moves := v_moves || jsonb_build_object('deal_related_parties', v_moved);
  IF v_total > v_moved THEN v_drops := v_drops || jsonb_build_object('deal_related_parties (already on the same deal)', v_total - v_moved); END IF;

  SELECT count(*), count(DISTINCT (x.company_id, x.contact_id)) FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.channel_entries y
           WHERE y.crm_company_id = v_keep AND y.company_id = x.company_id AND y.contact_id IS NOT DISTINCT FROM x.contact_id))
    INTO v_total, v_moved FROM public.channel_entries x WHERE x.crm_company_id = ANY(v_ids);
  v_moves := v_moves || jsonb_build_object('channel_entries', v_moved);
  IF v_total > v_moved THEN v_drops := v_drops || jsonb_build_object('channel_entries (same entry already on the kept company)', v_total - v_moved); END IF;

  SELECT count(*), count(DISTINCT x.company_id) FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.channel_partners y WHERE y.crm_company_id = v_keep AND y.company_id = x.company_id))
    INTO v_total, v_moved FROM public.channel_partners x WHERE x.crm_company_id = ANY(v_ids);
  v_moves := v_moves || jsonb_build_object('channel_partner_cards', v_moved);
  IF v_total > v_moved THEN v_drops := v_drops || jsonb_build_object('channel_partner_cards (combined into one card; its status notes and history are kept)', v_total - v_moved); END IF;

  v_moves := coalesce((SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each(v_moves) e WHERE e.value <> '0'::jsonb), '{}');

  SELECT array_agg(DISTINCT ml.name ORDER BY ml.name) INTO v_lenders FROM public.master_lenders ml WHERE ml.crm_company_id = ANY(v_ids || v_keep);
  IF coalesce(cardinality(v_lenders), 0) > 1 THEN
    v_warn := v_warn || to_jsonb('More than one funding source will point at the kept company: ' || array_to_string(v_lenders, ', ') || '. The funding sources themselves are not merged.');
  END IF;
  IF jsonb_array_length(v_conflicts) > 0 THEN
    v_warn := v_warn || to_jsonb(jsonb_array_length(v_conflicts) || ' field(s) differ between the companies; the kept company''s value wins and the other value is only saved in the merge history.');
  END IF;

  v_result := jsonb_build_object(
    'keep_company', jsonb_build_object('id', a.id, 'name', a.name, 'domain', a.domain),
    'merge_companies', v_merge_list,
    'will_move', v_moves,
    'duplicates_dropped', v_drops,
    'fields_filled', v_fill,
    'fields_filled_from', v_fill_from,
    'field_conflicts', v_conflicts,
    'domains_added', to_jsonb(v_added),
    'tags_added', to_jsonb(v_tags_added),
    'notes_appended_from', to_jsonb(v_notes_from),
    'warnings', v_warn);

  IF coalesce(p_dry_run, true) THEN
    RETURN jsonb_build_object('dry_run', true, 'merged', false) || v_result
      || jsonb_build_object('next_step', 'Nothing was changed. Call again with dry_run: false and confirm: true to merge.');
  END IF;

  PERFORM set_config('app.crm_company_merge', 'on', true);

  -- Keep the merged companies' own field history, then record one entry per merged company with its full last state.
  UPDATE public.crm_record_field_audit h
     SET record_id = v_keep, change_reason = concat_ws(' | ', h.change_reason, 'From merged record: ' || c.name)
    FROM public.crm_companies c
   WHERE h.record_type = 'crm_companies' AND h.record_id = c.id AND c.id = ANY(v_ids);

  IF a.org_company_id IS NOT NULL THEN
    INSERT INTO public.crm_record_field_audit (record_type, record_id, org_company_id, field, old_value, new_value, source, change_reason, actor_user_id)
    SELECT 'crm_companies', v_keep, a.org_company_id, 'merged_company', to_jsonb(c),
           jsonb_build_object('merged_into', v_keep, 'merged_company_id', c.id, 'merged_company_name', c.name, 'moved', v_moves, 'duplicates_dropped', v_drops),
           v_src, v_reason, v_uid
      FROM public.crm_companies c WHERE c.id = ANY(v_ids);
  END IF;

  IF v_fill <> '{}'::jsonb THEN
    SELECT string_agg(format('%I = r.%I', key, key), ', ') INTO v_sets FROM jsonb_object_keys(v_fill) key;
    EXECUTE format('UPDATE public.crm_companies c SET %s FROM jsonb_populate_record(NULL::public.crm_companies, $1) r WHERE c.id = $2', v_sets)
      USING v_fill, v_keep;
  END IF;
  UPDATE public.crm_companies SET
    additional_domains = CASE WHEN cardinality(v_added) > 0 THEN v_domains ELSE additional_domains END,
    tags = CASE WHEN cardinality(v_tags_added) > 0 THEN v_tags ELSE tags END,
    notes = CASE WHEN v_notes IS NULL THEN notes ELSE concat_ws(E'\n\n', nullif(btrim(coalesce(notes, '')), ''), v_notes) END,
    parent_company_id = v_parent,
    last_modified_by = v_uid,
    updated_at = now()
  WHERE id = v_keep;

  IF a.org_company_id IS NOT NULL THEN
    SELECT to_jsonb(c) INTO nj FROM public.crm_companies c WHERE c.id = v_keep;
    INSERT INTO public.crm_record_field_audit (record_type, record_id, org_company_id, field, old_value, new_value, source, change_reason, actor_user_id)
    SELECT 'crm_companies', v_keep, a.org_company_id, e.key, aj->e.key, nj->e.key, v_src,
           concat_ws(' | ', v_reason, CASE WHEN v_fill ? e.key THEN 'Filled from merged record: ' || (v_fill_from->>e.key) ELSE 'Company merge' END), v_uid
      FROM jsonb_each(nj) e
     WHERE (v_fill ? e.key OR e.key IN ('additional_domains', 'tags', 'notes', 'parent_company_id'))
       AND (aj->e.key) IS DISTINCT FROM e.value;
  END IF;

  -- Channel partner cards: keep one card per workspace and carry status notes and history onto it.
  CREATE TEMP TABLE _cp_keep ON COMMIT DROP AS
  SELECT cp.id AS old_id, coalesce(
      (SELECT x.id FROM public.channel_partners x WHERE x.company_id = cp.company_id AND x.crm_company_id = v_keep LIMIT 1),
      (SELECT min(x.id::text)::uuid FROM public.channel_partners x WHERE x.company_id = cp.company_id AND x.crm_company_id = ANY(v_ids))
    ) AS keep_id
  FROM public.channel_partners cp WHERE cp.crm_company_id = ANY(v_ids);
  UPDATE public.channel_partner_history h SET occurred_at = s.first_added
  FROM (SELECT kk.keep_id, min(dd.occurred_at) AS first_added FROM _cp_keep kk
        JOIN public.channel_partner_history dd ON dd.channel_partner_id = kk.old_id AND dd.event_type = 'added'
        GROUP BY kk.keep_id) s
  WHERE h.channel_partner_id = s.keep_id AND h.event_type = 'added' AND s.first_added < h.occurred_at;
  UPDATE public.channel_partner_history h SET channel_partner_id = kk.keep_id FROM _cp_keep kk
  WHERE h.channel_partner_id = kk.old_id AND kk.old_id <> kk.keep_id AND h.event_type <> 'added';
  UPDATE public.channel_partner_status_notes n SET channel_partner_id = kk.keep_id FROM _cp_keep kk
  WHERE n.channel_partner_id = kk.old_id AND kk.old_id <> kk.keep_id;
  DROP TABLE _cp_keep;

  DELETE FROM public.channel_partners cp WHERE cp.crm_company_id = ANY(v_ids)
    AND EXISTS (SELECT 1 FROM public.channel_partners x WHERE x.company_id = cp.company_id AND x.crm_company_id = v_keep);
  DELETE FROM public.channel_partners cp WHERE cp.crm_company_id = ANY(v_ids)
    AND cp.id <> (SELECT min(x.id::text)::uuid FROM public.channel_partners x WHERE x.company_id = cp.company_id AND x.crm_company_id = ANY(v_ids));
  UPDATE public.channel_partners SET crm_company_id = v_keep WHERE crm_company_id = ANY(v_ids);

  DELETE FROM public.crm_company_team x WHERE x.crm_company_id = ANY(v_ids)
    AND EXISTS (SELECT 1 FROM public.crm_company_team y WHERE y.user_id = x.user_id AND (y.crm_company_id = v_keep OR (y.crm_company_id = ANY(v_ids) AND y.id::text < x.id::text)));
  UPDATE public.crm_company_team SET crm_company_id = v_keep WHERE crm_company_id = ANY(v_ids);

  DELETE FROM public.deal_related_parties x WHERE x.crm_company_id = ANY(v_ids)
    AND EXISTS (SELECT 1 FROM public.deal_related_parties y WHERE y.deal_id = x.deal_id AND (y.crm_company_id = v_keep OR (y.crm_company_id = ANY(v_ids) AND y.id::text < x.id::text)));
  UPDATE public.deal_related_parties SET crm_company_id = v_keep WHERE crm_company_id = ANY(v_ids);

  DELETE FROM public.channel_entries x WHERE x.crm_company_id = ANY(v_ids)
    AND EXISTS (SELECT 1 FROM public.channel_entries y WHERE y.company_id = x.company_id
      AND y.contact_id IS NOT DISTINCT FROM x.contact_id
      AND (y.crm_company_id = v_keep OR (y.crm_company_id = ANY(v_ids) AND y.id::text < x.id::text)));
  UPDATE public.channel_entries SET crm_company_id = v_keep WHERE crm_company_id = ANY(v_ids);

  -- Retry keys are unique per company: keep both notes when the same key exists on two of the companies.
  UPDATE public.crm_company_activities m
     SET metadata = jsonb_set(m.metadata, '{mcp_idempotency_key}', to_jsonb((m.metadata->>'mcp_idempotency_key') || ':merged:' || m.crm_company_id::text))
   WHERE m.crm_company_id = ANY(v_ids) AND m.metadata ? 'mcp_idempotency_key'
     AND EXISTS (SELECT 1 FROM public.crm_company_activities x WHERE x.id <> m.id AND x.crm_company_id = ANY(v_ids || v_keep)
                 AND x.metadata->>'mcp_idempotency_key' = m.metadata->>'mcp_idempotency_key');

  UPDATE public.contacts SET crm_company_id = v_keep WHERE crm_company_id = ANY(v_ids);
  UPDATE public.deals SET crm_company_id = v_keep WHERE crm_company_id = ANY(v_ids);
  UPDATE public.deals SET referred_by_crm_company_id = v_keep WHERE referred_by_crm_company_id = ANY(v_ids);
  UPDATE public.tasks SET crm_company_id = v_keep WHERE crm_company_id = ANY(v_ids);
  UPDATE public.master_lenders SET crm_company_id = v_keep WHERE crm_company_id = ANY(v_ids);
  UPDATE public.lender_engagements SET crm_company_id = v_keep WHERE crm_company_id = ANY(v_ids);
  UPDATE public.crm_company_activities SET crm_company_id = v_keep WHERE crm_company_id = ANY(v_ids);
  UPDATE public.crm_company_attachments SET crm_company_id = v_keep WHERE crm_company_id = ANY(v_ids);
  UPDATE public.claap_meetings SET matched_crm_company_id = v_keep WHERE matched_crm_company_id = ANY(v_ids);
  UPDATE public.contact_company_match_audit SET proposed_company_id = v_keep WHERE proposed_company_id = ANY(v_ids);
  UPDATE public.crm_companies SET parent_company_id = v_keep WHERE parent_company_id = ANY(v_ids) AND id <> v_keep AND NOT (id = ANY(v_ids));

  v_summary := 'Merged into this company: ' || (SELECT string_agg(e->>'name', ', ') FROM jsonb_array_elements(v_merge_list) e) || '.'
    || coalesce(' Moved: ' || (SELECT string_agg((e.value #>> '{}') || ' ' || replace(e.key, '_', ' '), ', ') FROM jsonb_each(v_moves) e) || '.', '');
  INSERT INTO public.crm_company_activities (crm_company_id, activity_type, subject, body, occurred_at, logged_by, source, metadata)
  VALUES (v_keep, 'note', 'Companies merged', v_summary, now(), v_uid, 'merge',
          jsonb_build_object('merge', true, 'merged_company_ids', to_jsonb(v_ids), 'requested_via', v_src));

  DELETE FROM public.crm_companies WHERE id = ANY(v_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  IF v_deleted <> cardinality(v_ids) THEN RAISE EXCEPTION 'Merge could not remove every merged company; nothing was changed'; END IF;

  PERFORM set_config('app.crm_company_merge', '', true);
  RETURN jsonb_build_object('dry_run', false, 'merged', true, 'merged_count', v_deleted, 'removed_company_ids', to_jsonb(v_ids)) || v_result;
END $fn$;
REVOKE ALL ON FUNCTION public.merge_companies(uuid, uuid[], boolean, boolean, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.merge_companies(uuid, uuid[], boolean, boolean, text, text) TO authenticated, service_role;

-- The duplicates screen keeps its entry point but now runs the same audited merge.
CREATE OR REPLACE FUNCTION public.merge_crm_companies(p_primary_id uuid, p_duplicate_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE r jsonb;
BEGIN
  r := public.merge_companies(p_primary_id, p_duplicate_ids, false, true, 'app', NULL);
  RETURN r || jsonb_build_object('primary_id', p_primary_id, 'merged', r->'merged_count');
END $fn$;

-- The older two-argument merge has no caller check and is not used by the app: close it to API callers.
REVOKE ALL ON FUNCTION public.merge_crm_companies(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- A merge only re-points links, so it must not send deal emails, outbound webhooks or duplicate-task checks.
DO $do$
DECLARE fn text; def text; newdef text;
BEGIN
  FOREACH fn IN ARRAY ARRAY['notify_email_on_deal_event', 'trigger_webhook_sync', 'notify_task_duplicate_check'] LOOP
    SELECT pg_get_functiondef(p.oid) INTO def FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = fn;
    IF def IS NULL THEN RAISE EXCEPTION 'function % not found', fn; END IF;
    IF position('app.crm_company_merge' in def) > 0 THEN CONTINUE; END IF;
    newdef := regexp_replace(def, E'\nBEGIN\n', E'\nBEGIN\n  IF current_setting(''app.crm_company_merge'', true) = ''on'' THEN RETURN COALESCE(NEW, OLD); END IF;\n');
    IF newdef = def THEN RAISE EXCEPTION 'could not add merge guard to %', fn; END IF;
    EXECUTE newdef;
  END LOOP;
END $do$;

-- Contact matching by email domain: with several companies on one domain, pick the one linked to a funding
-- source, otherwise the oldest; also match a company's additional domains.
DO $do$
DECLARE def text; n text;
BEGIN
  SELECT pg_get_functiondef('public.run_contact_company_match(uuid, text, boolean)'::regprocedure) INTO def;
  n := regexp_replace(def, 'SELECT COALESCE\(array_agg\(id ORDER BY created_at\), ''\{\}''\)\s+INTO v_candidates\s+FROM public\.crm_companies\s+WHERE org_company_id = v_org\s+AND domain_normalized = v_domain;',
        'v_candidates := public.crm_company_domain_candidates(v_org, v_domain);');
  IF n = def THEN RAISE EXCEPTION 'match rule: candidate query not found'; END IF; def := n;
  n := replace(def, 'array_agg(id ORDER BY created_at)', 'array_agg(id ORDER BY (EXISTS (SELECT 1 FROM public.master_lenders ml WHERE ml.crm_company_id = crm_companies.id)) DESC, created_at, id)');
  IF n = def THEN RAISE EXCEPTION 'match rule: subdomain query not found'; END IF; def := n;
  n := replace(def, 'ELSIF v_cand_count = 1 AND v_auto_apply THEN', 'ELSIF v_auto_apply THEN');
  IF n = def THEN RAISE EXCEPTION 'match rule: single-candidate branch not found'; END IF; def := n;
  n := replace(def, 'CASE WHEN v_confidence = 1.00 THEN ''single exact domain match''',
        'CASE WHEN v_cand_count > 1 AND EXISTS (SELECT 1 FROM public.master_lenders ml WHERE ml.crm_company_id = v_chosen) THEN ''multiple domain candidates: chose the company linked to a funding source'' WHEN v_cand_count > 1 THEN ''multiple domain candidates: chose the oldest company'' WHEN v_confidence = 1.00 THEN ''single exact domain match''');
  IF n = def THEN RAISE EXCEPTION 'match rule: reason not found'; END IF;
  EXECUTE n;

  -- Funding-source contact import: reuse a company that already owns the lender's website domain before creating one.
  SELECT pg_get_functiondef('public.fn_lender_contact_resolve_crm(uuid, text, text, text, text, text, text, text)'::regprocedure) INTO def;
  n := regexp_replace(def, 'IF crm IS NULL THEN\s+INSERT INTO crm_companies',
        E'IF crm IS NULL AND NOT is_freemail_domain(normalize_website_domain(l.website)) THEN\n      crm := (crm_company_domain_candidates(org, normalize_website_domain(l.website)))[1];\n    END IF;\n    IF crm IS NULL THEN\n      INSERT INTO crm_companies');
  IF n = def THEN RAISE EXCEPTION 'lender contact resolver: insert not found'; END IF;
  EXECUTE n;
END $do$;