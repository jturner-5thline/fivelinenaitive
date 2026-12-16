ALTER POLICY "Workspace members can view nudges" ON public.deal_admin_nudges
  USING (company_id IN (SELECT cm.company_id FROM public.company_members cm WHERE cm.user_id = (SELECT auth.uid())));
ALTER POLICY "Workspace members can view escalations" ON public.deal_admin_escalations
  USING (company_id IN (SELECT cm.company_id FROM public.company_members cm WHERE cm.user_id = (SELECT auth.uid())));