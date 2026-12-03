ALTER TABLE public.deal_lenders
  ADD COLUMN IF NOT EXISTS facility_type text,
  ADD COLUMN IF NOT EXISTS tranches text,
  ADD COLUMN IF NOT EXISTS rate_type text,
  ADD COLUMN IF NOT EXISTS rate_index text,
  ADD COLUMN IF NOT EXISTS rate_spread numeric,
  ADD COLUMN IF NOT EXISTS interest_only_months integer,
  ADD COLUMN IF NOT EXISTS advance_rate numeric,
  ADD COLUMN IF NOT EXISTS origination_fee numeric,
  ADD COLUMN IF NOT EXISTS unused_line_fee numeric,
  ADD COLUMN IF NOT EXISTS exit_fee numeric,
  ADD COLUMN IF NOT EXISTS prepayment_terms text,
  ADD COLUMN IF NOT EXISTS personal_guarantee boolean,
  ADD COLUMN IF NOT EXISTS covenants text,
  ADD COLUMN IF NOT EXISTS warrants boolean,
  ADD COLUMN IF NOT EXISTS warrant_coverage text,
  ADD COLUMN IF NOT EXISTS terms_updated_at timestamptz;

ALTER TABLE public.deal_lenders
  ADD CONSTRAINT deal_lenders_rate_type_check CHECK (rate_type IN ('fixed', 'floating'));

COMMENT ON COLUMN public.deal_lenders.facility_type IS 'Term sheet: facility type (Term loan, Delayed-draw term loan, Revolver, ABL, AR facility, Factoring, CAPEX/equipment, MRR line, Revenue-based, Other)';
COMMENT ON COLUMN public.deal_lenders.tranches IS 'Term sheet: short description of any tranches';
COMMENT ON COLUMN public.deal_lenders.rate_type IS 'Term sheet: fixed or floating. Fixed: quote_rate is the fixed rate. Floating: rate_index + rate_spread; quote_rate may hold the current all-in rate';
COMMENT ON COLUMN public.deal_lenders.rate_index IS 'Term sheet (floating only): index name, e.g. SOFR, Prime';
COMMENT ON COLUMN public.deal_lenders.rate_spread IS 'Term sheet (floating only): spread over the index, in %';
COMMENT ON COLUMN public.deal_lenders.interest_only_months IS 'Term sheet: interest-only period in months';
COMMENT ON COLUMN public.deal_lenders.advance_rate IS 'Term sheet: advance rate in % (ABL / AR)';
COMMENT ON COLUMN public.deal_lenders.origination_fee IS 'Term sheet: origination / closing fee, in %';
COMMENT ON COLUMN public.deal_lenders.unused_line_fee IS 'Term sheet: unused line fee, in %';
COMMENT ON COLUMN public.deal_lenders.exit_fee IS 'Term sheet: exit / success fee, in %';
COMMENT ON COLUMN public.deal_lenders.prepayment_terms IS 'Term sheet: prepayment penalty terms, short text';
COMMENT ON COLUMN public.deal_lenders.personal_guarantee IS 'Term sheet: personal guarantee required';
COMMENT ON COLUMN public.deal_lenders.covenants IS 'Term sheet: financial covenants, short text';
COMMENT ON COLUMN public.deal_lenders.warrants IS 'Term sheet: warrants required';
COMMENT ON COLUMN public.deal_lenders.warrant_coverage IS 'Term sheet: warrant coverage if any';
COMMENT ON COLUMN public.deal_lenders.terms_updated_at IS 'Set automatically whenever any term-sheet field (incl. quote_amount, quote_rate, quote_term) changes';

