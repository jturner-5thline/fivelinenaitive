CREATE OR REPLACE FUNCTION public.deals_audit_distressed_fee()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  actor uuid := COALESCE(auth.uid(), OLD.user_id);
BEGIN
  IF NEW.deal_class = 'distressed' AND OLD.success_fee_percent IS DISTINCT FROM NEW.success_fee_percent THEN
    INSERT INTO public.deal_audit_log (deal_id, user_id, action_type, entity_type, entity_name, metadata)
    VALUES (NEW.id, actor, 'field_change', 'deal', 'success_fee_percent',
            jsonb_build_object('field', 'success_fee_percent', 'old', to_jsonb(OLD.success_fee_percent), 'new', to_jsonb(NEW.success_fee_percent)));
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.deals_audit_distressed_fee() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_deals_audit_distressed_fee ON public.deals;
CREATE TRIGGER trg_deals_audit_distressed_fee
AFTER UPDATE OF success_fee_percent ON public.deals
FOR EACH ROW EXECUTE FUNCTION public.deals_audit_distressed_fee();