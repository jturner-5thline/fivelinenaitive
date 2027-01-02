-- QuickBooks records deleted in QuickBooks: an archive for each live table,
-- a log of every check, and a removal switch that starts off.

CREATE TABLE public.quickbooks_expenses_archive (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  realm_id text NOT NULL,
  qb_id text NOT NULL,
  user_id uuid NOT NULL,
  removed_at timestamptz NOT NULL DEFAULT now(),
  reason text NOT NULL,
  row_data jsonb NOT NULL
);
CREATE INDEX quickbooks_expenses_archive_realm_idx ON public.quickbooks_expenses_archive (realm_id, qb_id);
CREATE INDEX quickbooks_expenses_archive_user_idx ON public.quickbooks_expenses_archive (user_id);
REVOKE ALL ON public.quickbooks_expenses_archive FROM anon, authenticated;
GRANT SELECT ON public.quickbooks_expenses_archive TO authenticated;
GRANT ALL ON public.quickbooks_expenses_archive TO service_role;
ALTER TABLE public.quickbooks_expenses_archive ENABLE ROW LEVEL SECURITY;
-- Same people as public.quickbooks_expenses.
CREATE POLICY "Company members can view QB expenses archive" ON public.quickbooks_expenses_archive
  FOR SELECT TO authenticated
  USING (user_id IN (
    SELECT cm2.user_id FROM public.company_members cm1
    JOIN public.company_members cm2 ON cm1.company_id = cm2.company_id
    WHERE cm1.user_id = (SELECT auth.uid())));

CREATE TABLE public.quickbooks_bills_archive (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  realm_id text NOT NULL,
  qb_id text NOT NULL,
  user_id uuid NOT NULL,
  removed_at timestamptz NOT NULL DEFAULT now(),
  reason text NOT NULL,
  row_data jsonb NOT NULL
);
CREATE INDEX quickbooks_bills_archive_realm_idx ON public.quickbooks_bills_archive (realm_id, qb_id);
CREATE INDEX quickbooks_bills_archive_user_idx ON public.quickbooks_bills_archive (user_id);
REVOKE ALL ON public.quickbooks_bills_archive FROM anon, authenticated;
GRANT SELECT ON public.quickbooks_bills_archive TO authenticated;
GRANT ALL ON public.quickbooks_bills_archive TO service_role;
ALTER TABLE public.quickbooks_bills_archive ENABLE ROW LEVEL SECURITY;
-- Same people as public.quickbooks_bills: teammates, and the row's own user.
CREATE POLICY "Company members can view QB bills archive" ON public.quickbooks_bills_archive
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR user_id IN (
    SELECT cm2.user_id FROM public.company_members cm1
    JOIN public.company_members cm2 ON cm1.company_id = cm2.company_id
    WHERE cm1.user_id = (SELECT auth.uid())));

CREATE TABLE public.quickbooks_deletion_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  removal_enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON public.quickbooks_deletion_settings FROM anon, authenticated;
GRANT ALL ON public.quickbooks_deletion_settings TO service_role;
ALTER TABLE public.quickbooks_deletion_settings ENABLE ROW LEVEL SECURITY;
INSERT INTO public.quickbooks_deletion_settings (id, removal_enabled) VALUES (true, false);

CREATE TABLE public.quickbooks_deletion_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  user_id uuid NOT NULL,
  realm_id text NOT NULL,
  entity text NOT NULL CHECK (entity IN ('expense', 'bill')),
  method text NOT NULL CHECK (method IN ('change_data_capture', 'full_comparison')),
  status text NOT NULL,
  dry_run boolean NOT NULL,
  live_count integer,
  candidate_count integer NOT NULL DEFAULT 0,
  removed_count integer NOT NULL DEFAULT 0,
  candidates jsonb NOT NULL DEFAULT '[]'::jsonb,
  message text
);
CREATE INDEX quickbooks_deletion_runs_realm_idx ON public.quickbooks_deletion_runs (realm_id, entity, created_at DESC);
CREATE INDEX quickbooks_deletion_runs_user_idx ON public.quickbooks_deletion_runs (user_id);
REVOKE ALL ON public.quickbooks_deletion_runs FROM anon, authenticated;
GRANT SELECT ON public.quickbooks_deletion_runs TO authenticated;
GRANT ALL ON public.quickbooks_deletion_runs TO service_role;
ALTER TABLE public.quickbooks_deletion_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Company members can view QB deletion checks" ON public.quickbooks_deletion_runs
  FOR SELECT TO authenticated
  USING (user_id IN (
    SELECT cm2.user_id FROM public.company_members cm1
    JOIN public.company_members cm2 ON cm1.company_id = cm2.company_id
    WHERE cm1.user_id = (SELECT auth.uid())));

-- The only way rows leave the live tables for this reason: copied to the
-- archive and removed in one transaction, refused while the switch is off or
-- when one call would remove more than 20 rows and more than 2% of a realm.
CREATE FUNCTION public.archive_deleted_quickbooks_rows(
  p_entity text, p_realm_id text, p_qb_ids text[], p_reason text
) RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_live bigint;
  v_found bigint;
  v_moved integer;
BEGIN
  IF NOT coalesce((SELECT removal_enabled FROM public.quickbooks_deletion_settings WHERE id), false) THEN
    RAISE EXCEPTION 'QuickBooks removal is switched off';
  END IF;

  IF p_entity = 'expense' THEN
    LOCK TABLE public.quickbooks_expenses IN SHARE ROW EXCLUSIVE MODE;
    SELECT count(*), count(*) FILTER (WHERE qb_id = ANY (p_qb_ids)) INTO v_live, v_found
      FROM public.quickbooks_expenses WHERE realm_id = p_realm_id;
  ELSIF p_entity = 'bill' THEN
    LOCK TABLE public.quickbooks_bills IN SHARE ROW EXCLUSIVE MODE;
    SELECT count(*), count(*) FILTER (WHERE qb_id = ANY (p_qb_ids)) INTO v_live, v_found
      FROM public.quickbooks_bills WHERE realm_id = p_realm_id;
  ELSE
    RAISE EXCEPTION 'Unknown QuickBooks entity %', p_entity;
  END IF;

  IF v_found > greatest(20, v_live * 0.02) THEN
    RAISE EXCEPTION 'QuickBooks removal safety stop: % of % rows', v_found, v_live;
  END IF;

  IF p_entity = 'expense' THEN
    WITH gone AS (
      DELETE FROM public.quickbooks_expenses WHERE realm_id = p_realm_id AND qb_id = ANY (p_qb_ids) RETURNING *
    )
    INSERT INTO public.quickbooks_expenses_archive (realm_id, qb_id, user_id, reason, row_data)
    SELECT realm_id, qb_id, user_id, p_reason, to_jsonb(gone) FROM gone;
  ELSE
    WITH gone AS (
      DELETE FROM public.quickbooks_bills WHERE realm_id = p_realm_id AND qb_id = ANY (p_qb_ids) RETURNING *
    )
    INSERT INTO public.quickbooks_bills_archive (realm_id, qb_id, user_id, reason, row_data)
    SELECT realm_id, qb_id, user_id, p_reason, to_jsonb(gone) FROM gone;
  END IF;

  GET DIAGNOSTICS v_moved = ROW_COUNT;
  RETURN v_moved;
END;
$$;
REVOKE ALL ON FUNCTION public.archive_deleted_quickbooks_rows(text, text, text[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.archive_deleted_quickbooks_rows(text, text, text[], text) TO service_role;