CREATE OR REPLACE FUNCTION public.deal_lenders_set_terms_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.terms_updated_at IS NULL AND (
      NEW.quote_amount IS NOT NULL OR NEW.quote_rate IS NOT NULL OR NEW.quote_term IS NOT NULL
      OR NEW.facility_type IS NOT NULL OR NEW.tranches IS NOT NULL OR NEW.rate_type IS NOT NULL
      OR NEW.rate_index IS NOT NULL OR NEW.rate_spread IS NOT NULL OR NEW.interest_only_months IS NOT NULL
      OR NEW.advance_rate IS NOT NULL OR NEW.origination_fee IS NOT NULL OR NEW.unused_line_fee IS NOT NULL
      OR NEW.exit_fee IS NOT NULL OR NEW.prepayment_terms IS NOT NULL OR NEW.personal_guarantee IS NOT NULL
      OR NEW.covenants IS NOT NULL OR NEW.warrants IS NOT NULL OR NEW.warrant_coverage IS NOT NULL
    ) THEN
      NEW.terms_updated_at := now();
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.quote_amount IS DISTINCT FROM OLD.quote_amount
    OR NEW.quote_rate IS DISTINCT FROM OLD.quote_rate
    OR NEW.quote_term IS DISTINCT FROM OLD.quote_term
    OR NEW.facility_type IS DISTINCT FROM OLD.facility_type
    OR NEW.tranches IS DISTINCT FROM OLD.tranches
    OR NEW.rate_type IS DISTINCT FROM OLD.rate_type
    OR NEW.rate_index IS DISTINCT FROM OLD.rate_index
    OR NEW.rate_spread IS DISTINCT FROM OLD.rate_spread
    OR NEW.interest_only_months IS DISTINCT FROM OLD.interest_only_months
    OR NEW.advance_rate IS DISTINCT FROM OLD.advance_rate
    OR NEW.origination_fee IS DISTINCT FROM OLD.origination_fee
    OR NEW.unused_line_fee IS DISTINCT FROM OLD.unused_line_fee
    OR NEW.exit_fee IS DISTINCT FROM OLD.exit_fee
    OR NEW.prepayment_terms IS DISTINCT FROM OLD.prepayment_terms
    OR NEW.personal_guarantee IS DISTINCT FROM OLD.personal_guarantee
    OR NEW.covenants IS DISTINCT FROM OLD.covenants
    OR NEW.warrants IS DISTINCT FROM OLD.warrants
    OR NEW.warrant_coverage IS DISTINCT FROM OLD.warrant_coverage
  THEN
    NEW.terms_updated_at := now();
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER trg_deal_lenders_terms_updated_at
  BEFORE INSERT OR UPDATE ON public.deal_lenders
  FOR EACH ROW EXECUTE FUNCTION public.deal_lenders_set_terms_updated_at();

