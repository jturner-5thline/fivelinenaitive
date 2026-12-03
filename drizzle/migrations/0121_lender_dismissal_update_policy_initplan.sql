ALTER POLICY "Users can update own company lender dismissals" ON public.lender_duplicate_dismissals
  USING (public.is_company_member((select auth.uid()), company_id))
  WITH CHECK (public.is_company_member((select auth.uid()), company_id));