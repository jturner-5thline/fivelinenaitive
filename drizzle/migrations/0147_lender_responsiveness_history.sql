-- Lender responsiveness history. Additive only: new tables, new deal_lenders columns,
-- new triggers/functions. Existing values are never rewritten and scorecards are not changed.
CREATE SCHEMA IF NOT EXISTS private;

-- ---------------------------------------------------------------- tables
CREATE TABLE public.lender_email_response_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  master_lender_id uuid NOT NULL,
  lender_contact_id uuid,
  deal_id uuid,
  sent_at timestamptz NOT NULL,
  replied boolean NOT NULL DEFAULT false,
  replied_at timestamptz,
  response_hours numeric,
  source text NOT NULL CHECK (source IN ('live','backfill')),
  email_source text NOT NULL CHECK (email_source IN ('email_cache','gmail_messages','contact_activities')),
  message_ref text NOT NULL,
  thread_ref text,
  mailbox_user_id uuid,
  sender_email text NOT NULL,
  recipient_email text NOT NULL,
  subject_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lender_email_response_events_message_key UNIQUE (company_id, master_lender_id, message_ref)
);
CREATE INDEX lender_email_events_company_sent_idx ON public.lender_email_response_events (company_id, sent_at);
CREATE INDEX lender_email_events_pending_idx ON public.lender_email_response_events (company_id, master_lender_id, sent_at) WHERE NOT replied;
CREATE INDEX lender_email_events_message_idx ON public.lender_email_response_events (message_ref);
CREATE INDEX lender_email_events_deal_idx ON public.lender_email_response_events (deal_id, master_lender_id) WHERE deal_id IS NOT NULL;

CREATE TABLE public.lender_performance_score_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid,
  score_id uuid,
  lender_id uuid NOT NULL,
  merged_from uuid,
  snapshot_date date NOT NULL,
  computed_at timestamptz NOT NULL,
  window_days integer,
  dimensions jsonb NOT NULL,
  overall_label text,
  version text,
  updated_by uuid,
  score_updated_at timestamptz,
  reply_rate_pct numeric,
  median_reply_hours numeric,
  unresponsive_deals integer,
  emails_measured integer,
  window_used text,
  origin text NOT NULL CHECK (origin IN ('initial','recompute','earlier_history')),
  captured_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX lender_score_history_asof_idx ON public.lender_performance_score_history (company_id, lender_id, snapshot_date DESC, captured_at DESC);

CREATE TABLE public.lender_responsiveness_monthly (
  company_id uuid NOT NULL,
  month date NOT NULL,
  lenders_emailed integer NOT NULL,
  emails_sent integer NOT NULL,
  emails_replied integer NOT NULL,
  reply_rate_pct numeric,
  avg_reply_rate_pct_per_lender numeric,
  median_response_hours numeric,
  avg_response_hours numeric,
  avg_of_lender_median_hours numeric,
  lenders_unresponsive integer NOT NULL,
  deals_sent integer NOT NULL,
  median_days_to_first_response numeric,
  pct_responded_within_7_days numeric,
  pct_backfilled numeric NOT NULL,
  calculated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, month)
);

ALTER TABLE public.deal_lenders
  ADD COLUMN sent_at timestamptz,
  ADD COLUMN first_response_at timestamptz,
  ADD COLUMN first_response_type text CHECK (first_response_type IN ('passed','requested-info','reviewing','term-sheet','other')),
  ADD COLUMN timing_source text CHECK (timing_source IN ('live','backfill'));

-- ---------------------------------------------------------------- access
REVOKE ALL ON public.lender_email_response_events, public.lender_performance_score_history, public.lender_responsiveness_monthly FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.lender_email_response_events, public.lender_performance_score_history, public.lender_responsiveness_monthly TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.lender_email_response_events, public.lender_performance_score_history, public.lender_responsiveness_monthly TO service_role;
ALTER TABLE public.lender_email_response_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lender_performance_score_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lender_responsiveness_monthly ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members read lender email events" ON public.lender_email_response_events FOR SELECT TO authenticated
  USING (company_id IN (SELECT cm.company_id FROM public.company_members cm WHERE cm.user_id = (SELECT auth.uid())));
CREATE POLICY "Members read scorecard history" ON public.lender_performance_score_history FOR SELECT TO authenticated
  USING (company_id IN (SELECT cm.company_id FROM public.company_members cm WHERE cm.user_id = (SELECT auth.uid())));
CREATE POLICY "Members read monthly responsiveness" ON public.lender_responsiveness_monthly FOR SELECT TO authenticated
  USING (company_id IN (SELECT cm.company_id FROM public.company_members cm WHERE cm.user_id = (SELECT auth.uid())));

-- Append-only guards: nothing deletes, and recorded facts are not rewritten.
CREATE FUNCTION private.lender_history_no_delete() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN RAISE EXCEPTION '% is append-only: rows cannot be deleted', TG_TABLE_NAME; END $$;
CREATE TRIGGER no_delete BEFORE DELETE ON public.lender_email_response_events FOR EACH ROW EXECUTE FUNCTION private.lender_history_no_delete();
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON public.lender_email_response_events FOR EACH STATEMENT EXECUTE FUNCTION private.lender_history_no_delete();
CREATE TRIGGER no_delete BEFORE DELETE ON public.lender_performance_score_history FOR EACH ROW EXECUTE FUNCTION private.lender_history_no_delete();
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON public.lender_performance_score_history FOR EACH STATEMENT EXECUTE FUNCTION private.lender_history_no_delete();
CREATE TRIGGER no_delete BEFORE DELETE ON public.lender_responsiveness_monthly FOR EACH ROW EXECUTE FUNCTION private.lender_history_no_delete();
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON public.lender_responsiveness_monthly FOR EACH STATEMENT EXECUTE FUNCTION private.lender_history_no_delete();

