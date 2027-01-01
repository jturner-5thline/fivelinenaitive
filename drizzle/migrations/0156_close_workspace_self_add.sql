CREATE FUNCTION public.can_claim_company_as_owner(_company_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.companies c
                 WHERE c.id = _company_id AND c.created_by = auth.uid())
     AND NOT EXISTS (SELECT 1 FROM public.company_members m
                     WHERE m.company_id = _company_id)
$$;
REVOKE ALL ON FUNCTION public.can_claim_company_as_owner(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_claim_company_as_owner(uuid) TO authenticated;

ALTER POLICY "Members can be added by admins or company creator" ON public.company_members
WITH CHECK (
  public.is_company_admin(auth.uid(), company_id)
  OR (user_id = auth.uid() AND role = 'owner'
      AND public.can_claim_company_as_owner(company_id))
);
