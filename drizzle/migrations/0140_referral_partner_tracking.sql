-- ============ 1. Counted as referral ============
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS counted_as_referral boolean;
COMMENT ON COLUMN public.deals.counted_as_referral IS 'Tri-state override for referral/partner metrics: NULL = follow sourced_via, true/false = override. See public.deal_referral_credit.';

CREATE OR REPLACE FUNCTION public.deal_referral_credit(p_counted boolean, p_sourced_via text, p_channel_partner_id uuid)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE
    WHEN p_counted IS FALSE THEN NULL
    WHEN p_counted IS TRUE
      OR lower(btrim(coalesce(p_sourced_via, ''))) ~ '^referral'
      OR lower(btrim(coalesce(p_sourced_via, ''))) = 'channel partner'
    THEN CASE WHEN p_channel_partner_id IS NOT NULL OR lower(btrim(coalesce(p_sourced_via, ''))) = 'channel partner'
              THEN 'channel_partner' ELSE 'referral' END
  END
$$;
COMMENT ON FUNCTION public.deal_referral_credit(boolean, text, uuid) IS 'Shared definition of a referral-credited deal: counted_as_referral, falling back to sourced_via (Referral* or Channel Partner). Returns referral, channel_partner or NULL.';

CREATE OR REPLACE VIEW public.referral_credited_deals WITH (security_invoker = true) AS
SELECT d.id AS deal_id, d.company_id, d.company AS deal_name, d.sourced_via, d.counted_as_referral, d.channel_partner_id,
       public.deal_referral_credit(d.counted_as_referral, d.sourced_via, d.channel_partner_id) AS credit_type,
       CASE WHEN d.counted_as_referral IS NULL THEN 'sourced_via' ELSE 'override' END AS credit_basis
FROM public.deals d
WHERE public.deal_referral_credit(d.counted_as_referral, d.sourced_via, d.channel_partner_id) IS NOT NULL;
GRANT SELECT ON public.referral_credited_deals TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_partner_rules_editor()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid()
                 AND lower(u.email) = ANY (ARRAY['jturner@5thline.co', 'jmoffitt@5thline.co']))
$$;
REVOKE EXECUTE ON FUNCTION public.is_partner_rules_editor() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_partner_rules_editor() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.deals_guard_counted_as_referral()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF (TG_OP = 'INSERT' AND NEW.counted_as_referral IS NOT NULL)
     OR (TG_OP = 'UPDATE' AND NEW.counted_as_referral IS DISTINCT FROM OLD.counted_as_referral) THEN
    IF auth.uid() IS NOT NULL AND NOT public.is_partner_rules_editor() THEN
      RAISE EXCEPTION 'Only Partner Rules admins can change "Counted as referral".' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_deals_guard_counted_as_referral ON public.deals;
CREATE TRIGGER trg_deals_guard_counted_as_referral
  BEFORE INSERT OR UPDATE OF counted_as_referral ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.deals_guard_counted_as_referral();

-- Audit: same routine as the other source fields, with counted_as_referral added to the list.
CREATE OR REPLACE FUNCTION public.deals_audit_link_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_actor uuid := COALESCE(auth.uid(), NEW.user_id);
  v_all jsonb := COALESCE(nullif(current_setting('app.deal_auto_links', true), '')::jsonb, '{}'::jsonb);
  v_auto jsonb := COALESCE(v_all -> NEW.id::text, '{}'::jsonb);
  v_new jsonb := to_jsonb(NEW);
  v_old jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['sourced_via','channel_partner_id','referred_by_contact_id','referral_source_contact_id','referred_by_crm_company_id','crm_company_id','counted_as_referral'] LOOP
    IF (TG_OP = 'UPDATE' AND (v_old -> f) IS DISTINCT FROM (v_new -> f))
       OR (TG_OP = 'INSERT' AND (v_auto ? f OR (f = 'referred_by_crm_company_id' AND NEW.referred_by_crm_company_id IS NOT NULL)
                                 OR (f = 'counted_as_referral' AND NEW.counted_as_referral IS NOT NULL))) THEN
      INSERT INTO public.deal_audit_log (deal_id, user_id, action_type, entity_type, entity_id, entity_name, metadata, source)
      VALUES (NEW.id, v_actor, 'field_change', 'deal', NEW.id::text, f,
        jsonb_build_object('field', f, 'old', v_old -> f, 'new', v_new -> f, 'automated', v_auto ? f)
          || CASE WHEN v_auto ? f THEN jsonb_build_object('reason', v_auto ->> f) ELSE '{}'::jsonb END,
        CASE WHEN v_auto ? f THEN 'auto_link' ELSE NULL END);
    END IF;
  END LOOP;
  IF v_all ? NEW.id::text THEN
    PERFORM set_config('app.deal_auto_links', (v_all - NEW.id::text)::text, true);
  END IF;
  RETURN NEW;
END;
$function$;

