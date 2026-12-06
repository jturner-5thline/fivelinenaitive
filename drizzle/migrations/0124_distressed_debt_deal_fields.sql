ALTER TABLE public.deals
  ADD COLUMN IF NOT EXISTS dd_sale_type text,
  ADD COLUMN IF NOT EXISTS dd_total_debt numeric,
  ADD COLUMN IF NOT EXISTS dd_default_status text,
  ADD COLUMN IF NOT EXISTS dd_asking_price numeric,
  ADD COLUMN IF NOT EXISTS dd_arr numeric,
  ADD COLUMN IF NOT EXISTS dd_net_retention numeric,
  ADD COLUMN IF NOT EXISTS dd_ebitda numeric,
  ADD COLUMN IF NOT EXISTS dd_months_of_cash numeric;

COMMENT ON COLUMN public.deals.dd_sale_type IS 'Distressed Debt pipeline only: Note Sale, Article 9 Auction, Recap, Consensual Sale';
COMMENT ON COLUMN public.deals.dd_total_debt IS 'Distressed Debt pipeline only: total debt in dollars';
COMMENT ON COLUMN public.deals.dd_default_status IS 'Distressed Debt pipeline only: Current, In Default, Forbearance / Waiver';
COMMENT ON COLUMN public.deals.dd_asking_price IS 'Distressed Debt pipeline only: asking price / expected recovery in dollars';
COMMENT ON COLUMN public.deals.dd_arr IS 'Distressed Debt pipeline only: revenue / ARR in dollars';
COMMENT ON COLUMN public.deals.dd_net_retention IS 'Distressed Debt pipeline only: net retention in percentage points (105 = 105%)';
COMMENT ON COLUMN public.deals.dd_ebitda IS 'Distressed Debt pipeline only: EBITDA in dollars; negative = cash burn';
COMMENT ON COLUMN public.deals.dd_months_of_cash IS 'Distressed Debt pipeline only: months of cash remaining';

-- Field-level audit, same shape as deals_audit_protected_fields.
CREATE OR REPLACE FUNCTION public.deals_audit_distressed_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  actor uuid := auth.uid();
  o jsonb := to_jsonb(OLD);
  n jsonb := to_jsonb(NEW);
  col text;
BEGIN
  IF actor IS NULL THEN
    actor := OLD.user_id;
  END IF;
  FOREACH col IN ARRAY ARRAY['dd_sale_type','dd_total_debt','dd_default_status','dd_asking_price','dd_arr','dd_net_retention','dd_ebitda','dd_months_of_cash'] LOOP
    IF (o -> col) IS DISTINCT FROM (n -> col) THEN
      INSERT INTO public.deal_audit_log (deal_id, user_id, action_type, entity_type, entity_name, metadata)
      VALUES (NEW.id, actor, 'field_change', 'deal', col,
              jsonb_build_object('field', col, 'old', o -> col, 'new', n -> col));
    END IF;
  END LOOP;
  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.deals_audit_distressed_fields() FROM public, anon, authenticated;

DROP TRIGGER IF EXISTS trg_deals_audit_distressed_fields ON public.deals;
CREATE TRIGGER trg_deals_audit_distressed_fields
  AFTER UPDATE OF dd_sale_type, dd_total_debt, dd_default_status, dd_asking_price, dd_arr, dd_net_retention, dd_ebitda, dd_months_of_cash
  ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.deals_audit_distressed_fields();

-- Let the connector's create-deal routine accept the new columns.
DO $do$
DECLARE
  d text;
  old_tail text := $q$'current_lender_id','current_lender_name'];$q$;
  new_tail text := $q$'current_lender_id','current_lender_name',
    'dd_sale_type','dd_total_debt','dd_default_status','dd_asking_price','dd_arr','dd_net_retention','dd_ebitda','dd_months_of_cash'];$q$;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO d
  FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
  WHERE ns.nspname = 'public' AND p.proname = 'mcp_create_deal';
  IF d IS NULL THEN RAISE EXCEPTION 'mcp_create_deal not found'; END IF;
  IF position('dd_sale_type' in d) = 0 THEN
    IF position(old_tail in d) = 0 THEN RAISE EXCEPTION 'mcp_create_deal allowlist not found'; END IF;
    EXECUTE replace(d, old_tail, new_tail);
  END IF;
END
$do$;