DO $$ DECLARE n text; BEGIN FOREACH n IN ARRAY ARRAY['authenticated','anon','service_role'] LOOP IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=n) THEN EXECUTE format('CREATE ROLE %I',n); END IF; END LOOP; END $$;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.user_id',true),'')::uuid$$;
CREATE TABLE company_members(company_id uuid,user_id uuid);
CREATE FUNCTION is_company_member(u uuid,c uuid) RETURNS bool LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM company_members WHERE user_id=u AND company_id=c) $$;
CREATE TABLE admins(user_id uuid);
CREATE FUNCTION is_admin(u uuid) RETURNS bool LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM admins WHERE user_id=u) $$;
CREATE TABLE master_lenders(id uuid PRIMARY KEY, company_id uuid, name text NOT NULL, crm_company_id uuid);
CREATE TABLE lender_audit_logs(id uuid NOT NULL DEFAULT gen_random_uuid(), lender_id uuid NOT NULL REFERENCES master_lenders(id) ON DELETE CASCADE, user_id uuid, user_display_name text, action text NOT NULL, field_changed text, old_value text, new_value text, metadata jsonb, created_at timestamptz NOT NULL DEFAULT now(), source text, change_reason text);
CREATE TABLE lender_duplicate_dismissals(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, dismissal_key text NOT NULL, lender_ids uuid[] NOT NULL, created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(company_id,dismissal_key));
CREATE TABLE deals(id uuid PRIMARY KEY, company_id uuid);
CREATE TABLE lender_history_warning_dismissals(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), deal_id uuid NOT NULL, lender_name text NOT NULL, dismissed_by uuid NOT NULL, dismissed_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE lender_engagements(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, lender_id uuid NOT NULL REFERENCES master_lenders(id) ON DELETE CASCADE, activity_type text NOT NULL, subject text, occurred_at timestamptz NOT NULL, source text NOT NULL, external_ref text, metadata jsonb NOT NULL DEFAULT '{}', logged_by uuid DEFAULT auth.uid(), created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE mcp_lender_write_log(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL DEFAULT auth.uid(), tool text NOT NULL, idempotency_key text, target_table text NOT NULL, target_id uuid, lender_id uuid, action text NOT NULL, before jsonb, after jsonb, created_at timestamptz NOT NULL DEFAULT now());
GRANT USAGE ON SCHEMA public, auth TO authenticated; GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;
ALTER TABLE master_lenders ENABLE ROW LEVEL SECURITY; ALTER TABLE lender_audit_logs ENABLE ROW LEVEL SECURITY; ALTER TABLE lender_duplicate_dismissals ENABLE ROW LEVEL SECURITY; ALTER TABLE lender_history_warning_dismissals ENABLE ROW LEVEL SECURITY; ALTER TABLE lender_engagements ENABLE ROW LEVEL SECURITY; ALTER TABLE mcp_lender_write_log ENABLE ROW LEVEL SECURITY; ALTER TABLE deals ENABLE ROW LEVEL SECURITY;
CREATE POLICY m ON master_lenders FOR ALL TO authenticated USING (is_company_member(auth.uid(),company_id));
CREATE POLICY d ON deals FOR SELECT TO authenticated USING (is_company_member(auth.uid(),company_id));
-- Policies copied from the live database (Dec 2026)
CREATE POLICY a_i ON lender_audit_logs FOR INSERT WITH CHECK (EXISTS (SELECT 1 FROM master_lenders ml JOIN company_members cm ON cm.company_id=ml.company_id WHERE ml.id=lender_audit_logs.lender_id AND cm.user_id=auth.uid()));
CREATE POLICY a_s ON lender_audit_logs FOR SELECT USING (EXISTS (SELECT 1 FROM master_lenders ml JOIN company_members cm ON cm.company_id=ml.company_id WHERE ml.id=lender_audit_logs.lender_id AND cm.user_id=auth.uid()));
CREATE POLICY dd_d ON lender_duplicate_dismissals FOR DELETE TO authenticated USING (is_company_member(auth.uid(),company_id));
CREATE POLICY dd_i ON lender_duplicate_dismissals FOR INSERT TO authenticated WITH CHECK (is_company_member(auth.uid(),company_id) AND created_by=auth.uid());
CREATE POLICY dd_s ON lender_duplicate_dismissals FOR SELECT TO authenticated USING (is_company_member(auth.uid(),company_id));
CREATE POLICY hw_d ON lender_history_warning_dismissals FOR DELETE TO authenticated USING (dismissed_by=auth.uid());
CREATE POLICY hw_i ON lender_history_warning_dismissals FOR INSERT TO authenticated WITH CHECK (dismissed_by=auth.uid());
CREATE POLICY hw_s ON lender_history_warning_dismissals FOR SELECT TO authenticated USING (deal_id IN (SELECT id FROM deals WHERE company_id IN (SELECT company_id FROM company_members WHERE user_id=auth.uid())));
CREATE POLICY e_d ON lender_engagements FOR DELETE TO authenticated USING (logged_by=auth.uid() OR is_admin(auth.uid()));
CREATE POLICY e_i ON lender_engagements FOR INSERT TO authenticated WITH CHECK (logged_by=auth.uid() AND company_id IN (SELECT company_id FROM company_members WHERE user_id=auth.uid()));
CREATE POLICY e_s ON lender_engagements FOR SELECT TO authenticated USING (company_id IN (SELECT company_id FROM company_members WHERE user_id=auth.uid()));
CREATE POLICY e_u ON lender_engagements FOR UPDATE TO authenticated USING (logged_by=auth.uid());
CREATE POLICY w_i ON mcp_lender_write_log FOR INSERT TO authenticated WITH CHECK (user_id=auth.uid());
CREATE POLICY w_s ON mcp_lender_write_log FOR SELECT TO authenticated USING (user_id=auth.uid());
GRANT SELECT ON company_members, admins TO authenticated;
CREATE FUNCTION public.mcp_lender_audit(p_lender_id uuid, p_table text, p_id uuid, p_before jsonb, p_after jsonb, p_source text DEFAULT NULL, p_reason text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SET search_path TO 'public','pg_catalog' AS $f$
DECLARE k text; a jsonb; b jsonb;
BEGIN
 FOR k IN SELECT key FROM jsonb_each(coalesce(p_before,'{}')||coalesce(p_after,'{}')) LOOP
  IF k IN ('updated_at','created_at') THEN CONTINUE; END IF;
  a:=p_before->k; b:=p_after->k;
  IF a IS DISTINCT FROM b THEN
   INSERT INTO public.lender_audit_logs(lender_id,user_id,action,field_changed,old_value,new_value,metadata,source,change_reason)
   VALUES(p_lender_id,auth.uid(),CASE WHEN p_before IS NULL THEN 'created' WHEN p_after IS NULL THEN 'deleted' ELSE 'updated' END,p_table||'.'||k,a::text,b::text,jsonb_build_object('via','mcp','table',p_table,'record_id',p_id),p_source,p_reason);
  END IF;
 END LOOP;
END $f$;
