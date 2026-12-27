CREATE TABLE public.scheduled_account_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  created_by uuid,
  from_account text NOT NULL,
  to_account text NOT NULL,
  amount numeric NOT NULL,
  frequency_type text NOT NULL,
  frequency_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  start_date date,
  end_date date,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT scheduled_account_transfers_amount_check CHECK (amount > 0),
  CONSTRAINT scheduled_account_transfers_accounts_differ CHECK (from_account <> to_account),
  CONSTRAINT scheduled_account_transfers_frequency_type_check
    CHECK (frequency_type = ANY (ARRAY['one_time'::text, 'weekly'::text, 'monthly_first'::text, 'monthly_last'::text, 'monthly_day'::text]))
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.scheduled_account_transfers TO anon, authenticated;
GRANT ALL ON public.scheduled_account_transfers TO service_role;

ALTER TABLE public.scheduled_account_transfers ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Company members can view account transfers"
  ON public.scheduled_account_transfers FOR SELECT
  USING (public.is_company_member((select auth.uid()), company_id));
CREATE POLICY "Company members can insert account transfers"
  ON public.scheduled_account_transfers FOR INSERT
  WITH CHECK (public.is_company_member((select auth.uid()), company_id));
CREATE POLICY "Company members can update account transfers"
  ON public.scheduled_account_transfers FOR UPDATE
  USING (public.is_company_member((select auth.uid()), company_id));
CREATE POLICY "Company members can delete account transfers"
  ON public.scheduled_account_transfers FOR DELETE
  USING (public.is_company_member((select auth.uid()), company_id));

CREATE INDEX idx_scheduled_account_transfers_company ON public.scheduled_account_transfers (company_id);

CREATE TRIGGER trg_scheduled_account_transfers_updated_at
  BEFORE UPDATE ON public.scheduled_account_transfers
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();