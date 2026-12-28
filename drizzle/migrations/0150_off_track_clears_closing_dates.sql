-- Off Track deals (5th Line "Active Deals"): closing dates are cleared on the change
-- to Off Track, and the closing-date rule does not apply while a deal is Off Track.
ALTER TABLE public.deal_pipelines
  ADD COLUMN IF NOT EXISTS off_track_rules boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.deal_pipelines.off_track_rules IS
  'Deals turning Off Track here lose their closing dates and their expected fees are left out of Cash Flow.';

UPDATE public.deal_pipelines SET off_track_rules = true
 WHERE id = 'b78ad452-b489-4c89-8a91-789347c05f79';

-- A deal without a pipeline counts as being in the workspace default pipeline.
CREATE OR REPLACE FUNCTION public.deal_off_track_rules_apply(p_pipeline_id uuid, p_company_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE((
    SELECT off_track_rules FROM public.deal_pipelines
     WHERE id = COALESCE(p_pipeline_id, (
             SELECT id FROM public.deal_pipelines
              WHERE company_id = p_company_id AND is_default
              ORDER BY position LIMIT 1))
  ), false);
$$;
REVOKE EXECUTE ON FUNCTION public.deal_off_track_rules_apply(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.deals_clear_dates_off_track()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_sent jsonb;
  v_old jsonb;
  v_previous text;
  v_meta jsonb;
  v_pending jsonb;
BEGIN
  -- Only the change to Off Track clears; later saves keep whatever is entered.
  IF NEW.status IS DISTINCT FROM 'off-track' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status IS NOT DISTINCT FROM 'off-track' THEN RETURN NEW; END IF;
  ELSIF EXISTS (SELECT 1 FROM public.deals WHERE id = NEW.id) THEN
    RETURN NEW; -- an upsert of an existing deal is not a new deal
  END IF;
  IF NOT public.deal_off_track_rules_apply(NEW.pipeline_id, NEW.company_id) THEN RETURN NEW; END IF;

  v_sent := jsonb_strip_nulls(jsonb_build_object(
    'closing_date', NEW.closing_date,
    'projected_close_date', NEW.projected_close_date,
    'dashboard_closing_date', NEW.dashboard_closing_date));
  IF TG_OP = 'UPDATE' THEN
    v_previous := OLD.status;
    v_old := jsonb_strip_nulls(jsonb_build_object(
      'closing_date', OLD.closing_date,
      'projected_close_date', OLD.projected_close_date,
      'dashboard_closing_date', OLD.dashboard_closing_date));
  ELSE
    v_old := v_sent;
  END IF;

  NEW.closing_date := NULL;
  NEW.projected_close_date := NULL;
  NEW.dashboard_closing_date := NULL;

  IF v_old = '{}'::jsonb AND v_sent = '{}'::jsonb THEN RETURN NEW; END IF;

  v_meta := jsonb_build_object('reason', 'Status changed to Off Track', 'previous_status', v_previous, 'old', v_old);
  IF v_sent <> v_old AND v_sent <> '{}'::jsonb THEN
    v_meta := v_meta || jsonb_build_object('sent_with_change', v_sent);
  END IF;

  IF TG_OP = 'UPDATE' THEN
    INSERT INTO public.deal_audit_log (deal_id, user_id, action_type, entity_type, entity_id, entity_name, metadata, source)
    VALUES (NEW.id, auth.uid(), 'off_track_dates_cleared', 'deal', NEW.id::text, 'Closing dates', v_meta, 'off_track_rule');
  ELSE
    -- The deal row does not exist yet; the AFTER INSERT trigger writes the log.
    v_pending := COALESCE(nullif(current_setting('app.off_track_dates', true), '')::jsonb, '{}'::jsonb);
    PERFORM set_config('app.off_track_dates', (v_pending || jsonb_build_object(NEW.id::text, v_meta))::text, true);
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.deals_log_off_track_dates_on_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pending jsonb := COALESCE(nullif(current_setting('app.off_track_dates', true), '')::jsonb, '{}'::jsonb);
BEGIN
  IF v_pending ? NEW.id::text THEN
    INSERT INTO public.deal_audit_log (deal_id, user_id, action_type, entity_type, entity_id, entity_name, metadata, source)
    VALUES (NEW.id, auth.uid(), 'off_track_dates_cleared', 'deal', NEW.id::text, 'Closing dates', v_pending -> NEW.id::text, 'off_track_rule');
    PERFORM set_config('app.off_track_dates', (v_pending - NEW.id::text)::text, true);
  END IF;
  RETURN NEW;
END $$;

-- BEFORE triggers run in name order: after ..._force_archived_when_closed (which
-- may change the status) and before ..._require_closing_date.
DROP TRIGGER IF EXISTS trg_deals_off_track_dates ON public.deals;
CREATE TRIGGER trg_deals_off_track_dates BEFORE INSERT OR UPDATE ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.deals_clear_dates_off_track();
DROP TRIGGER IF EXISTS trg_deals_off_track_dates_log ON public.deals;
CREATE TRIGGER trg_deals_off_track_dates_log AFTER INSERT ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.deals_log_off_track_dates_on_insert();

CREATE OR REPLACE FUNCTION public.deals_require_closing_date()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.closing_date IS NOT NULL THEN
    RETURN NEW;
  END IF;
  -- Off Track deals may have no closing date in any stage.
  IF NEW.status = 'off-track' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'off-track' THEN
      IF NEW.status IS DISTINCT FROM 'on-hold' AND NEW.status IS DISTINCT FROM 'archived' THEN
        IF public.deal_stage_requires_closing_date(NEW.pipeline_id, NEW.company_id, NEW.stage) THEN
          RAISE EXCEPTION 'Add a closing date before taking this deal off Off Track.'
            USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
      END IF;
      -- On Hold and archived need no date unless the same save also moves the deal.
      IF NEW.stage IS NOT DISTINCT FROM OLD.stage
         AND NEW.pipeline_id IS NOT DISTINCT FROM OLD.pipeline_id THEN
        RETURN NEW;
      END IF;
    END IF;
    -- Deals that already sit in a required stage without a date stay editable
    -- until someone moves them.
    IF OLD.closing_date IS NULL
       AND NEW.stage IS NOT DISTINCT FROM OLD.stage
       AND NEW.pipeline_id IS NOT DISTINCT FROM OLD.pipeline_id THEN
      RETURN NEW;
    END IF;
  END IF;
  IF public.deal_stage_requires_closing_date(NEW.pipeline_id, NEW.company_id, NEW.stage) THEN
    RAISE EXCEPTION 'Add a closing date before moving to this stage.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
