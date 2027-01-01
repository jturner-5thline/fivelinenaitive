-- Plan targets: saving, changing or removing a row now needs membership of that row's workspace,
-- not only being the person who saved it, and a signed-in user cannot move a row to another workspace.
-- Changes no rows. The "Org members ..." policies and the Master Plan editor rules are unchanged.
ALTER POLICY "Owners manage metric targets" ON public.insights_metric_targets
 USING (owner_user_id = (SELECT auth.uid()) AND company_id = ANY ((SELECT public.get_user_company_ids((SELECT auth.uid())))::uuid[]))
 WITH CHECK (owner_user_id = (SELECT auth.uid()) AND company_id = ANY ((SELECT public.get_user_company_ids((SELECT auth.uid())))::uuid[]));

-- A policy cannot compare old and new values, so a trigger keeps the workspace fixed for signed-in users.
CREATE FUNCTION public.insights_metric_targets_keep_workspace() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $fn$
BEGIN
 RAISE EXCEPTION 'A saved target cannot be moved to another workspace' USING ERRCODE = '42501';
END $fn$;
CREATE TRIGGER trg_insights_metric_targets_keep_workspace BEFORE UPDATE ON public.insights_metric_targets
 FOR EACH ROW WHEN (OLD.company_id IS DISTINCT FROM NEW.company_id AND auth.uid() IS NOT NULL)
 EXECUTE FUNCTION public.insights_metric_targets_keep_workspace();
