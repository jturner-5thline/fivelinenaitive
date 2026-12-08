CREATE OR REPLACE FUNCTION public.mcp_set_deal_types(p_items jsonb, p_source text DEFAULT 'mcp update_deal')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public'
AS $function$
DECLARE
  v_item jsonb; v_out jsonb := '[]'::jsonb;
  v_deal_id uuid; v_new text; v_expected text; v_old text; v_parsed jsonb;
  v_name text; v_source text; v_old_display text; v_new_display text; v_found boolean;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 OR jsonb_array_length(p_items) > 200 THEN
    RAISE EXCEPTION 'items must be a list of 1 to 200 deal type changes';
  END IF;
  v_source := CASE WHEN p_source IN ('mcp update_deal', 'mcp bulk_set_deal_types') THEN p_source ELSE 'mcp update_deal' END;
  SELECT display_name INTO v_name FROM public.profiles WHERE id = auth.uid();
  v_name := coalesce(nullif(btrim(v_name), ''), auth.jwt() ->> 'email', 'Unknown User');

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    BEGIN
      v_deal_id := (v_item ->> 'deal_id')::uuid;
      v_new := v_item ->> 'deal_type';
      v_expected := v_item ->> 'expected';
      IF v_new IS NOT NULL THEN
        v_parsed := v_new::jsonb;
        IF jsonb_typeof(v_parsed) <> 'array' OR jsonb_array_length(v_parsed) = 0 OR jsonb_array_length(v_parsed) > 20
           OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_parsed) e WHERE jsonb_typeof(e) <> 'string' OR btrim(e #>> '{}') = '' OR length(e #>> '{}') > 100)
           OR (SELECT count(DISTINCT e #>> '{}') <> count(*) FROM jsonb_array_elements(v_parsed) e) THEN
          RAISE EXCEPTION 'deal_type must be a list of distinct deal type ids';
        END IF;
      END IF;

      SELECT deal_type INTO v_old FROM public.deals WHERE id = v_deal_id FOR UPDATE;
      v_found := FOUND;
      IF NOT v_found THEN
        v_out := v_out || jsonb_build_object('deal_id', v_deal_id, 'status', 'error', 'error', 'Deal not found or you do not have permission to update it.');
      ELSIF v_old IS DISTINCT FROM v_expected THEN
        v_out := v_out || jsonb_build_object('deal_id', v_deal_id, 'status', 'error', 'error', 'The deal''s Deal Type changed since it was read; retry.', 'deal_type', v_old);
      ELSIF v_old IS NOT DISTINCT FROM v_new THEN
        v_out := v_out || jsonb_build_object('deal_id', v_deal_id, 'status', 'no_change', 'deal_type', v_old);
      ELSE
        UPDATE public.deals SET deal_type = v_new WHERE id = v_deal_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'You do not have permission to update this deal' USING ERRCODE = '42501'; END IF;

        v_new_display := CASE WHEN v_new IS NULL THEN '' ELSE (SELECT string_agg(e #>> '{}', ',' ORDER BY ord) FROM jsonb_array_elements(v_new::jsonb) WITH ORDINALITY AS t(e, ord)) END;
        BEGIN
          v_old_display := CASE WHEN v_old IS NULL THEN '' WHEN left(btrim(v_old), 1) = '['
            THEN (SELECT string_agg(e #>> '{}', ',' ORDER BY ord) FROM jsonb_array_elements(v_old::jsonb) WITH ORDINALITY AS t(e, ord)) ELSE v_old END;
        EXCEPTION WHEN OTHERS THEN v_old_display := v_old;
        END;

        INSERT INTO public.deal_activity (deal_id, user_id, source, action_type, before, after)
        VALUES (v_deal_id, auth.uid(), v_source, 'deal_type_changed', jsonb_build_object('deal_type', v_old), jsonb_build_object('deal_type', v_new));
        INSERT INTO public.deal_audit_log (deal_id, user_id, action_type, entity_type, entity_name, metadata)
        VALUES (v_deal_id, auth.uid(), 'field_change', 'deal', 'deal_type',
                jsonb_build_object('field', 'deal_type', 'old', v_old, 'new', v_new, 'source', v_source));
        INSERT INTO public.activity_logs (deal_id, user_id, user_display_name, activity_type, description, metadata)
        VALUES (v_deal_id, auth.uid(), v_name, 'deal_updated', 'DealTypes updated',
                jsonb_build_object('field', 'dealTypes', 'oldValue', coalesce(v_old_display, ''), 'newValue', coalesce(v_new_display, ''), 'source', v_source));

        v_out := v_out || jsonb_build_object('deal_id', v_deal_id, 'status', 'changed', 'deal_type', v_new, 'previous', v_old);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_out := v_out || jsonb_build_object('deal_id', v_item ->> 'deal_id', 'status', 'error', 'error', SQLERRM);
    END;
  END LOOP;
  RETURN v_out;
END;
$function$;

REVOKE ALL ON FUNCTION public.mcp_set_deal_types(jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mcp_set_deal_types(jsonb, text) TO authenticated;