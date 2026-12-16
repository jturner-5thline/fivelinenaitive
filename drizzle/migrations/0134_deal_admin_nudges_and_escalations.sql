CREATE TABLE public.deal_admin_nudges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  item_type text NOT NULL CHECK (item_type IN ('task','approval')),
  item_id uuid NOT NULL,
  deal_id uuid,
  manager_user_id uuid NOT NULL,
  nudge_date date NOT NULL,
  notification_id uuid,
  item_state text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (item_type, item_id, nudge_date)
);
CREATE INDEX deal_admin_nudges_company_idx ON public.deal_admin_nudges (company_id, nudge_date);
CREATE INDEX deal_admin_nudges_manager_idx ON public.deal_admin_nudges (manager_user_id, nudge_date);
CREATE INDEX deal_admin_nudges_item_idx ON public.deal_admin_nudges (item_id);
GRANT SELECT ON public.deal_admin_nudges TO authenticated;
GRANT ALL ON public.deal_admin_nudges TO service_role;
ALTER TABLE public.deal_admin_nudges ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Workspace members can view nudges" ON public.deal_admin_nudges
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.company_members cm WHERE cm.company_id = deal_admin_nudges.company_id AND cm.user_id = auth.uid()));

CREATE TABLE public.deal_admin_escalations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  item_type text NOT NULL CHECK (item_type IN ('task','approval')),
  item_id uuid NOT NULL,
  deal_id uuid,
  manager_user_id uuid NOT NULL,
  reason text NOT NULL CHECK (reason IN ('three_nudges','high_risk','urgent')),
  admin_user_ids uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (item_type, item_id)
);
CREATE INDEX deal_admin_escalations_company_idx ON public.deal_admin_escalations (company_id);
CREATE INDEX deal_admin_escalations_item_idx ON public.deal_admin_escalations (item_id);
GRANT SELECT ON public.deal_admin_escalations TO authenticated;
GRANT ALL ON public.deal_admin_escalations TO service_role;
ALTER TABLE public.deal_admin_escalations ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Workspace members can view escalations" ON public.deal_admin_escalations
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.company_members cm WHERE cm.company_id = deal_admin_escalations.company_id AND cm.user_id = auth.uid()));

ALTER TABLE public.admin_agent_settings ADD COLUMN nudges_enabled boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.admin_agent_user_overrides_require_member()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.company_members cm
    WHERE cm.company_id = NEW.company_id AND cm.user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'Deal Admin activation must use the sign-in ID of a workspace member'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_agent_user_overrides_require_member() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER admin_agent_user_overrides_require_member
  BEFORE INSERT OR UPDATE OF user_id, company_id ON public.admin_agent_user_overrides
  FOR EACH ROW EXECUTE FUNCTION public.admin_agent_user_overrides_require_member();