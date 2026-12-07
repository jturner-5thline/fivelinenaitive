ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS channel_partner_id uuid REFERENCES public.channel_partners(id) ON DELETE SET NULL;
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS channel_partner_id uuid REFERENCES public.channel_partners(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS tasks_channel_partner_id_idx ON public.tasks (channel_partner_id) WHERE channel_partner_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS deals_channel_partner_id_idx ON public.deals (channel_partner_id) WHERE channel_partner_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.validate_channel_partner_link()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_partner_company uuid;
  v_partner_crm uuid;
  v_row_company uuid;
BEGIN
  IF NEW.channel_partner_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.channel_partner_id IS NOT DISTINCT FROM OLD.channel_partner_id THEN RETURN NEW; END IF;
  SELECT company_id, crm_company_id INTO v_partner_company, v_partner_crm
  FROM public.channel_partners WHERE id = NEW.channel_partner_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Channel partner not found' USING ERRCODE = '23503';
  END IF;
  v_row_company := NEW.company_id;
  IF v_row_company IS NULL AND TG_TABLE_NAME = 'deals' THEN
    SELECT cm.company_id INTO v_row_company FROM public.company_members cm WHERE cm.user_id = NEW.user_id LIMIT 1;
  END IF;
  IF v_row_company IS DISTINCT FROM v_partner_company THEN
    RAISE EXCEPTION 'Channel partner belongs to a different workspace' USING ERRCODE = '42501';
  END IF;
  IF TG_TABLE_NAME = 'tasks' AND NEW.crm_company_id IS NULL THEN
    NEW.crm_company_id := v_partner_crm;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.validate_channel_partner_link() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_validate_channel_partner ON public.tasks;
CREATE TRIGGER trg_validate_channel_partner BEFORE INSERT OR UPDATE OF channel_partner_id ON public.tasks
FOR EACH ROW EXECUTE FUNCTION public.validate_channel_partner_link();
DROP TRIGGER IF EXISTS trg_validate_channel_partner ON public.deals;
CREATE TRIGGER trg_validate_channel_partner BEFORE INSERT OR UPDATE OF channel_partner_id ON public.deals
FOR EACH ROW EXECUTE FUNCTION public.validate_channel_partner_link();

CREATE TABLE public.channel_partner_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_partner_id uuid NOT NULL REFERENCES public.channel_partners(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  is_primary boolean NOT NULL DEFAULT false,
  receives_partner_newsletter boolean NOT NULL DEFAULT true,
  created_by uuid DEFAULT auth.uid(),
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (channel_partner_id, contact_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.channel_partner_contacts TO authenticated;
GRANT ALL ON public.channel_partner_contacts TO service_role;
ALTER TABLE public.channel_partner_contacts ENABLE ROW LEVEL SECURITY;

CREATE UNIQUE INDEX channel_partner_contacts_one_primary ON public.channel_partner_contacts (channel_partner_id) WHERE is_primary;
CREATE INDEX channel_partner_contacts_contact_idx ON public.channel_partner_contacts (contact_id);
CREATE INDEX channel_partner_contacts_company_idx ON public.channel_partner_contacts (company_id);

CREATE POLICY "Members read partner contacts" ON public.channel_partner_contacts FOR SELECT TO authenticated
USING (company_id = ANY ((SELECT public.get_user_company_ids((SELECT auth.uid())))::uuid[]));
CREATE POLICY "Members add partner contacts" ON public.channel_partner_contacts FOR INSERT TO authenticated
WITH CHECK (
  company_id = ANY ((SELECT public.get_user_company_ids((SELECT auth.uid())))::uuid[])
  AND EXISTS (
    SELECT 1 FROM public.channel_partners p JOIN public.contacts c ON c.crm_company_id = p.crm_company_id
    WHERE p.id = channel_partner_contacts.channel_partner_id AND p.company_id = channel_partner_contacts.company_id
      AND c.id = channel_partner_contacts.contact_id AND c.org_company_id = channel_partner_contacts.company_id)
);
CREATE POLICY "Members update partner contacts" ON public.channel_partner_contacts FOR UPDATE TO authenticated
USING (company_id = ANY ((SELECT public.get_user_company_ids((SELECT auth.uid())))::uuid[]))
WITH CHECK (
  company_id = ANY ((SELECT public.get_user_company_ids((SELECT auth.uid())))::uuid[])
  AND EXISTS (
    SELECT 1 FROM public.channel_partners p JOIN public.contacts c ON c.crm_company_id = p.crm_company_id
    WHERE p.id = channel_partner_contacts.channel_partner_id AND p.company_id = channel_partner_contacts.company_id
      AND c.id = channel_partner_contacts.contact_id AND c.org_company_id = channel_partner_contacts.company_id)
);
CREATE POLICY "Members delete partner contacts" ON public.channel_partner_contacts FOR DELETE TO authenticated
USING (company_id = ANY ((SELECT public.get_user_company_ids((SELECT auth.uid())))::uuid[]));

CREATE TRIGGER update_channel_partner_contacts_updated_at BEFORE UPDATE ON public.channel_partner_contacts
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE OR REPLACE FUNCTION public.set_channel_partner_contact(
  p_partner_id uuid, p_contact_id uuid, p_is_primary boolean DEFAULT NULL, p_receives_newsletter boolean DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_company uuid;
  v_row public.channel_partner_contacts;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501'; END IF;
  SELECT company_id INTO v_company FROM public.channel_partners WHERE id = p_partner_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Channel partner not found or access denied' USING ERRCODE = 'P0002'; END IF;
  IF p_is_primary IS TRUE THEN
    UPDATE public.channel_partner_contacts SET is_primary = false, updated_by = auth.uid()
    WHERE channel_partner_id = p_partner_id AND is_primary AND contact_id <> p_contact_id;
  END IF;
  INSERT INTO public.channel_partner_contacts AS t (channel_partner_id, company_id, contact_id, is_primary, receives_partner_newsletter, created_by, updated_by)
  VALUES (p_partner_id, v_company, p_contact_id, COALESCE(p_is_primary, false), COALESCE(p_receives_newsletter, true), auth.uid(), auth.uid())
  ON CONFLICT (channel_partner_id, contact_id) DO UPDATE
    SET is_primary = COALESCE(p_is_primary, t.is_primary),
        receives_partner_newsletter = COALESCE(p_receives_newsletter, t.receives_partner_newsletter),
        updated_by = auth.uid()
  RETURNING t.* INTO v_row;
  RETURN to_jsonb(v_row);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.set_channel_partner_contact(uuid, uuid, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_channel_partner_contact(uuid, uuid, boolean, boolean) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.channel_partner_signals(p_partner_ids uuid[] DEFAULT NULL)
RETURNS TABLE (partner_id uuid, next_check_in date, open_task_count integer, last_contact_at timestamptz, last_contact_source text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH p AS (
    SELECT cp.id, cp.company_id, cp.crm_company_id,
      (SELECT array_agg(DISTINCT d) FROM (
         SELECT regexp_replace(lower(trim(x)), '^(https?://)?(www\.)?([^/]+).*$', '\3') AS d
         FROM unnest(ARRAY[cc.domain] || COALESCE(cc.additional_domains, ARRAY[]::text[])) x
       ) s WHERE d IS NOT NULL AND d <> '' AND d NOT IN ('gmail.com','googlemail.com','yahoo.com','outlook.com','hotmail.com','live.com','msn.com','icloud.com','me.com','aol.com','proton.me','protonmail.com')) AS domains
    FROM public.channel_partners cp
    JOIN public.crm_companies cc ON cc.id = cp.crm_company_id
    WHERE cp.company_id = ANY (public.get_user_company_ids(auth.uid()))
      AND (p_partner_ids IS NULL OR cp.id = ANY (p_partner_ids))
  ),
  ct AS (
    SELECT p.id AS pid, c.id AS cid, c.last_contact_at,
      (SELECT array_agg(DISTINCT lower(trim(e))) FROM unnest(ARRAY[c.email] || COALESCE(c.additional_emails, ARRAY[]::text[])) e WHERE e IS NOT NULL AND trim(e) <> '') AS emails
    FROM p JOIN public.contacts c ON c.crm_company_id = p.crm_company_id AND c.org_company_id = p.company_id
  ),
  pat AS (
    SELECT p.id AS pid, p.company_id,
      NULLIF(concat_ws('|',
        (SELECT '(^|[<\s,;])(' || string_agg(DISTINCT regexp_replace(e, '([^a-z0-9@_])', '\\\1', 'g'), '|') || ')>?\s*$'
           FROM ct, unnest(ct.emails) e WHERE ct.pid = p.id),
        (SELECT '@(' || string_agg(regexp_replace(d, '([^a-z0-9_])', '\\\1', 'g'), '|') || ')>?\s*$' FROM unnest(p.domains) d)
      ), '') AS rx
    FROM p
  ),
  m AS (
    SELECT DISTINCT cm.company_id, cm.user_id FROM public.company_members cm WHERE cm.company_id IN (SELECT company_id FROM p)
  ),
  ev AS (
    SELECT p.id AS pid, a.occurred_at AS at, 'company activity'::text AS src
      FROM p JOIN public.crm_company_activities a ON a.crm_company_id = p.crm_company_id
    UNION ALL
    SELECT ct.pid, a.occurred_at, 'contact activity' FROM ct JOIN public.contact_activities a ON a.contact_id = ct.cid
    UNION ALL
    SELECT ct.pid, ct.last_contact_at, 'email or meeting' FROM ct WHERE ct.last_contact_at IS NOT NULL
    UNION ALL
    SELECT pat.pid, e.received_at, 'email' FROM pat JOIN m ON m.company_id = pat.company_id JOIN public.emails e ON e.user_id = m.user_id
      WHERE pat.rx IS NOT NULL AND (lower(e.from_email) ~ pat.rx OR EXISTS (SELECT 1 FROM unnest(e.to_emails) t WHERE lower(t) ~ pat.rx))
    UNION ALL
    SELECT pat.pid, e.received_at, 'email' FROM pat JOIN m ON m.company_id = pat.company_id JOIN public.gmail_messages e ON e.user_id = m.user_id
      WHERE pat.rx IS NOT NULL AND (lower(e.from_email) ~ pat.rx OR EXISTS (SELECT 1 FROM unnest(COALESCE(e.to_emails, '{}') || COALESCE(e.cc_emails, '{}')) t WHERE lower(t) ~ pat.rx))
    UNION ALL
    SELECT pat.pid, e.sent_at, 'email' FROM pat JOIN m ON m.company_id = pat.company_id JOIN public.gmail_sent_messages e ON e.user_id = m.user_id
      WHERE pat.rx IS NOT NULL AND e.sent_at IS NOT NULL AND EXISTS (SELECT 1 FROM unnest(COALESCE(e.to_emails, '{}') || COALESCE(e.cc_emails, '{}')) t WHERE lower(t) ~ pat.rx)
    UNION ALL
    SELECT pat.pid, c.start_time, 'meeting' FROM pat JOIN m ON m.company_id = pat.company_id JOIN public.calendar_events c ON c.user_id = m.user_id
      WHERE pat.rx IS NOT NULL AND COALESCE(c.is_cancelled, false) = false
        AND (lower(COALESCE(c.organizer_email, '')) ~ pat.rx OR EXISTS (SELECT 1 FROM unnest(c.attendees) t WHERE lower(t) ~ pat.rx))
    UNION ALL
    SELECT p.id, cmg.started_at, 'recording' FROM p JOIN public.claap_meetings cmg ON cmg.company_id = p.company_id
      WHERE cmg.matched_crm_company_id = p.crm_company_id OR cmg.matched_contact_id IN (SELECT cid FROM ct WHERE ct.pid = p.id)
    UNION ALL
    SELECT ct.pid, r.started_at, 'recording' FROM ct
      JOIN public.claap_recording_links l ON l.entity_type = 'contact' AND l.entity_id = ct.cid AND l.review_status = 'confirmed'
      JOIN public.claap_recordings r ON r.id = l.recording_id
      JOIN p ON p.id = ct.pid AND r.org_company_id = p.company_id
    UNION ALL
    SELECT p.id, le.occurred_at, 'engagement' FROM p JOIN public.lender_engagements le ON le.company_id = p.company_id AND le.crm_company_id = p.crm_company_id
  )
  SELECT p.id, tk.d, COALESCE(tk.n, 0), best.at, best.src
  FROM p
  LEFT JOIN LATERAL (
    SELECT min(t.due_date) AS d, count(*)::int AS n FROM public.tasks t
    WHERE (t.channel_partner_id = p.id OR t.crm_company_id = p.crm_company_id)
      AND t.status NOT IN ('complete','completed','done','cancelled','canceled')
      AND t.completed_at IS NULL AND t.archived_at IS NULL
  ) tk ON true
  LEFT JOIN LATERAL (
    SELECT ev.at, ev.src FROM ev WHERE ev.pid = p.id AND ev.at IS NOT NULL AND ev.at <= now() ORDER BY ev.at DESC LIMIT 1
  ) best ON true;
$$;
REVOKE EXECUTE ON FUNCTION public.channel_partner_signals(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.channel_partner_signals(uuid[]) TO authenticated, service_role;