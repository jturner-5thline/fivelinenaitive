-- Closing date required from a configured stage onwards (5th Line "Active Deals" only).
-- Additive: no deal row is changed.
ALTER TABLE public.deal_pipelines
  ADD COLUMN IF NOT EXISTS closing_date_required_from_stage text;

COMMENT ON COLUMN public.deal_pipelines.closing_date_required_from_stage IS
  'Stage id from which deals in this pipeline must have a closing date. NULL = no requirement. On-hold, client-paused and closed stages are always exempt.';

UPDATE public.deal_pipelines
   SET closing_date_required_from_stage = 'proposal-issued'
 WHERE id = 'b78ad452-b489-4c89-8a91-789347c05f79'
   AND company_id = '44556c46-9127-4b12-b14e-d6fee784afcf';

-- Mirrors stageRequiresClosingDate() in src/lib/closingDateRule.ts.
-- A deal without a pipeline counts as being in its workspace's default pipeline, as on the board.
CREATE OR REPLACE FUNCTION public.deal_stage_requires_closing_date(
  p_pipeline_id uuid, p_company_id uuid, p_stage text
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH pipeline AS (
    SELECT stages, closing_date_required_from_stage AS from_stage
      FROM public.deal_pipelines
     WHERE id = COALESCE(p_pipeline_id, (
             SELECT id FROM public.deal_pipelines
              WHERE company_id = p_company_id AND is_default
              ORDER BY position LIMIT 1))
       AND closing_date_required_from_stage IS NOT NULL
  ), stage AS (
    SELECT p.from_stage, e.item->>'id' AS id, lower(btrim(e.item->>'label')) AS label, e.pos
      FROM pipeline p
     CROSS JOIN LATERAL jsonb_array_elements(p.stages) WITH ORDINALITY AS e(item, pos)
  )
  SELECT EXISTS (
    SELECT 1
      FROM stage cur
      JOIN stage first_required ON first_required.id = cur.from_stage
     WHERE (cur.id = p_stage OR cur.label = lower(btrim(p_stage)))
       AND cur.pos >= first_required.pos
       AND cur.id NOT IN ('on-hold', 'closed-won', 'closed-lost')
       AND cur.label NOT IN ('deal/diligence paused/on hold', 'client paused deal', 'closed won', 'closed lost')
  );
$$;

REVOKE ALL ON FUNCTION public.deal_stage_requires_closing_date(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.deal_stage_requires_closing_date(uuid, uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.deals_require_closing_date()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.closing_date IS NOT NULL THEN
    RETURN NEW;
  END IF;
  -- Deals that already sit in a required stage without a date stay editable
  -- until someone moves them.
  IF TG_OP = 'UPDATE' THEN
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
END;
$$;

REVOKE ALL ON FUNCTION public.deals_require_closing_date() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_deals_require_closing_date ON public.deals;
CREATE TRIGGER trg_deals_require_closing_date
  BEFORE INSERT OR UPDATE ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.deals_require_closing_date();
