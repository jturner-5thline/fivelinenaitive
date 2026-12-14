-- 1. New nullable Distressed Debt columns
ALTER TABLE public.deals
  ADD COLUMN IF NOT EXISTS dd_principal numeric,
  ADD COLUMN IF NOT EXISTS dd_expected_price numeric,
  ADD COLUMN IF NOT EXISTS dd_credit_bid numeric,
  ADD COLUMN IF NOT EXISTS dd_bid_deadline date,
  ADD COLUMN IF NOT EXISTS dd_auction_date date,
  ADD COLUMN IF NOT EXISTS dd_close_deadline date,
  ADD COLUMN IF NOT EXISTS dd_intermediary_name text,
  ADD COLUMN IF NOT EXISTS dd_intermediary_contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS dd_sale_types text[];

CREATE INDEX IF NOT EXISTS deals_dd_intermediary_contact_id_idx
  ON public.deals (dd_intermediary_contact_id) WHERE dd_intermediary_contact_id IS NOT NULL;

-- 2. Sale Type becomes a list: copy existing single values into one-item lists
UPDATE public.deals SET dd_sale_types = ARRAY[dd_sale_type]
 WHERE dd_sale_type IS NOT NULL AND btrim(dd_sale_type) <> '' AND dd_sale_types IS NULL;

COMMENT ON COLUMN public.deals.dd_sale_type IS 'DEPRECATED: replaced by dd_sale_types (text[]). Kept in step with the first list entry by trg_deals_sync_dd_sale_types.';

-- Keep the retired single value and the list in step whichever one a client writes
CREATE OR REPLACE FUNCTION public.deals_sync_dd_sale_types()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.dd_sale_types IS NOT NULL AND cardinality(NEW.dd_sale_types) = 0 THEN
    NEW.dd_sale_types := NULL;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.dd_sale_types IS NULL AND NEW.dd_sale_type IS NOT NULL AND btrim(NEW.dd_sale_type) <> '' THEN
      NEW.dd_sale_types := ARRAY[NEW.dd_sale_type];
    ELSE
      NEW.dd_sale_type := NEW.dd_sale_types[1];
    END IF;
  ELSIF NEW.dd_sale_types IS DISTINCT FROM OLD.dd_sale_types THEN
    NEW.dd_sale_type := NEW.dd_sale_types[1];
  ELSIF NEW.dd_sale_type IS DISTINCT FROM OLD.dd_sale_type THEN
    NEW.dd_sale_types := CASE WHEN NEW.dd_sale_type IS NULL OR btrim(NEW.dd_sale_type) = '' THEN NULL ELSE ARRAY[NEW.dd_sale_type] END;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER trg_deals_sync_dd_sale_types
  BEFORE INSERT OR UPDATE OF dd_sale_type, dd_sale_types ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.deals_sync_dd_sale_types();

-- 3. Audit every Distressed Debt field change (old and new values)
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
  FOREACH col IN ARRAY ARRAY['dd_sale_types','dd_total_debt','dd_default_status','dd_asking_price','dd_arr','dd_net_retention','dd_ebitda','dd_months_of_cash',
                             'dd_principal','dd_expected_price','dd_credit_bid','dd_bid_deadline','dd_auction_date','dd_close_deadline','dd_intermediary_name','dd_intermediary_contact_id'] LOOP
    IF (o -> col) IS DISTINCT FROM (n -> col) THEN
      INSERT INTO public.deal_audit_log (deal_id, user_id, action_type, entity_type, entity_name, metadata)
      VALUES (NEW.id, actor, 'field_change', 'deal', col,
              jsonb_build_object('field', col, 'old', o -> col, 'new', n -> col));
    END IF;
  END LOOP;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_deals_audit_distressed_fields ON public.deals;
CREATE TRIGGER trg_deals_audit_distressed_fields
  AFTER UPDATE OF dd_sale_type, dd_sale_types, dd_total_debt, dd_default_status, dd_asking_price, dd_arr, dd_net_retention, dd_ebitda, dd_months_of_cash,
                  dd_principal, dd_expected_price, dd_credit_bid, dd_bid_deadline, dd_auction_date, dd_close_deadline, dd_intermediary_name, dd_intermediary_contact_id
  ON public.deals FOR EACH ROW EXECUTE FUNCTION public.deals_audit_distressed_fields();

-- 4. Sale Agent Contact must belong to the deal's workspace
CREATE OR REPLACE FUNCTION public.deals_validate_dd_intermediary_contact()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.dd_intermediary_contact_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.dd_intermediary_contact_id IS DISTINCT FROM OLD.dd_intermediary_contact_id) THEN
    IF NOT EXISTS (SELECT 1 FROM public.contacts c WHERE c.id = NEW.dd_intermediary_contact_id AND c.org_company_id = NEW.company_id) THEN
      RAISE EXCEPTION 'Sale Agent Contact not found in this deal''s workspace' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER trg_deals_validate_dd_intermediary_contact
  BEFORE INSERT OR UPDATE OF dd_intermediary_contact_id ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.deals_validate_dd_intermediary_contact();

-- 5. Total fee: Distressed Debt deals use Our Fee x expected price (never the deal size); all other deals keep the same formula
ALTER TABLE public.deals
  ALTER COLUMN total_fee SET EXPRESSION AS (
    CASE WHEN deal_class = 'distressed'
      THEN (COALESCE(dd_expected_price, dd_credit_bid) * success_fee_percent) / 100::numeric
      ELSE GREATEST((COALESCE(value, 0::numeric) * COALESCE(success_fee_percent, 0::numeric)) / 100::numeric, COALESCE(success_fee_minimum, 0::numeric))
    END
  );

-- 6. Connector create routine accepts the new fields
DO $mig$
DECLARE d text;
  a text := $a$'dd_months_of_cash','channel_partner_id'];$a$;
  b text := $b$'dd_months_of_cash','channel_partner_id',
    'dd_sale_types','dd_principal','dd_expected_price','dd_credit_bid','dd_bid_deadline','dd_auction_date','dd_close_deadline','dd_intermediary_name','dd_intermediary_contact_id'];$b$;
BEGIN
  SELECT pg_get_functiondef('public.mcp_create_deal(jsonb,jsonb,jsonb,jsonb,uuid,text,boolean,boolean,jsonb)'::regprocedure) INTO d;
  IF position(a IN d) = 0 THEN RAISE EXCEPTION 'mcp_create_deal allowed-field list not found'; END IF;
  EXECUTE replace(d, a, b);
END
$mig$;