CREATE FUNCTION private.lender_email_event_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.sent_at IS DISTINCT FROM OLD.sent_at OR NEW.company_id IS DISTINCT FROM OLD.company_id
     OR NEW.message_ref IS DISTINCT FROM OLD.message_ref OR NEW.source IS DISTINCT FROM OLD.source THEN
    RAISE EXCEPTION 'A recorded email event cannot be rewritten';
  END IF;
  IF OLD.replied AND (NEW.replied IS DISTINCT FROM OLD.replied OR NEW.replied_at IS DISTINCT FROM OLD.replied_at
     OR NEW.response_hours IS DISTINCT FROM OLD.response_hours) THEN
    RAISE EXCEPTION 'A reply is recorded once';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_update BEFORE UPDATE ON public.lender_email_response_events FOR EACH ROW EXECUTE FUNCTION private.lender_email_event_guard();

CREATE FUNCTION private.lender_score_history_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF to_jsonb(NEW) - 'lender_id' - 'merged_from' IS DISTINCT FROM to_jsonb(OLD) - 'lender_id' - 'merged_from' THEN
    RAISE EXCEPTION 'A dated scorecard copy cannot be rewritten';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_update BEFORE UPDATE ON public.lender_performance_score_history FOR EACH ROW EXECUTE FUNCTION private.lender_score_history_guard();

-- ---------------------------------------------------------------- email helpers
CREATE INDEX IF NOT EXISTS lender_contacts_email_lower_idx ON public.lender_contacts (lower(btrim(email)));
CREATE INDEX IF NOT EXISTS lender_contacts_email_domain_idx ON public.lender_contacts (split_part(lower(btrim(email)), '@', 2));
CREATE INDEX IF NOT EXISTS master_lenders_email_lower_idx ON public.master_lenders (lower(btrim(email)));
CREATE INDEX IF NOT EXISTS email_cache_sender_domain_idx ON public.email_cache (split_part(lower(from_email), '@', 2), received_at);
CREATE INDEX IF NOT EXISTS gmail_messages_sender_domain_idx ON public.gmail_messages (split_part(lower(from_email), '@', 2), received_at);