-- ============ 2. Shared helpers ============
CREATE OR REPLACE FUNCTION public.is_excluded_deal_name(p text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT lower(btrim(coalesce(p, ''))) IN ('test - niki''s store', 'example deal', 'test')
      OR lower(btrim(coalesce(p, ''))) LIKE 'test %'
$$;

CREATE OR REPLACE FUNCTION public.invoice_link_norm_name(p text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT nullif(regexp_replace(
    regexp_replace(regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]+', ' ', 'g'),
                   '\y(inc|incorporated|llc|lp|llp|ltd|plc|corp|corporation|company|co|the|dba)\y', ' ', 'g'),
    '\s+', '', 'g'), '')
$$;

-- ============ 3. Invoice -> deal links ============
CREATE TABLE public.invoice_deal_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  realm_id text NOT NULL,
  qb_invoice_id text NOT NULL,
  deal_id uuid REFERENCES public.deals(id) ON DELETE CASCADE,
  suggested_deal_id uuid REFERENCES public.deals(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'suggested' CHECK (status IN ('suggested', 'confirmed', 'rejected')),
  match_reason text,
  match_score integer,
  confirmed_by uuid,
  confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invoice_deal_links_one_per_invoice UNIQUE (company_id, realm_id, qb_invoice_id),
  CONSTRAINT invoice_deal_links_confirmed_has_deal CHECK (status <> 'confirmed' OR deal_id IS NOT NULL),
  CONSTRAINT invoice_deal_links_rejected_no_deal CHECK (status <> 'rejected' OR deal_id IS NULL)
);
COMMENT ON TABLE public.invoice_deal_links IS 'Link from a QuickBooks invoice (realm_id + qb id, read-only source) to a deal. One row per invoice; only links are stored, QuickBooks rows are never changed.';
CREATE INDEX invoice_deal_links_deal_idx ON public.invoice_deal_links (deal_id);
CREATE INDEX invoice_deal_links_suggested_deal_idx ON public.invoice_deal_links (suggested_deal_id);
CREATE INDEX invoice_deal_links_company_status_idx ON public.invoice_deal_links (company_id, status);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.invoice_deal_links TO authenticated;
GRANT ALL ON public.invoice_deal_links TO service_role;
ALTER TABLE public.invoice_deal_links ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members read invoice deal links" ON public.invoice_deal_links FOR SELECT TO authenticated
  USING (company_id = ANY (public.get_user_company_ids((select auth.uid()))));
CREATE POLICY "Members add invoice deal links" ON public.invoice_deal_links FOR INSERT TO authenticated
  WITH CHECK (company_id = ANY (public.get_user_company_ids((select auth.uid()))));
CREATE POLICY "Members update invoice deal links" ON public.invoice_deal_links FOR UPDATE TO authenticated
  USING (company_id = ANY (public.get_user_company_ids((select auth.uid()))))
  WITH CHECK (company_id = ANY (public.get_user_company_ids((select auth.uid()))));
CREATE POLICY "Members remove invoice deal links" ON public.invoice_deal_links FOR DELETE TO authenticated
  USING (company_id = ANY (public.get_user_company_ids((select auth.uid()))));

-- Matcher: suggests, never confirms; confirmed and rejected rows are left alone.
CREATE OR REPLACE FUNCTION public.suggest_invoice_deal_links(p_company_id uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_written int := 0; v_total int := 0; v_reviewed int := 0; v_suggested int := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_company_member(auth.uid(), p_company_id) THEN
    RAISE EXCEPTION 'forbidden: not a member of this workspace' USING ERRCODE = '42501';
  END IF;

  WITH members AS (SELECT user_id FROM public.company_members WHERE company_id = p_company_id),
  inv AS (
    SELECT i.realm_id, i.qb_id, i.txn_date,
           public.invoice_link_norm_name(i.customer_name) AS n1,
           public.invoice_link_norm_name(c.company_name) AS n2,
           public.invoice_link_norm_name(c.display_name) AS n3,
           nullif(lower(btrim(c.email)), '') AS email,
           public.crm_norm_domain(c.email) AS dom
    FROM public.quickbooks_invoices i
    LEFT JOIN public.quickbooks_customers c ON c.realm_id = i.realm_id AND c.qb_id = i.customer_id
    WHERE i.user_id IN (SELECT user_id FROM members)
      AND NOT EXISTS (SELECT 1 FROM public.invoice_deal_links l
                      WHERE l.company_id = p_company_id AND l.realm_id = i.realm_id AND l.qb_invoice_id = i.qb_id AND l.status <> 'suggested')
  ),
  dl AS (
    SELECT d.id, d.company, d.crm_company_id, d.contact_email, d.company_url,
           least(d.created_at, (SELECT min(h.changed_at) FROM public.deal_stage_history h WHERE h.deal_id = d.id)) AS start_at,
           coalesce(d.closed_at, d.lost_at) AS end_at
    FROM public.deals d
    WHERE d.company_id = p_company_id AND NOT public.is_excluded_deal_name(d.company)
  ),
  dnames AS (
    SELECT id AS deal_id, public.invoice_link_norm_name(company) AS nm FROM dl
    UNION SELECT a.deal_id, public.invoice_link_norm_name(a.alias) FROM public.deal_aliases a JOIN dl ON dl.id = a.deal_id
    UNION SELECT dl.id, public.invoice_link_norm_name(cc.name) FROM dl JOIN public.crm_companies cc ON cc.id = dl.crm_company_id
  ),
  demails AS (
    SELECT id AS deal_id, nullif(lower(btrim(contact_email)), '') AS email FROM dl
    UNION SELECT cd.deal_id, nullif(lower(btrim(e)), '')
      FROM public.contact_deals cd JOIN dl ON dl.id = cd.deal_id JOIN public.contacts ct ON ct.id = cd.contact_id,
           unnest(ARRAY[ct.email] || coalesce(ct.additional_emails, ARRAY[]::text[])) e
  ),
  ddomains AS (
    SELECT id AS deal_id, public.crm_norm_domain(company_url) AS dom FROM dl
    UNION SELECT dl.id, public.crm_norm_domain(x) FROM dl JOIN public.crm_companies cc ON cc.id = dl.crm_company_id,
           unnest(ARRAY[cc.domain] || coalesce(cc.additional_domains, ARRAY[]::text[])) x
    UNION SELECT deal_id, public.crm_norm_domain(email) FROM demails
  ),
  hits AS (
    SELECT inv.realm_id, inv.qb_id, n.deal_id, 'name'::text AS kind FROM inv JOIN dnames n ON length(n.nm) >= 3 AND n.nm IN (inv.n1, inv.n2, inv.n3)
    UNION ALL SELECT inv.realm_id, inv.qb_id, e.deal_id, 'email' FROM inv JOIN demails e ON e.email = inv.email
    UNION ALL SELECT inv.realm_id, inv.qb_id, x.deal_id, 'domain' FROM inv JOIN ddomains x ON x.dom = inv.dom
  ),
  cand AS (
    SELECT realm_id, qb_id, deal_id, bool_or(kind = 'name') AS nm, bool_or(kind = 'email') AS em, bool_or(kind = 'domain') AS dm
    FROM hits GROUP BY 1, 2, 3
  ),
  scored AS (
    SELECT c.realm_id, c.qb_id, c.deal_id, c.nm, c.em, c.dm, dl.start_at, w.in_window,
           (CASE WHEN c.nm THEN 60 ELSE 0 END + CASE WHEN c.em THEN 50 WHEN c.dm THEN 30 ELSE 0 END + CASE WHEN w.in_window THEN 20 ELSE 0 END) AS score,
           count(*) OVER (PARTITION BY c.realm_id, c.qb_id) AS n_cand
    FROM cand c
    JOIN inv ON inv.realm_id = c.realm_id AND inv.qb_id = c.qb_id
    JOIN dl ON dl.id = c.deal_id
    CROSS JOIN LATERAL (SELECT (inv.txn_date IS NOT NULL AND inv.txn_date >= dl.start_at::date
                                AND (dl.end_at IS NULL OR inv.txn_date <= (dl.end_at + interval '18 months')::date)) AS in_window) w
  ),
  best AS (
    SELECT DISTINCT ON (s.realm_id, s.qb_id) s.*
    FROM scored s JOIN inv ON inv.realm_id = s.realm_id AND inv.qb_id = s.qb_id
    ORDER BY s.realm_id, s.qb_id, s.score DESC, (s.start_at::date <= inv.txn_date) DESC, s.start_at DESC, s.deal_id
  ),
  up AS (
    INSERT INTO public.invoice_deal_links (company_id, realm_id, qb_invoice_id, deal_id, suggested_deal_id, status, match_reason, match_score)
    SELECT p_company_id, b.realm_id, b.qb_id, b.deal_id, b.deal_id, 'suggested',
      concat_ws('; ',
        CASE WHEN b.nm THEN 'customer name matches the deal name or an alias' END,
        CASE WHEN b.em THEN 'customer email matches a deal contact' END,
        CASE WHEN b.dm AND NOT b.em THEN 'customer email domain matches the deal''s company or contacts' END,
        CASE WHEN b.in_window THEN 'invoice date is inside the deal''s active period' ELSE 'invoice date is outside the deal''s active period' END,
        CASE WHEN b.n_cand > 1 THEN (b.n_cand - 1)::text || ' other possible deal(s)' END),
      b.score
    FROM best b
    ON CONFLICT (company_id, realm_id, qb_invoice_id) DO UPDATE
      SET deal_id = EXCLUDED.deal_id, suggested_deal_id = EXCLUDED.suggested_deal_id,
          match_reason = EXCLUDED.match_reason, match_score = EXCLUDED.match_score, updated_at = now()
      WHERE invoice_deal_links.status = 'suggested'
        AND (invoice_deal_links.deal_id, invoice_deal_links.match_reason, invoice_deal_links.match_score)
            IS DISTINCT FROM (EXCLUDED.deal_id, EXCLUDED.match_reason, EXCLUDED.match_score)
    RETURNING 1
  )
  SELECT (SELECT count(*) FROM up), (SELECT count(*) FROM inv) INTO v_written, v_total;

  SELECT count(*) FILTER (WHERE status <> 'suggested'), count(*) FILTER (WHERE status = 'suggested')
    INTO v_reviewed, v_suggested FROM public.invoice_deal_links WHERE company_id = p_company_id;

  RETURN jsonb_build_object('invoices_checked', v_total, 'suggestions_written', v_written,
    'suggested_total', v_suggested, 'unmatched', greatest(v_total - v_suggested, 0), 'already_reviewed', v_reviewed, 'auto_confirmed', 0);
END;
$$;

-- Review action: confirm (optionally with another deal), reject ("not a deal") or reset.
CREATE OR REPLACE FUNCTION public.set_invoice_deal_link(p_company_id uuid, p_realm_id text, p_qb_invoice_id text, p_action text, p_deal_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_inv record; v_old public.invoice_deal_links%ROWTYPE; v_row public.invoice_deal_links%ROWTYPE; v_deal uuid; v_name text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_company_member(auth.uid(), p_company_id) THEN
    RAISE EXCEPTION 'forbidden: not a member of this workspace' USING ERRCODE = '42501';
  END IF;
  IF p_action NOT IN ('confirm', 'reject', 'reset') THEN
    RAISE EXCEPTION 'action must be confirm, reject or reset' USING ERRCODE = '22023';
  END IF;
  SELECT i.doc_number, i.customer_name, i.txn_date, i.total_amt INTO v_inv
  FROM public.quickbooks_invoices i
  WHERE i.realm_id = p_realm_id AND i.qb_id = p_qb_invoice_id
    AND i.user_id IN (SELECT user_id FROM public.company_members WHERE company_id = p_company_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found in this workspace' USING ERRCODE = 'P0002'; END IF;

  SELECT * INTO v_old FROM public.invoice_deal_links
  WHERE company_id = p_company_id AND realm_id = p_realm_id AND qb_invoice_id = p_qb_invoice_id FOR UPDATE;

  IF p_action = 'reset' THEN
    DELETE FROM public.invoice_deal_links WHERE id = v_old.id;
    IF v_old.status = 'confirmed' AND v_old.deal_id IS NOT NULL THEN
      INSERT INTO public.deal_audit_log (deal_id, user_id, action_type, entity_type, entity_id, entity_name, metadata)
      VALUES (v_old.deal_id, auth.uid(), 'invoice_link_removed', 'invoice', p_realm_id || ':' || p_qb_invoice_id, coalesce(v_inv.doc_number, v_inv.customer_name),
              jsonb_build_object('customer', v_inv.customer_name, 'txn_date', v_inv.txn_date, 'amount', v_inv.total_amt));
    END IF;
    RETURN jsonb_build_object('realm_id', p_realm_id, 'qb_invoice_id', p_qb_invoice_id, 'status', 'unmatched', 'deal_id', NULL);
  END IF;

  IF p_action = 'confirm' THEN
    v_deal := coalesce(p_deal_id, v_old.deal_id, v_old.suggested_deal_id);
    IF v_deal IS NULL THEN RAISE EXCEPTION 'Pick a deal to confirm this invoice against' USING ERRCODE = '22023'; END IF;
    SELECT d.company INTO v_name FROM public.deals d WHERE d.id = v_deal AND d.company_id = p_company_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Deal not found in this workspace' USING ERRCODE = 'P0002'; END IF;
    INSERT INTO public.invoice_deal_links (company_id, realm_id, qb_invoice_id, deal_id, status, match_reason, confirmed_by, confirmed_at)
    VALUES (p_company_id, p_realm_id, p_qb_invoice_id, v_deal, 'confirmed', 'picked manually', auth.uid(), now())
    ON CONFLICT (company_id, realm_id, qb_invoice_id) DO UPDATE
      SET deal_id = EXCLUDED.deal_id, status = 'confirmed', confirmed_by = auth.uid(), confirmed_at = now(), updated_at = now(),
          match_reason = CASE WHEN invoice_deal_links.suggested_deal_id IS NOT DISTINCT FROM EXCLUDED.deal_id THEN invoice_deal_links.match_reason ELSE 'picked manually' END
    RETURNING * INTO v_row;
    IF v_old.status = 'confirmed' AND v_old.deal_id IS DISTINCT FROM v_deal THEN
      INSERT INTO public.deal_audit_log (deal_id, user_id, action_type, entity_type, entity_id, entity_name, metadata)
      VALUES (v_old.deal_id, auth.uid(), 'invoice_link_removed', 'invoice', p_realm_id || ':' || p_qb_invoice_id, coalesce(v_inv.doc_number, v_inv.customer_name),
              jsonb_build_object('customer', v_inv.customer_name, 'txn_date', v_inv.txn_date, 'amount', v_inv.total_amt, 'moved_to_deal_id', v_deal));
    END IF;
    IF v_old.status IS DISTINCT FROM 'confirmed' OR v_old.deal_id IS DISTINCT FROM v_deal THEN
      INSERT INTO public.deal_audit_log (deal_id, user_id, action_type, entity_type, entity_id, entity_name, metadata)
      VALUES (v_deal, auth.uid(), 'invoice_link_confirmed', 'invoice', p_realm_id || ':' || p_qb_invoice_id, coalesce(v_inv.doc_number, v_inv.customer_name),
              jsonb_build_object('customer', v_inv.customer_name, 'txn_date', v_inv.txn_date, 'amount', v_inv.total_amt, 'match_reason', v_row.match_reason));
    END IF;
  ELSE
    INSERT INTO public.invoice_deal_links (company_id, realm_id, qb_invoice_id, deal_id, status, match_reason, confirmed_by, confirmed_at)
    VALUES (p_company_id, p_realm_id, p_qb_invoice_id, NULL, 'rejected', 'marked not a deal', auth.uid(), now())
    ON CONFLICT (company_id, realm_id, qb_invoice_id) DO UPDATE
      SET deal_id = NULL, status = 'rejected', confirmed_by = auth.uid(), confirmed_at = now(), updated_at = now()
    RETURNING * INTO v_row;
    IF v_old.status = 'confirmed' AND v_old.deal_id IS NOT NULL THEN
      INSERT INTO public.deal_audit_log (deal_id, user_id, action_type, entity_type, entity_id, entity_name, metadata)
      VALUES (v_old.deal_id, auth.uid(), 'invoice_link_removed', 'invoice', p_realm_id || ':' || p_qb_invoice_id, coalesce(v_inv.doc_number, v_inv.customer_name),
              jsonb_build_object('customer', v_inv.customer_name, 'txn_date', v_inv.txn_date, 'amount', v_inv.total_amt, 'marked', 'not a deal'));
    END IF;
  END IF;

  RETURN jsonb_build_object('realm_id', v_row.realm_id, 'qb_invoice_id', v_row.qb_invoice_id, 'status', v_row.status,
    'deal_id', v_row.deal_id, 'deal_name', v_name, 'match_reason', v_row.match_reason,
    'confirmed_by', v_row.confirmed_by, 'confirmed_at', v_row.confirmed_at,
    'invoice', jsonb_build_object('doc_number', v_inv.doc_number, 'customer_name', v_inv.customer_name, 'txn_date', v_inv.txn_date, 'amount', v_inv.total_amt));
END;
$$;

-- Review list: every invoice the workspace can see with its link state.
CREATE OR REPLACE FUNCTION public.list_invoice_deal_links(p_company_id uuid, p_status text DEFAULT NULL, p_search text DEFAULT NULL, p_limit int DEFAULT 100, p_offset int DEFAULT 0)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public AS $$
  WITH base AS (
    SELECT i.realm_id, i.qb_id AS qb_invoice_id, i.doc_number, i.customer_name, c.company_name AS customer_company, c.email AS customer_email,
           i.txn_date, i.total_amt, i.balance, i.status AS invoice_status,
           coalesce(l.status, 'unmatched') AS link_status, l.deal_id, d.company AS deal_name, d.stage AS deal_stage, d.pipeline_id AS deal_pipeline_id,
           l.suggested_deal_id, l.match_reason, l.match_score, l.confirmed_by, l.confirmed_at
    FROM public.quickbooks_invoices i
    LEFT JOIN public.quickbooks_customers c ON c.realm_id = i.realm_id AND c.qb_id = i.customer_id
    LEFT JOIN public.invoice_deal_links l ON l.company_id = p_company_id AND l.realm_id = i.realm_id AND l.qb_invoice_id = i.qb_id
    LEFT JOIN public.deals d ON d.id = l.deal_id
    WHERE public.is_company_member(auth.uid(), p_company_id)
      AND i.user_id IN (SELECT user_id FROM public.company_members WHERE company_id = p_company_id)
  ),
  filtered AS (
    SELECT * FROM base b
    WHERE (p_status IS NULL OR b.link_status = p_status)
      AND (nullif(btrim(coalesce(p_search, '')), '') IS NULL
           OR concat_ws(' ', b.customer_name, b.customer_company, b.doc_number, b.deal_name) ILIKE '%' || btrim(p_search) || '%')
  )
  SELECT jsonb_build_object(
    'counts', (SELECT coalesce(jsonb_object_agg(link_status, jsonb_build_object('invoices', n, 'amount', amt)), '{}'::jsonb)
               FROM (SELECT link_status, count(*) n, coalesce(sum(total_amt), 0) amt FROM base GROUP BY 1) s),
    'total_count', (SELECT count(*) FROM filtered),
    'rows', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.txn_date DESC NULLS LAST, p.realm_id, p.qb_invoice_id)
                      FROM (SELECT * FROM filtered ORDER BY txn_date DESC NULLS LAST, realm_id, qb_invoice_id
                            LIMIT least(greatest(coalesce(p_limit, 100), 1), 500) OFFSET greatest(coalesce(p_offset, 0), 0)) p), '[]'::jsonb))
$$;

REVOKE EXECUTE ON FUNCTION public.suggest_invoice_deal_links(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.set_invoice_deal_link(uuid, text, text, text, uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.list_invoice_deal_links(uuid, text, text, int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.suggest_invoice_deal_links(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_invoice_deal_link(uuid, text, text, text, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.list_invoice_deal_links(uuid, text, text, int, int) TO authenticated, service_role;

-- ============ 4. Referrals & Partners report ============
CREATE OR REPLACE FUNCTION public.referral_partner_report(p_company_id uuid, p_months int DEFAULT 12)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_months int := CASE WHEN p_months = 24 THEN 24 ELSE 12 END;
  v_end timestamptz := now();
  v_start timestamptz := now() - make_interval(months => (CASE WHEN p_months = 24 THEN 24 ELSE 12 END));
  v_floor timestamptz := timestamptz '2022-12-01 00:00:00+00';
  v_default uuid[];
  v_qualified text[];
  v_signed text[] := ARRAY['final-credit-items','client-strategy-review','write-up-pending','submitted-to-lenders','lenders-in-review','terms-issued','in-due-diligence','funded-invoiced','closed-won'];
  v_open_q text[];
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_company_member(auth.uid(), p_company_id) THEN
    RAISE EXCEPTION 'forbidden: not a member of this workspace' USING ERRCODE = '42501';
  END IF;
  SELECT coalesce(array_agg(id), ARRAY[]::uuid[]) INTO v_default FROM public.deal_pipelines WHERE company_id = p_company_id AND is_default;
  SELECT array_agg(lower(x)) INTO v_qualified
  FROM public.partner_pipeline_rules r, jsonb_array_elements_text(r.rules -> 'tiers' -> 'qualifiedDealStages') x
  WHERE r.company_id = p_company_id AND jsonb_typeof(r.rules -> 'tiers' -> 'qualifiedDealStages') = 'array';
  IF v_qualified IS NULL OR cardinality(v_qualified) = 0 THEN
    v_qualified := ARRAY['proposal-issued','agreement-pending','final-credit-items','client-strategy-review','write-up-pending','submitted-to-lenders','lenders-in-review','terms-issued','in-due-diligence','funded-invoiced','closed-won'];
  END IF;
  SELECT array_agg(s) INTO v_open_q FROM unnest(v_qualified) s WHERE s NOT IN ('closed-won', 'funded-invoiced', 'closed-lost');

  WITH members AS (SELECT user_id FROM public.company_members WHERE company_id = p_company_id),
  staff AS (SELECT lower(pr.email) AS email, lower(btrim(pr.full_name)) AS name FROM public.profiles pr JOIN members m ON m.user_id = pr.user_id),
  internal_domains AS (
    SELECT DISTINCT split_part(email, '@', 2) AS d FROM staff
    WHERE email LIKE '%@%' AND NOT public.is_freemail_domain(split_part(email, '@', 2))
  ),
  hist AS (
    SELECT h.deal_id, min(h.changed_at) AS first_at,
      min(h.changed_at) FILTER (WHERE h.pipeline_id = ANY (v_default) AND lower(coalesce(h.to_stage_id, h.to_stage)) = ANY (v_qualified)) AS q_at,
      min(h.changed_at) FILTER (WHERE h.pipeline_id = ANY (v_default) AND lower(coalesce(h.to_stage_id, h.to_stage)) = ANY (v_signed)) AS s_at
    FROM public.deal_stage_history h JOIN public.deals d ON d.id = h.deal_id
    WHERE d.company_id = p_company_id GROUP BY 1
  ),
  cd AS (
    SELECT d.id, d.company, coalesce(d.value, 0) AS value, d.channel_partner_id,
      public.deal_referral_credit(d.counted_as_referral, d.sourced_via, d.channel_partner_id) AS credit,
      coalesce(d.referred_by_contact_id, d.referral_source_contact_id) AS contact_id,
      d.referred_by_crm_company_id AS ref_company_id, nullif(btrim(d.referred_by), '') AS referred_by,
      least(d.created_at, h.first_at) AS added_at,
      coalesce(h.q_at, CASE WHEN d.pipeline_id = ANY (v_default) AND lower(d.stage) = ANY (v_qualified) THEN least(d.created_at, h.first_at) END) AS q_at,
      coalesce(h.s_at, CASE WHEN d.pipeline_id = ANY (v_default) AND lower(d.stage) = ANY (v_signed) THEN least(d.created_at, h.first_at) END) AS s_at,
      (d.pipeline_id = ANY (v_default) AND lower(d.stage) = ANY (v_open_q)) AS open_q
    FROM public.deals d LEFT JOIN hist h ON h.deal_id = d.id
    WHERE d.company_id = p_company_id AND NOT public.is_excluded_deal_name(d.company)
      AND public.deal_referral_credit(d.counted_as_referral, d.sourced_via, d.channel_partner_id) IS NOT NULL
  ),
  sd AS (
    SELECT cd.*,
      CASE WHEN cd.credit = 'channel_partner' THEN 'partner:' || coalesce(cd.channel_partner_id::text, 'unlinked')
           WHEN cd.contact_id IS NOT NULL THEN 'contact:' || cd.contact_id
           WHEN cd.ref_company_id IS NOT NULL THEN 'company:' || cd.ref_company_id
           WHEN cd.referred_by IS NOT NULL THEN 'name:' || lower(cd.referred_by)
           ELSE 'referral:unattributed' END AS skey
    FROM cd LEFT JOIN public.contacts c ON c.id = cd.contact_id
    WHERE NOT (cd.credit = 'referral' AND (
      split_part(lower(coalesce(c.email, '')), '@', 2) IN (SELECT d FROM internal_domains)
      OR lower(coalesce(cd.referred_by, '')) IN (SELECT name FROM staff WHERE name IS NOT NULL AND name <> '')))
  ),
  src AS (
    SELECT 'partner:' || cp.id AS skey, 'channel_partner'::text AS type, cc.name AS name, cp.id AS partner_id, NULL::uuid AS contact_id,
           cp.crm_company_id, cp.stage AS stage, cc.name AS company_name
    FROM public.channel_partners cp JOIN public.crm_companies cc ON cc.id = cp.crm_company_id WHERE cp.company_id = p_company_id
    UNION ALL
    SELECT 'partner:unlinked', 'channel_partner', 'Unlinked partner deals', NULL, NULL, NULL, NULL, NULL
    WHERE EXISTS (SELECT 1 FROM sd WHERE skey = 'partner:unlinked')
    UNION ALL
    SELECT 'contact:' || c.id, 'referral', coalesce(nullif(btrim(c.full_name), ''), nullif(btrim(concat_ws(' ', c.first_name, c.last_name)), ''), c.email, 'Unknown contact'),
           NULL, c.id, c.crm_company_id, NULL, cc.name
    FROM public.contacts c LEFT JOIN public.crm_companies cc ON cc.id = c.crm_company_id
    WHERE c.id IN (SELECT contact_id FROM sd WHERE credit = 'referral' AND contact_id IS NOT NULL
                   UNION SELECT rs.contact_id FROM public.referral_sources rs WHERE rs.company_id = p_company_id AND rs.contact_id IS NOT NULL)
      AND split_part(lower(coalesce(c.email, '')), '@', 2) NOT IN (SELECT d FROM internal_domains)
    UNION ALL
    SELECT 'company:' || cc.id, 'referral', cc.name, NULL, NULL, cc.id, NULL, cc.name
    FROM public.crm_companies cc WHERE cc.id IN (SELECT ref_company_id FROM sd WHERE skey LIKE 'company:%')
    UNION ALL
    SELECT skey, 'referral', min(referred_by), NULL, NULL, NULL, NULL, NULL FROM sd WHERE skey LIKE 'name:%' GROUP BY skey
    UNION ALL
    SELECT 'referral:unattributed', 'referral', 'No referrer recorded', NULL, NULL, NULL, NULL, NULL
    WHERE EXISTS (SELECT 1 FROM sd WHERE skey = 'referral:unattributed')
  ),
  inv AS (
    SELECT l.deal_id, i.txn_date, i.total_amt
    FROM public.invoice_deal_links l
    JOIN public.quickbooks_invoices i ON i.realm_id = l.realm_id AND i.qb_id = l.qb_invoice_id
    WHERE l.company_id = p_company_id AND l.status = 'confirmed' AND i.user_id IN (SELECT user_id FROM members)
  ),
  claap AS (
    SELECT 'claap:' || m.id AS mid, m.started_at, m.duration_seconds / 3600.0 AS hrs, lower(btrim(p.email)) AS email
    FROM public.claap_meetings m JOIN public.claap_meeting_participants p ON p.meeting_id = m.id
    WHERE m.company_id = p_company_id AND coalesce(m.duration_seconds, 0) > 0 AND m.started_at IS NOT NULL AND m.started_at <= v_end
      AND p.email LIKE '%@%' AND split_part(lower(btrim(p.email)), '@', 2) NOT IN (SELECT d FROM internal_domains)
  ),
  cal0 AS (
    SELECT DISTINCT ON (lower(coalesce(c.title, '')), c.start_time) c.id, c.start_time,
           extract(epoch FROM (c.end_time - c.start_time)) / 3600.0 AS hrs, c.attendees, c.organizer_email
    FROM public.calendar_events c
    WHERE c.user_id IN (SELECT user_id FROM members) AND NOT coalesce(c.is_cancelled, false) AND NOT coalesce(c.is_all_day, false)
      AND c.end_time > c.start_time AND c.end_time - c.start_time <= interval '8 hours' AND c.start_time <= v_end
    ORDER BY lower(coalesce(c.title, '')), c.start_time, c.id
  ),
  calp AS (
    SELECT 'cal:' || c.id AS mid, c.start_time AS started_at, c.hrs, lower(substring(e FROM '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+')) AS email
    FROM cal0 c, unnest(coalesce(c.attendees, ARRAY[]::text[]) || ARRAY[c.organizer_email]) e
    WHERE e LIKE '%@%'
  ),
  cal AS (
    SELECT x.* FROM calp x
    WHERE x.email IS NOT NULL AND split_part(x.email, '@', 2) NOT IN (SELECT d FROM internal_domains)
      AND NOT EXISTS (SELECT 1 FROM calp y JOIN claap k ON k.email = y.email
                      WHERE y.mid = x.mid AND abs(extract(epoch FROM (k.started_at - x.started_at))) <= 900)
  ),
  part AS (SELECT * FROM claap UNION ALL SELECT * FROM cal),
  src_emails AS (
    SELECT s.skey, lower(btrim(e)) AS email
    FROM src s JOIN public.contacts c ON c.id = s.contact_id, unnest(ARRAY[c.email] || coalesce(c.additional_emails, ARRAY[]::text[])) e
    WHERE s.contact_id IS NOT NULL AND e IS NOT NULL AND btrim(e) <> ''
    UNION
    SELECT s.skey, lower(btrim(e))
    FROM src s JOIN public.contacts c ON c.crm_company_id = s.crm_company_id AND c.org_company_id = p_company_id,
         unnest(ARRAY[c.email] || coalesce(c.additional_emails, ARRAY[]::text[])) e
    WHERE s.contact_id IS NULL AND s.crm_company_id IS NOT NULL AND e IS NOT NULL AND btrim(e) <> ''
  ),
  src_domains AS (
    SELECT DISTINCT s.skey, public.crm_norm_domain(x) AS dom
    FROM src s JOIN public.crm_companies cc ON cc.id = s.crm_company_id, unnest(ARRAY[cc.domain] || coalesce(cc.additional_domains, ARRAY[]::text[])) x
    WHERE s.contact_id IS NULL AND s.crm_company_id IS NOT NULL
  ),
  mt_src AS (
    SELECT a.mid, a.started_at, a.hrs, e.skey FROM part a JOIN src_emails e ON e.email = a.email
    UNION
    SELECT a.mid, a.started_at, a.hrs, d.skey FROM part a JOIN src_domains d ON d.dom IS NOT NULL AND d.dom = split_part(a.email, '@', 2)
  ),
  mt AS (
    SELECT q.skey,
      coalesce(sum(q.hrs / q.n) FILTER (WHERE q.started_at >= v_start), 0) AS hours,
      count(*) FILTER (WHERE q.started_at >= v_start) AS meetings,
      max(q.started_at) AS last_meeting
    FROM (SELECT ms.*, count(*) OVER (PARTITION BY ms.mid) AS n FROM mt_src ms) q GROUP BY q.skey
  ),
  sig AS (SELECT partner_id, last_contact_at FROM public.channel_partner_signals(NULL)),
  ca AS (
    SELECT a.contact_id, max(a.occurred_at) AS at FROM public.contact_activities a
    WHERE a.contact_id IN (SELECT contact_id FROM src WHERE contact_id IS NOT NULL) AND a.occurred_at <= now() GROUP BY 1
  ),
  agg AS (
    SELECT sd.skey,
      count(*) FILTER (WHERE sd.added_at >= v_start AND sd.added_at <= v_end) AS deals_added,
      count(*) FILTER (WHERE sd.q_at >= v_start AND sd.q_at <= v_end) AS qualified,
      count(*) FILTER (WHERE sd.s_at >= v_start AND sd.s_at <= v_end) AS signed,
      coalesce(sum(sd.value) FILTER (WHERE sd.open_q), 0) AS qualified_pipeline,
      count(*) FILTER (WHERE sd.open_q) AS open_qualified_deals,
      count(*) AS deals_all_time
    FROM sd GROUP BY sd.skey
  ),
  rev AS (
    SELECT sd.skey, coalesce(sum(i.total_amt), 0) AS revenue
    FROM sd JOIN inv i ON i.deal_id = sd.id
    WHERE i.txn_date >= v_start::date AND i.txn_date <= v_end::date GROUP BY sd.skey
  ),
  rowsout AS (
    SELECT s.skey, s.type, s.name, s.partner_id, s.contact_id, s.crm_company_id, s.company_name, s.stage,
      coalesce(a.deals_added, 0) AS deals_added, coalesce(a.qualified, 0) AS qualified, coalesce(a.signed, 0) AS signed,
      coalesce(r.revenue, 0) AS invoiced_revenue, coalesce(a.qualified_pipeline, 0) AS qualified_pipeline,
      coalesce(a.open_qualified_deals, 0) AS open_qualified_deals, coalesce(a.deals_all_time, 0) AS deals_all_time,
      round(coalesce(m.hours, 0)::numeric, 2) AS bd_hours, coalesce(m.meetings, 0) AS meetings,
      nullif(greatest(coalesce(CASE WHEN s.partner_id IS NOT NULL THEN g.last_contact_at END, '-infinity'::timestamptz),
                      coalesce(CASE WHEN s.contact_id IS NOT NULL THEN least(c.last_contact_at, now()) END, '-infinity'::timestamptz),
                      coalesce(ca.at, '-infinity'::timestamptz),
                      coalesce(m.last_meeting, '-infinity'::timestamptz)), '-infinity'::timestamptz) AS last_touch_at
    FROM src s
    LEFT JOIN agg a ON a.skey = s.skey
    LEFT JOIN rev r ON r.skey = s.skey
    LEFT JOIN mt m ON m.skey = s.skey
    LEFT JOIN sig g ON g.partner_id = s.partner_id
    LEFT JOIN public.contacts c ON c.id = s.contact_id
    LEFT JOIN ca ON ca.contact_id = s.contact_id
  ),
  fv AS (
    SELECT y.y AS year, t.type,
      (SELECT count(*) FROM sd WHERE sd.credit = t.type AND sd.added_at >= v_floor AND extract(year FROM sd.added_at) = y.y) AS deals_added,
      (SELECT count(*) FROM sd WHERE sd.credit = t.type AND sd.q_at >= v_floor AND extract(year FROM sd.q_at) = y.y) AS qualified,
      (SELECT count(*) FROM sd WHERE sd.credit = t.type AND sd.s_at >= v_floor AND extract(year FROM sd.s_at) = y.y) AS signed,
      (SELECT coalesce(sum(i.total_amt), 0) FROM sd JOIN inv i ON i.deal_id = sd.id
        WHERE sd.credit = t.type AND i.txn_date >= v_floor::date AND extract(year FROM i.txn_date) = y.y) AS invoiced_revenue
    FROM generate_series(2022, extract(year FROM now())::int) y(y)
    CROSS JOIN (VALUES ('referral'), ('channel_partner')) t(type)
  )
  SELECT jsonb_build_object(
    'company_id', p_company_id,
    'generated_at', now(),
    'window', jsonb_build_object('months', v_months, 'start', v_start, 'end', v_end),
    'history_start', '2022-12-01',
    'qualified_stages', to_jsonb(v_qualified),
    'signed_stages', to_jsonb(v_signed),
    'firm_view', (SELECT jsonb_agg(jsonb_build_object('year', f.year, 'type', f.type, 'deals_added', f.deals_added, 'qualified', f.qualified,
                    'signed', f.signed, 'invoiced_revenue', f.invoiced_revenue) ORDER BY f.year, f.type) FROM fv f),
    'sources', coalesce((SELECT jsonb_agg(jsonb_build_object('key', o.skey, 'type', o.type, 'name', o.name, 'partner_id', o.partner_id,
                    'contact_id', o.contact_id, 'crm_company_id', o.crm_company_id, 'company_name', o.company_name, 'stage', o.stage,
                    'deals_added', o.deals_added, 'qualified', o.qualified, 'signed', o.signed, 'invoiced_revenue', o.invoiced_revenue,
                    'qualified_pipeline', o.qualified_pipeline, 'open_qualified_deals', o.open_qualified_deals, 'deals_all_time', o.deals_all_time,
                    'bd_hours', o.bd_hours, 'meetings', o.meetings, 'last_touch_at', o.last_touch_at) ORDER BY o.type, o.name) FROM rowsout o), '[]'::jsonb),
    'coverage', jsonb_build_object(
      'recorded_meetings', (SELECT count(DISTINCT mid) FROM claap),
      'calendar_meetings', (SELECT count(DISTINCT mid) FROM cal),
      'confirmed_invoice_links', (SELECT count(*) FROM inv),
      'credited_deals', (SELECT count(*) FROM sd),
      'internal_referral_deals_excluded', (SELECT count(*) FROM cd) - (SELECT count(*) FROM sd),
      'unlinked_partner_deals', (SELECT count(*) FROM sd WHERE skey = 'partner:unlinked'))
  ) INTO v_result;
  RETURN v_result;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.referral_partner_report(uuid, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.referral_partner_report(uuid, int) TO authenticated, service_role;