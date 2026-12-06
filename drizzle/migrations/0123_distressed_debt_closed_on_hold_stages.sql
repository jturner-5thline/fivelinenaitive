CREATE OR REPLACE FUNCTION public.is_deal_notification_suppressed(_deal_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.deals d
    LEFT JOIN public.companies c ON c.id = d.company_id
    WHERE d.id = _deal_id
      AND (
        COALESCE(c.is_seeding, false)
        OR d.status IN ('archived', 'on-hold', 'on_hold', 'closed-won', 'closed_won', 'closed-lost', 'closed_lost')
        OR d.stage  IN ('on-hold', 'on_hold', 'closed-won', 'closed_won', 'closed-lost', 'closed_lost',
                        'dd-on-hold', 'dd-closed-won', 'dd-closed-lost')
        OR d.pipeline_id IN (
          SELECT dp.id FROM public.deal_pipelines dp
          WHERE lower(dp.name) LIKE '%in development%'
        )
      )
  )
$function$;

CREATE OR REPLACE FUNCTION public.suppress_deal_notifications_on_state_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF public.is_deal_notification_suppressed(NEW.id) THEN
    IF NOT (
      OLD.status IN ('archived', 'on-hold', 'on_hold', 'closed-won', 'closed_won', 'closed-lost', 'closed_lost')
      OR OLD.stage IN ('on-hold', 'on_hold', 'closed-won', 'closed_won', 'closed-lost', 'closed_lost',
                       'dd-on-hold', 'dd-closed-won', 'dd-closed-lost')
      OR OLD.pipeline_id IN (
        SELECT dp.id FROM public.deal_pipelines dp
        WHERE lower(dp.name) LIKE '%in development%'
      )
    ) THEN
      -- Clear flex_info_notifications
      UPDATE public.flex_info_notifications
      SET status = 'dismissed'
      WHERE deal_id = NEW.id
        AND status IN ('pending', 'read');

      -- Clear in-app engagement alerts
      UPDATE public.flex_notifications
      SET read_at = now()
      WHERE deal_id = NEW.id
        AND read_at IS NULL;

      -- Remove pending deal notification queue entries
      DELETE FROM public.pending_deal_notifications
      WHERE deal_id = NEW.id;

      -- Cancel pending scheduled follow-up reminder actions
      UPDATE public.scheduled_followup_actions
      SET status = 'cancelled',
          error_message = 'Deal moved to suppressed status: ' || COALESCE(NEW.status, NEW.stage, 'unknown')
      WHERE deal_id = NEW.id
        AND status = 'pending';

      RAISE LOG 'Suppressed all notifications for deal % (status=%, stage=%, pipeline=%)',
        NEW.id, NEW.status, NEW.stage, NEW.pipeline_id;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.deals_stamp_stage_anchors()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.stage IS DISTINCT FROM OLD.stage THEN
    IF NEW.stage = 'proposal-issued' AND NEW.proposal_issued_at IS NULL THEN
      NEW.proposal_issued_at := now();
    END IF;
    IF NEW.stage = 'terms-issued' AND NEW.terms_issued_at IS NULL THEN
      NEW.terms_issued_at := now();
    END IF;
    IF NEW.stage IN ('funded-invoiced','closed-won','dd-closed-won') AND NEW.closed_at IS NULL THEN
      NEW.closed_at := now();
    END IF;
    IF NEW.stage IN ('closed-lost','dd-closed-lost') AND NEW.lost_at IS NULL THEN
      NEW.lost_at := now();
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;