CREATE OR REPLACE FUNCTION public.mcp_update_deal_lender_row(p_deal_id uuid, p_id uuid, p_changes jsonb, p_raw boolean DEFAULT false)
 RETURNS deal_lenders
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE r public.deal_lenders; c jsonb := coalesce(p_changes, '{}'::jsonb); k text;
BEGIN
  FOR k IN SELECT jsonb_object_keys(c) LOOP
    IF k NOT IN ('notes','stage','tracking_status','tags','quote_amount','quote_rate','quote_term','pass_reason',
      'submitted_at','approved_at','passed_at','declined_at','excluded_at','on_hold_at','on_deck_at','last_status_change_at','selected_contact_id',
      'facility_type','tranches','rate_type','rate_index','rate_spread','interest_only_months','advance_rate',
      'origination_fee','unused_line_fee','exit_fee','prepayment_terms','personal_guarantee','covenants','warrants','warrant_coverage') THEN
      RAISE EXCEPTION 'Field % is not editable', k;
    END IF;
  END LOOP;
  IF c ? 'rate_type' AND c->>'rate_type' IS NOT NULL AND c->>'rate_type' NOT IN ('fixed','floating') THEN
    RAISE EXCEPTION 'rate_type must be fixed or floating';
  END IF;
  SELECT * INTO r FROM public.deal_lenders WHERE id = p_id AND deal_id = p_deal_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Funding source is not on this deal or is inaccessible'; END IF;
  IF c ? 'selected_contact_id' AND c->>'selected_contact_id' IS NOT NULL THEN
    IF r.master_lender_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.lender_contacts lc
      WHERE lc.id = (c->>'selected_contact_id')::uuid AND lc.lender_id = r.master_lender_id) THEN
      RAISE EXCEPTION 'selected_contact_id must be a contact of this funding source';
    END IF;
  END IF;
  PERFORM set_config('app.dl_raw_timestamps', CASE WHEN p_raw THEN 'on' ELSE 'off' END, true);
  PERFORM set_config('app.allow_clear', 'on', true);
  UPDATE public.deal_lenders d SET
    notes = CASE WHEN c ? 'notes' THEN c->>'notes' ELSE d.notes END,
    stage = CASE WHEN c ? 'stage' THEN c->>'stage' ELSE d.stage END,
    tracking_status = CASE WHEN c ? 'tracking_status' THEN c->>'tracking_status' ELSE d.tracking_status END,
    tags = CASE WHEN c ? 'tags' THEN ARRAY(SELECT jsonb_array_elements_text(c->'tags')) ELSE d.tags END,
    quote_amount = CASE WHEN c ? 'quote_amount' THEN (c->>'quote_amount')::numeric ELSE d.quote_amount END,
    quote_rate = CASE WHEN c ? 'quote_rate' THEN (c->>'quote_rate')::numeric ELSE d.quote_rate END,
    quote_term = CASE WHEN c ? 'quote_term' THEN c->>'quote_term' ELSE d.quote_term END,
    pass_reason = CASE WHEN c ? 'pass_reason' THEN c->>'pass_reason' ELSE d.pass_reason END,
    submitted_at = CASE WHEN c ? 'submitted_at' THEN (c->>'submitted_at')::timestamptz ELSE d.submitted_at END,
    approved_at = CASE WHEN c ? 'approved_at' THEN (c->>'approved_at')::timestamptz ELSE d.approved_at END,
    passed_at = CASE WHEN c ? 'passed_at' THEN (c->>'passed_at')::timestamptz ELSE d.passed_at END,
    declined_at = CASE WHEN c ? 'declined_at' THEN (c->>'declined_at')::timestamptz ELSE d.declined_at END,
    excluded_at = CASE WHEN c ? 'excluded_at' THEN (c->>'excluded_at')::timestamptz ELSE d.excluded_at END,
    on_hold_at = CASE WHEN c ? 'on_hold_at' THEN (c->>'on_hold_at')::timestamptz ELSE d.on_hold_at END,
    on_deck_at = CASE WHEN c ? 'on_deck_at' THEN (c->>'on_deck_at')::timestamptz ELSE d.on_deck_at END,
    last_status_change_at = CASE WHEN c ? 'last_status_change_at' THEN (c->>'last_status_change_at')::timestamptz ELSE d.last_status_change_at END,
    selected_contact_id = CASE WHEN c ? 'selected_contact_id' THEN (c->>'selected_contact_id')::uuid ELSE d.selected_contact_id END,
    facility_type = CASE WHEN c ? 'facility_type' THEN c->>'facility_type' ELSE d.facility_type END,
    tranches = CASE WHEN c ? 'tranches' THEN c->>'tranches' ELSE d.tranches END,
    rate_type = CASE WHEN c ? 'rate_type' THEN c->>'rate_type' ELSE d.rate_type END,
    rate_index = CASE WHEN c ? 'rate_index' THEN c->>'rate_index' ELSE d.rate_index END,
    rate_spread = CASE WHEN c ? 'rate_spread' THEN (c->>'rate_spread')::numeric ELSE d.rate_spread END,
    interest_only_months = CASE WHEN c ? 'interest_only_months' THEN (c->>'interest_only_months')::integer ELSE d.interest_only_months END,
    advance_rate = CASE WHEN c ? 'advance_rate' THEN (c->>'advance_rate')::numeric ELSE d.advance_rate END,
    origination_fee = CASE WHEN c ? 'origination_fee' THEN (c->>'origination_fee')::numeric ELSE d.origination_fee END,
    unused_line_fee = CASE WHEN c ? 'unused_line_fee' THEN (c->>'unused_line_fee')::numeric ELSE d.unused_line_fee END,
    exit_fee = CASE WHEN c ? 'exit_fee' THEN (c->>'exit_fee')::numeric ELSE d.exit_fee END,
    prepayment_terms = CASE WHEN c ? 'prepayment_terms' THEN c->>'prepayment_terms' ELSE d.prepayment_terms END,
    personal_guarantee = CASE WHEN c ? 'personal_guarantee' THEN (c->>'personal_guarantee')::boolean ELSE d.personal_guarantee END,
    covenants = CASE WHEN c ? 'covenants' THEN c->>'covenants' ELSE d.covenants END,
    warrants = CASE WHEN c ? 'warrants' THEN (c->>'warrants')::boolean ELSE d.warrants END,
    warrant_coverage = CASE WHEN c ? 'warrant_coverage' THEN c->>'warrant_coverage' ELSE d.warrant_coverage END,
    updated_at = now()
  WHERE d.id = p_id RETURNING * INTO r;
  IF NOT FOUND THEN RAISE EXCEPTION 'Update was blocked (no permission to edit this funding source)'; END IF;
  PERFORM set_config('app.dl_raw_timestamps', 'off', true);
  PERFORM set_config('app.allow_clear', 'off', true);
  RETURN r;
END $function$;