CREATE FUNCTION private.bare_email(p text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT lower(btrim(coalesce(substring(p from '<([^<>]+)>'), p), ' "'''))
$$;
CREATE FUNCTION private.public_mail_domain(d text) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT d IN ('gmail.com','googlemail.com','outlook.com','hotmail.com','live.com','yahoo.com','icloud.com','me.com','aol.com','proton.me','protonmail.com')
$$;
CREATE FUNCTION private.email_subject_norm(s text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT btrim(regexp_replace(lower(btrim(coalesce(s,''))), '^((re|fw|fwd)\s*:\s*)+', ''))
$$;
CREATE FUNCTION private.email_subject_key(s text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE WHEN length(private.email_subject_norm(s)) >= 4 THEN md5(private.email_subject_norm(s)) END
$$;
-- Calendar notices and auto-replies are neither outreach nor a lender's response.
CREATE FUNCTION private.automated_email(p_from text, p_subject text) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT coalesce(p_from,'') ~* '(no-?reply|do-?not-?reply|mailer-daemon|postmaster|calendar-notification)'
      OR private.email_subject_norm(p_subject) ~ '^(automatic reply|auto[- ]?reply|out of office|accepted:|declined:|tentative:|tentatively accepted:|invitation:|updated invitation|canceled|cancelled|new time proposed|undeliverable|delivery status notification)'
$$;

-- Addresses and (firm-owned, unshared) domains that count as one funding source.
CREATE FUNCTION private.lender_addresses(p_company uuid, p_lender uuid, OUT addrs text[], OUT domains text[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  SELECT coalesce(array_agg(DISTINCT a), '{}') INTO addrs FROM (
    SELECT private.bare_email(c.email) a FROM public.lender_contacts c WHERE c.lender_id = p_lender AND c.email LIKE '%@%'
    UNION SELECT private.bare_email(m.email) FROM public.master_lenders m WHERE m.id = p_lender AND m.company_id = p_company AND m.email LIKE '%@%'
  ) s;
  SELECT coalesce(array_agg(DISTINCT d), '{}') INTO domains FROM (SELECT split_part(x, '@', 2) d FROM unnest(addrs) x) s
   WHERE d <> '' AND NOT private.public_mail_domain(d)
     AND NOT EXISTS (SELECT 1 FROM public.lender_contacts c JOIN public.master_lenders m ON m.id = c.lender_id
                     WHERE split_part(lower(btrim(c.email)), '@', 2) = s.d AND m.company_id = p_company AND c.lender_id <> p_lender)
     AND NOT EXISTS (SELECT 1 FROM public.company_members cm JOIN public.profiles pr ON pr.user_id = cm.user_id
                     WHERE cm.company_id = p_company AND split_part(lower(pr.email), '@', 2) = s.d);
END $$;

-- Earliest stored reply to one recorded email.
CREATE FUNCTION private.lender_first_reply(p_event public.lender_email_response_events) RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE a record; all_domains text[]; members uuid[]; result timestamptz;
BEGIN
  a := private.lender_addresses(p_event.company_id, p_event.master_lender_id);
  SELECT coalesce(array_agg(DISTINCT d), '{}') INTO all_domains FROM (
    SELECT unnest(a.domains) d UNION SELECT split_part(x, '@', 2) FROM unnest(a.addrs) x) s;
  IF cardinality(all_domains) = 0 THEN RETURN NULL; END IF;
  SELECT coalesce(array_agg(user_id), '{}') INTO members FROM public.company_members WHERE company_id = p_event.company_id;
  SELECT min(r.at) INTO result FROM (
    SELECT e.received_at at FROM public.email_cache e
     WHERE split_part(lower(e.from_email), '@', 2) = ANY(all_domains)
       AND e.received_at > p_event.sent_at AND e.provider IS DISTINCT FROM 'demo'
       AND (lower(e.from_email) = ANY(a.addrs) OR split_part(lower(e.from_email), '@', 2) = ANY(a.domains))
       AND ((e.user_id = p_event.mailbox_user_id AND e.thread_id = p_event.thread_ref)
         OR (e.user_id = ANY(members) AND private.email_subject_key(e.subject) = p_event.subject_key AND e.received_at < p_event.sent_at + interval '30 days'))
       AND NOT private.automated_email(e.from_email, e.subject)
    UNION ALL
    SELECT g.received_at FROM public.gmail_messages g
     WHERE split_part(lower(g.from_email), '@', 2) = ANY(all_domains)
       AND g.received_at > p_event.sent_at AND g.is_demo_seed IS NOT TRUE
       AND (lower(g.from_email) = ANY(a.addrs) OR split_part(lower(g.from_email), '@', 2) = ANY(a.domains))
       AND ((g.user_id = p_event.mailbox_user_id AND g.thread_id = p_event.thread_ref)
         OR (g.user_id = ANY(members) AND private.email_subject_key(g.subject) = p_event.subject_key AND g.received_at < p_event.sent_at + interval '30 days'))
       AND NOT private.automated_email(g.from_email, g.subject)
    UNION ALL
    SELECT c.occurred_at FROM public.contact_activities c
     WHERE p_event.email_source = 'contact_activities' AND c.source = 'email_backfill' AND c.activity_type = 'email'
       AND lower(c.metadata->>'direction') = 'in' AND private.bare_email(c.metadata->>'from') = ANY(a.addrs)
       AND c.occurred_at > p_event.sent_at AND c.occurred_at < p_event.sent_at + interval '30 days'
       AND private.email_subject_key(c.subject) = p_event.subject_key
  ) r;
  RETURN result;
END $$;

CREATE FUNCTION private.lender_record_reply(p_event_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ev public.lender_email_response_events; r timestamptz;
BEGIN
  SELECT * INTO ev FROM public.lender_email_response_events WHERE id = p_event_id AND NOT replied FOR UPDATE;
  IF ev.id IS NULL THEN RETURN; END IF;
  r := private.lender_first_reply(ev);
  IF r IS NOT NULL THEN
    UPDATE public.lender_email_response_events SET replied = true, replied_at = r,
      response_hours = round((extract(epoch FROM r - ev.sent_at) / 3600)::numeric, 2) WHERE id = ev.id;
  END IF;
END $$;

-- The deal an email belongs to: the app's email-to-deal link, else the deal name in the
-- subject when that lender is on exactly one such deal.
CREATE FUNCTION private.lender_email_deal(p_company uuid, p_lender uuid, p_message text, p_subject text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE ids uuid[];
BEGIN
  SELECT array_agg(DISTINCT de.deal_id) INTO ids FROM public.deal_emails de JOIN public.deals d ON d.id = de.deal_id
   WHERE de.gmail_message_id = p_message AND d.company_id = p_company;
  IF cardinality(ids) = 1 THEN RETURN ids[1]; END IF;
  IF ids IS NULL THEN
    SELECT array_agg(DISTINCT d.id) INTO ids FROM public.deal_lenders dl JOIN public.deals d ON d.id = dl.deal_id
     WHERE dl.master_lender_id = p_lender AND d.company_id = p_company AND length(btrim(d.company)) >= 4
       AND coalesce(p_subject,'') ~* ('(^|[^[:alnum:]])' || regexp_replace(btrim(d.company), '([.^$*+?()\[\]{}|\\-])', '\\\1', 'g') || '($|[^[:alnum:]])');
    IF cardinality(ids) = 1 THEN RETURN ids[1]; END IF;
  END IF;
  RETURN NULL;
END $$;

-- One stored message: an outbound email creates events; an inbound one records replies.
CREATE FUNCTION private.process_lender_email(
  p_mailbox uuid, p_message text, p_thread text, p_from text, p_to text[], p_subject text,
  p_at timestamptz, p_email_source text, p_source text, p_inbound boolean DEFAULT true
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  co uuid; sender text := private.bare_email(p_from); dom text; team text[]; hit record; new_id uuid; pending record;
  skey text := private.email_subject_key(p_subject);
BEGIN
  IF p_message IS NULL OR p_at IS NULL OR sender IS NULL OR position('@' in sender) = 0 THEN RETURN; END IF;
  IF private.automated_email(sender, p_subject) THEN RETURN; END IF;
  dom := split_part(sender, '@', 2);
  FOR co IN SELECT DISTINCT company_id FROM public.company_members WHERE user_id = p_mailbox LOOP
    SELECT coalesce(array_agg(DISTINCT split_part(lower(pr.email), '@', 2)), '{}') INTO team
      FROM public.company_members cm JOIN public.profiles pr ON pr.user_id = cm.user_id
     WHERE cm.company_id = co AND pr.email LIKE '%@%' AND NOT private.public_mail_domain(split_part(lower(pr.email), '@', 2));
    IF dom = ANY(team) THEN
      FOR hit IN
        SELECT DISTINCT ON (x.lender_id) x.lender_id, x.contact_id, x.addr FROM (
          SELECT c.lender_id, c.id contact_id, t.addr, 0 rank, c.is_primary, c.created_at
            FROM (SELECT private.bare_email(u) addr FROM unnest(coalesce(p_to, '{}')) u) t
            JOIN public.lender_contacts c ON lower(btrim(c.email)) = t.addr
            JOIN public.master_lenders m ON m.id = c.lender_id AND m.company_id = co
           WHERE NOT split_part(t.addr, '@', 2) = ANY(team)
          UNION ALL
          SELECT m.id, NULL, t.addr, 1, false, m.created_at
            FROM (SELECT private.bare_email(u) addr FROM unnest(coalesce(p_to, '{}')) u) t
            JOIN public.master_lenders m ON m.company_id = co AND lower(btrim(m.email)) = t.addr
           WHERE NOT split_part(t.addr, '@', 2) = ANY(team)
        ) x ORDER BY x.lender_id, x.rank, x.is_primary DESC NULLS LAST, x.created_at
      LOOP
        -- The same send seen in another teammate's mailbox counts once.
        CONTINUE WHEN EXISTS (SELECT 1 FROM public.lender_email_response_events e
          WHERE e.company_id = co AND e.master_lender_id = hit.lender_id AND e.sender_email = sender
            AND e.subject_key IS NOT DISTINCT FROM skey AND e.sent_at BETWEEN p_at - interval '2 minutes' AND p_at + interval '2 minutes');
        new_id := NULL;
        INSERT INTO public.lender_email_response_events(company_id, master_lender_id, lender_contact_id, deal_id, sent_at, source,
          email_source, message_ref, thread_ref, mailbox_user_id, sender_email, recipient_email, subject_key)
        VALUES (co, hit.lender_id, hit.contact_id, private.lender_email_deal(co, hit.lender_id, p_message, p_subject), p_at, p_source,
          p_email_source, p_message, p_thread, p_mailbox, sender, hit.addr, skey)
        ON CONFLICT (company_id, master_lender_id, message_ref) DO NOTHING
        RETURNING id INTO new_id;
        IF new_id IS NOT NULL THEN PERFORM private.lender_record_reply(new_id); END IF;
      END LOOP;
    ELSIF p_inbound THEN
      FOR pending IN
        SELECT e.id FROM public.lender_email_response_events e
         WHERE e.company_id = co AND NOT e.replied AND e.sent_at < p_at
           AND ((e.mailbox_user_id = p_mailbox AND e.thread_ref = p_thread) OR (e.subject_key = skey AND p_at < e.sent_at + interval '30 days'))
           AND e.master_lender_id IN (
             SELECT c.lender_id FROM public.lender_contacts c JOIN public.master_lenders m ON m.id = c.lender_id
              WHERE m.company_id = co AND split_part(lower(btrim(c.email)), '@', 2) = dom
             UNION SELECT m.id FROM public.master_lenders m WHERE m.company_id = co AND lower(btrim(m.email)) = sender)
      LOOP PERFORM private.lender_record_reply(pending.id); END LOOP;
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------- deal timing
CREATE FUNCTION private.lender_stage_kind(p_company uuid, p_stage text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE n text;
BEGIN
  SELECT s->>'label' INTO n FROM public.lender_stage_configs c, jsonb_array_elements(c.stages) s
   WHERE c.company_id = p_company AND s->>'id' = p_stage LIMIT 1;
  n := btrim(regexp_replace(lower(coalesce(n, p_stage, '')), '[_-]+', ' ', 'g'));
  IF n = '' OR n ~ '(on deck|on hold|excluded|unresponsive|introduced)' THEN RETURN NULL; END IF;
  IF n ~ '(passed|^pass$|declined|no go)' THEN RETURN 'passed'; END IF;
  IF n = 'not a fit' THEN RETURN 'not-a-fit'; END IF;
  IF n ~ '(info requested|requested info|more info|questions)' THEN RETURN 'requested-info'; END IF;
  IF n ~ 'review' THEN RETURN 'reviewing'; END IF;
  IF n ~ 'term' THEN RETURN 'term-sheet'; END IF;
  IF n ~ '(management call|mgmt call|diligence|closed|funded|approved)' THEN RETURN 'other'; END IF;
  IF n ~ '(inquiry|drl|submitted|outreach)' THEN RETURN 'sent'; END IF;
  RETURN NULL;
END $$;

-- Runs before the row is saved, so stage changes need no second write.
CREATE FUNCTION private.deal_lender_stage_timing() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE kind text; co uuid; changed boolean := false;
BEGIN
  IF current_setting('app.dl_raw_timestamps', true) = 'on' THEN RETURN NEW; END IF; -- historical loads carry no real timing
  IF TG_OP = 'UPDATE' AND NEW.stage IS NOT DISTINCT FROM OLD.stage THEN RETURN NEW; END IF;
  BEGIN
    SELECT company_id INTO co FROM public.deals WHERE id = NEW.deal_id;
    kind := private.lender_stage_kind(co, NEW.stage);
    IF kind = 'sent' THEN
      IF NEW.sent_at IS NULL THEN NEW.sent_at := now(); changed := true; END IF;
    ELSIF kind IS NOT NULL AND TG_OP = 'UPDATE' AND NEW.first_response_at IS NULL
          AND (kind <> 'not-a-fit' OR NEW.sent_at IS NOT NULL) THEN
      NEW.first_response_at := now();
      NEW.first_response_type := CASE WHEN kind = 'not-a-fit' THEN 'passed' ELSE kind END;
      changed := true;
    END IF;
    IF changed AND NEW.timing_source IS NULL THEN NEW.timing_source := 'live'; END IF;
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'lender timing skipped: %', SQLERRM;
  END;
  RETURN NEW;
END $$;

-- Recorded timing is never overwritten, and filling it does not count as an edit of the row.
CREATE FUNCTION private.deal_lender_timing_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.sent_at := coalesce(OLD.sent_at, NEW.sent_at);
  IF OLD.first_response_at IS NOT NULL THEN
    NEW.first_response_at := OLD.first_response_at; NEW.first_response_type := OLD.first_response_type;
  END IF;
  NEW.timing_source := coalesce(OLD.timing_source, NEW.timing_source);
  IF to_jsonb(NEW) - ARRAY['sent_at','first_response_at','first_response_type','timing_source','updated_at']
     = to_jsonb(OLD) - ARRAY['sent_at','first_response_at','first_response_type','timing_source','updated_at'] THEN
    IF (NEW.sent_at, NEW.first_response_at) IS DISTINCT FROM (OLD.sent_at, OLD.first_response_at) THEN
      NEW.updated_at := OLD.updated_at;
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- An email tied to a deal (or its reply) fills the timing when nothing has yet.
CREATE FUNCTION private.lender_email_event_to_deal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE prior_raw text; prior_quiet text; src text;
BEGIN
  IF NEW.deal_id IS NULL THEN RETURN NEW; END IF;
  BEGIN
    src := NEW.source;
    prior_raw := coalesce(current_setting('app.dl_raw_timestamps', true), '');
    prior_quiet := coalesce(current_setting('app.crm_company_merge', true), '');
    PERFORM set_config('app.dl_raw_timestamps', 'on', true); -- leave status dates exactly as they are
    PERFORM set_config('app.crm_company_merge', 'on', true); -- no outbound webhook for a timing fill
    UPDATE public.deal_lenders dl SET
      sent_at = coalesce(dl.sent_at, NEW.sent_at),
      first_response_at = coalesce(dl.first_response_at, NEW.replied_at),
      first_response_type = CASE WHEN dl.first_response_at IS NULL AND NEW.replied_at IS NOT NULL THEN 'other' ELSE dl.first_response_type END,
      timing_source = coalesce(dl.timing_source, src)
     WHERE dl.deal_id = NEW.deal_id AND dl.master_lender_id = NEW.master_lender_id
       AND (dl.sent_at IS NULL OR (dl.first_response_at IS NULL AND NEW.replied_at IS NOT NULL));
    PERFORM set_config('app.dl_raw_timestamps', prior_raw, true);
    PERFORM set_config('app.crm_company_merge', prior_quiet, true);
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'lender deal timing skipped: %', SQLERRM;
  END;
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------- scorecard copies
CREATE FUNCTION public.parse_responsiveness_driver(p_driver text)
RETURNS TABLE(reply_rate_pct numeric, median_reply_hours numeric, unresponsive_deals integer, window_used text)
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT (regexp_match(p_driver, 'replied to ([0-9.]+)%'))[1]::numeric,
         (regexp_match(p_driver, 'median ([0-9]+(\.[0-9]+)?)h'))[1]::numeric,
         CASE WHEN p_driver ~ 'replied to' OR p_driver ~ 'unresponsive on'
              THEN coalesce((regexp_match(p_driver, 'unresponsive on ([0-9]+) deal'))[1]::integer, 0) END,
         (regexp_match(p_driver, '\((last 12 months|all time)\)'))[1]
$$;

CREATE FUNCTION private.copy_lender_score(s public.lender_performance_scores, p_origin text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.lender_performance_score_history(company_id, score_id, lender_id, snapshot_date, computed_at, window_days, dimensions,
    overall_label, version, updated_by, score_updated_at, reply_rate_pct, median_reply_hours, unresponsive_deals, emails_measured, window_used, origin)
  SELECT s.company_id, s.id, s.lender_id, (now() AT TIME ZONE 'America/Chicago')::date, s.computed_at, s.window_days, s.dimensions,
    s.overall_label, s.version, s.updated_by, s.updated_at, p.reply_rate_pct, p.median_reply_hours, p.unresponsive_deals,
    CASE p.window_used WHEN 'last 12 months' THEN m.resp_emails_sent_l12m WHEN 'all time' THEN m.resp_emails_sent END, p.window_used, p_origin
  FROM public.parse_responsiveness_driver(s.dimensions->'responsiveness'->>'driver') p
  LEFT JOIN public.master_lenders m ON m.id = s.lender_id
$$;

CREATE FUNCTION private.copy_lender_score_on_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  BEGIN PERFORM private.copy_lender_score(NEW, 'recompute');
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'scorecard history copy failed: %', SQLERRM;
  END;
  RETURN NULL;
END $$;

-- Current scorecards, or the dated copies on or before p_as_of (today = current).
CREATE FUNCTION public.lender_scorecards(p_as_of date DEFAULT NULL)
RETURNS TABLE(lender_id uuid, lender_name text, computed_at timestamptz, window_days integer, dimensions jsonb, overall_label text,
  version text, updated_at timestamptz, reply_rate_pct numeric, median_reply_hours numeric, unresponsive_deals integer,
  emails_measured integer, window_used text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT s.lender_id, m.name, s.computed_at, s.window_days, s.dimensions, s.overall_label, s.version, s.updated_at,
    p.reply_rate_pct, p.median_reply_hours, p.unresponsive_deals,
    CASE p.window_used WHEN 'last 12 months' THEN m.resp_emails_sent_l12m WHEN 'all time' THEN m.resp_emails_sent END, p.window_used
  FROM public.lender_performance_scores s
  LEFT JOIN public.master_lenders m ON m.id = s.lender_id
  CROSS JOIN LATERAL public.parse_responsiveness_driver(s.dimensions->'responsiveness'->>'driver') p
  WHERE p_as_of IS NULL OR p_as_of >= (now() AT TIME ZONE 'America/Chicago')::date
  UNION ALL
  SELECT h.lender_id, m.name, h.computed_at, h.window_days, h.dimensions, h.overall_label, h.version, h.score_updated_at,
    h.reply_rate_pct, h.median_reply_hours, h.unresponsive_deals, h.emails_measured, h.window_used
  FROM (SELECT DISTINCT ON (x.company_id, x.lender_id) x.* FROM public.lender_performance_score_history x
        WHERE p_as_of < (now() AT TIME ZONE 'America/Chicago')::date AND x.snapshot_date <= p_as_of
        ORDER BY x.company_id, x.lender_id, x.snapshot_date DESC, x.computed_at DESC, x.captured_at DESC) h
  LEFT JOIN public.master_lenders m ON m.id = h.lender_id
$$;

-- ---------------------------------------------------------------- figures
CREATE FUNCTION private.lender_responsiveness_calc(p_company uuid, p_from date, p_to date)
RETURNS TABLE(lenders_emailed integer, emails_sent integer, emails_replied integer, reply_rate_pct numeric,
  avg_reply_rate_pct_per_lender numeric, median_response_hours numeric, avg_response_hours numeric, avg_of_lender_median_hours numeric,
  lenders_unresponsive integer, deals_sent integer, median_days_to_first_response numeric, pct_responded_within_7_days numeric,
  pct_backfilled numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH b AS (SELECT (p_from::timestamp AT TIME ZONE 'America/Chicago') lo, ((p_to + 1)::timestamp AT TIME ZONE 'America/Chicago') hi),
  test AS (SELECT id FROM public.deals WHERE company_id = p_company AND (company IN ('Test-Niki''s Store','Example Deal') OR company ILIKE 'test %')),
  ev AS (SELECT e.* FROM public.lender_email_response_events e, b
          WHERE e.company_id = p_company AND e.sent_at >= b.lo AND e.sent_at < b.hi
            AND (e.deal_id IS NULL OR e.deal_id NOT IN (SELECT id FROM test))),
  per AS (SELECT master_lender_id, count(*) n, count(*) FILTER (WHERE replied) r,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY response_hours) FILTER (WHERE replied) med FROM ev GROUP BY 1),
  sends AS (SELECT dl.sent_at, dl.first_response_at, dl.timing_source FROM public.deal_lenders dl JOIN public.deals d ON d.id = dl.deal_id, b
             WHERE d.company_id = p_company AND dl.sent_at >= b.lo AND dl.sent_at < b.hi AND d.id NOT IN (SELECT id FROM test)),
  e AS (SELECT count(*)::int sent, count(*) FILTER (WHERE replied)::int rep, count(*) FILTER (WHERE source = 'backfill')::int bf,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY response_hours) FILTER (WHERE replied) med,
          avg(response_hours) FILTER (WHERE replied) mean FROM ev),
  l AS (SELECT count(*)::int n, avg(100.0 * r / n) rate, avg(med::numeric) med, count(*) FILTER (WHERE r = 0)::int none FROM per),
  s AS (SELECT count(*)::int n, count(*) FILTER (WHERE timing_source = 'backfill')::int bf,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM first_response_at - sent_at) / 86400)
            FILTER (WHERE first_response_at >= sent_at) med,
          count(*) FILTER (WHERE first_response_at >= sent_at AND first_response_at < sent_at + interval '7 days')::int w7 FROM sends)
  SELECT l.n, e.sent, e.rep,
    round(100.0 * e.rep / nullif(e.sent, 0), 1), round(l.rate, 1), round(e.med::numeric, 2), round(e.mean, 2), round(l.med, 2),
    l.none, s.n, round(s.med::numeric, 2), round(100.0 * s.w7 / nullif(s.n, 0), 1),
    coalesce(round(100.0 * (e.bf + s.bf) / nullif(e.sent + s.n, 0), 1), 0)
  FROM e, l, s
$$;

CREATE FUNCTION public.lender_responsiveness_period(p_company_id uuid, p_from date, p_to date)
RETURNS TABLE(lenders_emailed integer, emails_sent integer, emails_replied integer, reply_rate_pct numeric,
  avg_reply_rate_pct_per_lender numeric, median_response_hours numeric, avg_response_hours numeric, avg_of_lender_median_hours numeric,
  lenders_unresponsive integer, deals_sent integer, median_days_to_first_response numeric, pct_responded_within_7_days numeric,
  pct_backfilled numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_company_member(auth.uid(), p_company_id) THEN
    RAISE EXCEPTION 'Not a member of this workspace' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT * FROM private.lender_responsiveness_calc(p_company_id, p_from, p_to);
END $$;

CREATE FUNCTION private.refresh_lender_responsiveness(p_company uuid, p_from_month date, p_to_month date) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m date := date_trunc('month', p_from_month)::date; n integer := 0;
BEGIN
  WHILE m <= p_to_month LOOP
    INSERT INTO public.lender_responsiveness_monthly AS t (company_id, month, lenders_emailed, emails_sent, emails_replied, reply_rate_pct,
      avg_reply_rate_pct_per_lender, median_response_hours, avg_response_hours, avg_of_lender_median_hours, lenders_unresponsive,
      deals_sent, median_days_to_first_response, pct_responded_within_7_days, pct_backfilled, calculated_at)
    SELECT p_company, m, c.*, now() FROM private.lender_responsiveness_calc(p_company, m, (m + interval '1 month - 1 day')::date) c
    ON CONFLICT (company_id, month) DO UPDATE SET lenders_emailed = EXCLUDED.lenders_emailed, emails_sent = EXCLUDED.emails_sent,
      emails_replied = EXCLUDED.emails_replied, reply_rate_pct = EXCLUDED.reply_rate_pct,
      avg_reply_rate_pct_per_lender = EXCLUDED.avg_reply_rate_pct_per_lender, median_response_hours = EXCLUDED.median_response_hours,
      avg_response_hours = EXCLUDED.avg_response_hours, avg_of_lender_median_hours = EXCLUDED.avg_of_lender_median_hours,
      lenders_unresponsive = EXCLUDED.lenders_unresponsive, deals_sent = EXCLUDED.deals_sent,
      median_days_to_first_response = EXCLUDED.median_days_to_first_response,
      pct_responded_within_7_days = EXCLUDED.pct_responded_within_7_days, pct_backfilled = EXCLUDED.pct_backfilled, calculated_at = now();
    n := n + 1; m := (m + interval '1 month')::date;
  END LOOP;
  RETURN n;
END $$;

-- Daily: the current month and the two before it. Older months stay fixed.
CREATE FUNCTION private.refresh_lender_responsiveness_recent() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; this_month date := date_trunc('month', now() AT TIME ZONE 'America/Chicago')::date;
BEGIN
  FOR r IN SELECT company_id, date_trunc('month', min(sent_at) AT TIME ZONE 'America/Chicago')::date first_month
             FROM public.lender_email_response_events GROUP BY company_id LOOP
    PERFORM private.refresh_lender_responsiveness(r.company_id, greatest(r.first_month, (this_month - interval '2 months')::date), this_month);
  END LOOP;
END $$;

CREATE FUNCTION public.rebuild_lender_responsiveness_monthly(p_company_id uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE first_month date;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_company_admin(auth.uid(), p_company_id) THEN
    RAISE EXCEPTION 'Only a workspace owner or admin can rebuild the monthly figures' USING ERRCODE = '42501';
  END IF;
  SELECT date_trunc('month', min(sent_at) AT TIME ZONE 'America/Chicago')::date INTO first_month
    FROM public.lender_email_response_events WHERE company_id = p_company_id;
  IF first_month IS NULL THEN RETURN 0; END IF;
  RETURN private.refresh_lender_responsiveness(p_company_id, first_month, date_trunc('month', now() AT TIME ZONE 'America/Chicago')::date);
END $$;

-- Funding-source merges carry the history to the kept record.
CREATE FUNCTION private.repoint_lender_responsiveness(p_keep uuid, p_merge uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.lender_email_response_events e SET master_lender_id = p_keep
   WHERE e.master_lender_id = p_merge AND NOT EXISTS (SELECT 1 FROM public.lender_email_response_events k
     WHERE k.company_id = e.company_id AND k.master_lender_id = p_keep AND k.message_ref = e.message_ref);
  UPDATE public.lender_performance_score_history SET lender_id = p_keep, merged_from = coalesce(merged_from, p_merge) WHERE lender_id = p_merge;
$$;

REVOKE ALL ON FUNCTION private.lender_addresses(uuid,uuid), private.lender_first_reply(public.lender_email_response_events),
  private.lender_record_reply(uuid), private.lender_email_deal(uuid,uuid,text,text),
  private.process_lender_email(uuid,text,text,text,text[],text,timestamptz,text,text,boolean), private.lender_stage_kind(uuid,text),
  private.copy_lender_score(public.lender_performance_scores,text), private.lender_responsiveness_calc(uuid,date,date),
  private.refresh_lender_responsiveness(uuid,date,date), private.refresh_lender_responsiveness_recent(),
  private.repoint_lender_responsiveness(uuid,uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lender_responsiveness_period(uuid,date,date), public.rebuild_lender_responsiveness_monthly(uuid),
  public.lender_scorecards(date), public.parse_responsiveness_driver(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lender_responsiveness_period(uuid,date,date), public.rebuild_lender_responsiveness_monthly(uuid),
  public.lender_scorecards(date), public.parse_responsiveness_driver(text) TO authenticated, service_role;

-- ---------------------------------------------------------------- backfill: email events
DO $$
DECLARE m record;
BEGIN
  FOR m IN
    SELECT * FROM (
      SELECT user_id, gmail_message_id id, thread_id, from_email, to_emails::text[] to_emails, subject, received_at at, 'email_cache'::text src
        FROM public.email_cache WHERE provider IS DISTINCT FROM 'demo'
      UNION ALL
      SELECT user_id, gmail_message_id, thread_id, from_email, to_emails::text[], subject, received_at, 'gmail_messages'
        FROM public.gmail_messages WHERE is_demo_seed IS NOT TRUE
      UNION ALL
      SELECT pr.user_id, c.metadata->>'gmail_message_id', NULL, c.metadata->>'from', regexp_split_to_array(c.metadata->>'to', '\s*[;,]\s*'),
             c.subject, c.occurred_at, 'contact_activities'
        FROM public.contact_activities c
        JOIN public.profiles pr ON lower(pr.email) = lower(btrim(c.metadata->>'from'))
       WHERE c.source = 'email_backfill' AND c.activity_type = 'email' AND lower(c.metadata->>'direction') = 'out'
    ) x
    WHERE split_part(private.bare_email(from_email), '@', 2) IN (
            SELECT split_part(lower(pr.email), '@', 2) FROM public.company_members cm JOIN public.profiles pr ON pr.user_id = cm.user_id
             WHERE pr.email LIKE '%@%')
    ORDER BY at, src, id
  LOOP
    PERFORM private.process_lender_email(m.user_id, m.id, m.thread_id, m.from_email, m.to_emails, m.subject, m.at, m.src, 'backfill', false);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- backfill: deal timing
-- Fills only the new columns; row triggers are paused so nothing else on the row changes.
ALTER TABLE public.deal_lenders DISABLE TRIGGER USER;
WITH ev AS (
  SELECT e.deal_lender_id, e.changed_at, e.source, e.company_id, private.lender_stage_kind(e.company_id, e.to_stage) kind
    FROM public.deal_lender_stage_events e
),
bulk AS (  -- one minute stamped across 3+ deals is an import time, not a real date
  SELECT company_id, date_trunc('minute', changed_at) m FROM public.deal_lender_stage_events
   WHERE source LIKE 'seed%' GROUP BY 1, 2 HAVING count(DISTINCT deal_id) >= 3
),
good AS (
  SELECT ev.* FROM ev WHERE kind IS NOT NULL AND NOT (source LIKE 'seed%'
    AND EXISTS (SELECT 1 FROM bulk b WHERE b.company_id = ev.company_id AND b.m = date_trunc('minute', ev.changed_at)))
),
stage_sent AS (SELECT deal_lender_id, min(changed_at) at FROM good WHERE kind = 'sent' GROUP BY 1),
stage_resp AS (
  SELECT DISTINCT ON (g.deal_lender_id) g.deal_lender_id, g.changed_at at, CASE WHEN g.kind = 'not-a-fit' THEN 'passed' ELSE g.kind END kind
    FROM good g LEFT JOIN stage_sent s ON s.deal_lender_id = g.deal_lender_id
   WHERE g.kind <> 'sent' AND (g.kind <> 'not-a-fit' OR s.at IS NOT NULL)
     AND NOT (g.source LIKE 'seed%' AND s.at IS NOT NULL AND abs(extract(epoch FROM g.changed_at - s.at)) < 60)
   ORDER BY g.deal_lender_id, g.changed_at
),
mail AS (
  SELECT dl.id deal_lender_id, min(e.sent_at) sent_at, min(e.replied_at) replied_at
    FROM public.deal_lenders dl JOIN public.lender_email_response_events e
      ON e.deal_id = dl.deal_id AND e.master_lender_id = dl.master_lender_id
   GROUP BY dl.id
),
merged AS (
  SELECT dl.id,
    CASE WHEN r.at < s.at - interval '1 minute' THEN m.sent_at ELSE least(s.at, m.sent_at) END sent_at,
    r.at stage_at, r.kind stage_kind, m.replied_at
  FROM public.deal_lenders dl
  LEFT JOIN stage_sent s ON s.deal_lender_id = dl.id
  LEFT JOIN stage_resp r ON r.deal_lender_id = dl.id
  LEFT JOIN mail m ON m.deal_lender_id = dl.id
),
final AS (
  SELECT id, sent_at, least(stage_at, replied_at) resp_at,
    CASE WHEN least(stage_at, replied_at) IS NULL THEN NULL WHEN stage_at IS NOT DISTINCT FROM least(stage_at, replied_at) THEN stage_kind ELSE 'other' END resp_type
  FROM merged
)
UPDATE public.deal_lenders dl SET sent_at = f.sent_at, first_response_at = f.resp_at, first_response_type = f.resp_type, timing_source = 'backfill'
  FROM final f WHERE f.id = dl.id AND (f.sent_at IS NOT NULL OR f.resp_at IS NOT NULL);
ALTER TABLE public.deal_lenders ENABLE TRIGGER USER;

-- ---------------------------------------------------------------- live triggers
CREATE TRIGGER trg_zz_deal_lenders_response_timing BEFORE INSERT OR UPDATE ON public.deal_lenders
  FOR EACH ROW EXECUTE FUNCTION private.deal_lender_stage_timing();
CREATE TRIGGER zz_deal_lenders_timing_guard BEFORE UPDATE ON public.deal_lenders
  FOR EACH ROW EXECUTE FUNCTION private.deal_lender_timing_guard();
CREATE TRIGGER lender_email_event_to_deal AFTER INSERT OR UPDATE OF replied, deal_id ON public.lender_email_response_events
  FOR EACH ROW EXECUTE FUNCTION private.lender_email_event_to_deal();

-- A mail sync must never fail because of this bookkeeping.
CREATE FUNCTION private.capture_lender_email() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  BEGIN
    IF (TG_TABLE_NAME = 'email_cache' AND to_jsonb(NEW)->>'provider' IS DISTINCT FROM 'demo')
       OR (TG_TABLE_NAME = 'gmail_messages' AND coalesce(to_jsonb(NEW)->>'is_demo_seed', 'false') <> 'true') THEN
      PERFORM private.process_lender_email(NEW.user_id, NEW.gmail_message_id, NEW.thread_id, NEW.from_email, NEW.to_emails::text[],
        NEW.subject, NEW.received_at, TG_TABLE_NAME, CASE WHEN NEW.received_at < TIMESTAMPTZ '2026-12-23T21:00:00Z' THEN 'backfill' ELSE 'live' END);
    END IF;
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'lender email capture skipped: %', SQLERRM;
  END;
  RETURN NULL;
END $$;
CREATE TRIGGER capture_lender_email AFTER INSERT ON public.email_cache FOR EACH ROW EXECUTE FUNCTION private.capture_lender_email();
CREATE TRIGGER capture_lender_email_filled AFTER UPDATE OF to_emails ON public.email_cache FOR EACH ROW
  WHEN (OLD.to_emails IS NULL AND NEW.to_emails IS NOT NULL) EXECUTE FUNCTION private.capture_lender_email();
CREATE TRIGGER capture_lender_email AFTER INSERT ON public.gmail_messages FOR EACH ROW EXECUTE FUNCTION private.capture_lender_email();

CREATE FUNCTION private.lender_email_deal_linked() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  BEGIN
    UPDATE public.lender_email_response_events e SET deal_id = NEW.deal_id
     WHERE e.message_ref = NEW.gmail_message_id AND e.deal_id IS NULL
       AND e.company_id = (SELECT company_id FROM public.deals WHERE id = NEW.deal_id);
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'lender email deal link skipped: %', SQLERRM;
  END;
  RETURN NULL;
END $$;
CREATE TRIGGER lender_email_deal_linked AFTER INSERT ON public.deal_emails FOR EACH ROW EXECUTE FUNCTION private.lender_email_deal_linked();

CREATE TRIGGER lender_performance_scores_copy AFTER INSERT OR UPDATE ON public.lender_performance_scores
  FOR EACH ROW EXECUTE FUNCTION private.copy_lender_score_on_write();

-- ---------------------------------------------------------------- merges
DO $$
DECLARE d text; marker text; patched text;
BEGIN
  d := pg_get_functiondef('public.merge_master_lenders(uuid,uuid[])'::regprocedure);
  marker := 'DELETE FROM public.master_lenders WHERE id = ANY(_merge_ids);';
  patched := replace(d, marker, 'PERFORM private.repoint_lender_responsiveness(_keep_id, x) FROM unnest(_merge_ids) x;' || E'\n  ' || marker);
  IF patched = d THEN RAISE EXCEPTION 'merge_master_lenders was not updated'; END IF;
  EXECUTE patched;
  d := pg_get_functiondef('private.merge_lender_retained_refs(uuid,uuid)'::regprocedure);
  marker := 'UPDATE public.mcp_lender_write_log SET lender_id = p_keep WHERE lender_id = p_merge;';
  patched := replace(d, marker, 'PERFORM private.repoint_lender_responsiveness(p_keep, p_merge);' || E'\n  ' || marker);
  IF patched = d THEN RAISE EXCEPTION 'merge_lender_retained_refs was not updated'; END IF;
  EXECUTE patched;
END $$;

-- ---------------------------------------------------------------- first snapshots and monthly history
SELECT private.copy_lender_score(s, 'initial') FROM public.lender_performance_scores s;
-- Earlier runs already kept by the app, dated by when they were written.
INSERT INTO public.lender_performance_score_history(company_id, lender_id, merged_from, snapshot_date, computed_at, window_days, dimensions,
  overall_label, version, updated_by, score_updated_at, reply_rate_pct, median_reply_hours, unresponsive_deals, emails_measured, window_used, origin, captured_at)
SELECT h.company_id, h.lender_id, h.merged_from, (h.written_at AT TIME ZONE 'America/Chicago')::date, h.computed_at, h.window_days, h.dimensions,
  h.overall_label, h.version, h.written_by, h.written_at, p.reply_rate_pct, p.median_reply_hours, p.unresponsive_deals,
  CASE WHEN p.window_used = 'last 12 months' AND round(100 * m.resp_reply_rate_l12m) = p.reply_rate_pct AND m.resp_median_hours_to_reply = p.median_reply_hours THEN m.resp_emails_sent_l12m
       WHEN p.window_used = 'all time' AND m.resp_median_hours_to_reply = p.median_reply_hours THEN m.resp_emails_sent END,
  p.window_used, 'earlier_history', h.written_at
FROM public.lender_performance_history h
CROSS JOIN LATERAL public.parse_responsiveness_driver(h.dimensions->'responsiveness'->>'driver') p
LEFT JOIN public.master_lenders m ON m.id = h.lender_id;

SELECT private.refresh_lender_responsiveness(company_id, date_trunc('month', min(sent_at) AT TIME ZONE 'America/Chicago')::date,
         date_trunc('month', now() AT TIME ZONE 'America/Chicago')::date)
  FROM public.lender_email_response_events GROUP BY company_id;

SELECT cron.schedule('lender-responsiveness-monthly', '15 9 * * *', 'SELECT private.refresh_lender_responsiveness_recent()');
