-- Master Plan Debt Schedule and per-plan Debt Service override: save rules only. Writes and changes no plan figures.
-- Additive for the published app: every key and value it saves today is still accepted.

-- The Debt Service override is the one firm-level key that may hold a Reach value.
ALTER TABLE public.insights_metric_targets DROP CONSTRAINT insights_metric_targets_scenario_scope;
ALTER TABLE public.insights_metric_targets ADD CONSTRAINT insights_metric_targets_scenario_scope CHECK (
 scenario = 'operating'
 OR metric_key = 'plan:financials:firm:debt-service-override'
 OR (metric_key ~ '^plan:(financials|finserv-financial-metrics|consolidated-debt-pipeline):' AND metric_key !~ '^plan:financials:[a-z]+:ttm-' AND metric_key !~ '^plan:financials:firm:'));

-- Every write path: only entered Debt Schedule rows and the override, one month each, zero or positive.
ALTER TABLE public.insights_metric_targets ADD CONSTRAINT master_plan_debt_schedule_cells CHECK (
 (metric_key NOT LIKE 'plan:financials:debt-schedule:%' AND metric_key <> 'plan:financials:firm:debt-service-override')
 OR (metric_key ~ '^(plan:financials:debt-schedule:((amex-loc|headway|mt-loc|revenued-sbg|sba-loan|jt-note|jm-note|scott-w-note)-(balance|payments)|credit-cards-(balance|expense-payments|additional-payments)|(niki|flor|paz|scott)-backpay-(balance|payments))|plan:financials:firm:debt-service-override)$'
     AND period_month IS NOT NULL AND period_month ~ '^20[2-9][0-9]-(0[1-9]|1[0-2])$'
     AND target_value IS NOT NULL AND target_value >= 0 AND target_value < 'Infinity'::numeric));

CREATE OR REPLACE FUNCTION public.mcp_write_master_plan(p_kind text,p_updates jsonb,p_dry_run boolean DEFAULT true,p_confirm boolean DEFAULT false,p_reason text DEFAULT NULL,p_scenario text DEFAULT 'operating') RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE workspace uuid:='44556c46-9127-4b12-b14e-d6fee784afcf'; item jsonb; k text; p text; v numeric; old_value numeric; label text; existing_id uuid; results jsonb:='[]'::jsonb; changed integer:=0; status text; seen text[]:=ARRAY[]::text[]; sc text:=coalesce(p_scenario,'operating'); store_sc text; wanted text; current_cadence text; pending jsonb:='{}'::jsonb;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.company_members WHERE user_id=auth.uid() AND company_id=workspace) OR lower(coalesce(auth.jwt()->>'email','')) NOT IN ('jturner@5thline.co','jmoffitt@5thline.co','ffustinoni@5thline.co') THEN RAISE EXCEPTION 'Master Plan editor access required' USING ERRCODE='42501'; END IF;
 IF p_dry_run IS NULL OR p_confirm IS NULL OR (NOT p_dry_run AND NOT p_confirm) THEN RAISE EXCEPTION 'Explicit approval is required'; END IF;
 IF p_kind IS NULL OR p_kind NOT IN ('targets','headcount') THEN RAISE EXCEPTION 'Invalid write kind'; END IF;
 IF sc NOT IN ('operating','reach') THEN RAISE EXCEPTION 'Invalid plan scenario'; END IF;
 IF p_kind='headcount' AND sc<>'operating' THEN RAISE EXCEPTION 'Headcount has a single plan; scenarios apply only to Financials and Sales Dashboard'; END IF;
 IF jsonb_typeof(p_updates) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'updates must be an array'; END IF;
 IF jsonb_array_length(p_updates)<1 OR jsonb_array_length(p_updates)>(CASE WHEN p_kind='targets' THEN 2000 ELSE 96 END) THEN RAISE EXCEPTION 'Invalid batch size'; END IF;
 IF length(p_reason)>1000 THEN RAISE EXCEPTION 'Reason is too long'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('master-plan:'||workspace::text,0));
 PERFORM set_config('app.master_plan_reason', coalesce(p_reason,''), true);
 FOR item IN SELECT value FROM jsonb_array_elements(p_updates) LOOP
  -- Brand Awareness cadence change: {metric_key, cadence}. The settings trigger writes the audit record.
  IF p_kind='targets' AND jsonb_typeof(item)='object' AND item ? 'cadence' THEN
   k:=item->>'metric_key'; wanted:=item->>'cadence';
   IF sc<>'operating' THEN RAISE EXCEPTION 'Brand Awareness has a single plan; scenarios apply only to Financials and Sales Dashboard'; END IF;
   IF k IS NULL OR wanted IS NULL OR wanted NOT IN ('monthly','quarterly','semiannual','annual') THEN RAISE EXCEPTION 'Cadence must be monthly, quarterly, semiannual or annual'; END IF;
   IF (k||'|cadence')=ANY(seen) THEN RAISE EXCEPTION 'Duplicate cell in batch'; END IF;
   seen:=array_append(seen,k||'|cadence');
   SELECT cadence INTO current_cadence FROM public.master_plan_row_settings WHERE company_id=workspace AND metric_key=k FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Invalid Master Plan metric key'; END IF;
   pending:=pending||jsonb_build_object(k,wanted);
   IF current_cadence=wanted THEN status:='unchanged';
   ELSE
    changed:=changed+1; status:=CASE WHEN p_dry_run THEN 'would_update' ELSE 'updated' END;
    IF NOT p_dry_run THEN UPDATE public.master_plan_row_settings SET cadence=wanted WHERE company_id=workspace AND metric_key=k; END IF;
   END IF;
   results:=results||jsonb_build_array(jsonb_build_object('cell_key',k,'period','cadence','before',current_cadence,'after',wanted,'status',status));
   CONTINUE;
  END IF;
  IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR NOT (item ? 'value') OR jsonb_typeof(item->'value') NOT IN ('number','null') THEN RAISE EXCEPTION 'Each cell must have a numeric or null value'; END IF;
  v:=(item->>'value')::numeric;
  IF v IS NOT NULL AND v::text IN ('NaN','Infinity','-Infinity') THEN RAISE EXCEPTION 'Finite values required'; END IF;
  k:=CASE WHEN p_kind='targets' THEN item->>'metric_key' ELSE item->>'realm_id' END;
  p:=CASE WHEN p_kind='targets' THEN item->>'period' ELSE item->>'month' END;
  IF k IS NULL OR p IS NULL THEN RAISE EXCEPTION 'Cell key and period required'; END IF;
  IF (k||'|'||p)=ANY(seen) THEN RAISE EXCEPTION 'Duplicate cell in batch'; END IF;
  seen:=array_append(seen,k||'|'||p); existing_id:=NULL; old_value:=NULL;
  IF p_kind='targets' THEN
   -- Half-year and year periods exist only for Brand Awareness rows.
   IF p !~ (CASE WHEN k ~ '^plan:brand-awareness:' THEN '^20[2-9][0-9](-(0[1-9]|1[0-2]|Q[1-4]|H[12]))?$' ELSE '^20[2-9][0-9]-(0[1-9]|1[0-2]|Q[1-4])$' END) THEN RAISE EXCEPTION 'Invalid plan period'; END IF;
   IF k ~ '^plan:financials:debt-schedule:(credit-cards-payments|employee-backpay-balance|employee-backpay-payments|total-debt-balance|total-debt-payments)$' THEN RAISE EXCEPTION 'Calculated Debt Schedule rows cannot be written'; END IF;
   IF k !~ '^plan:financials:(consolidated|finserv|debt|tech):(revenue|gross-margin|gross-margin-pct|total-opex|total-firm-expenses|net-operating-income|margin-pct|cashflow-from-ops|ending-cash-balance|ttm-revenue-per-head|ttm-gross-profit-per-head|ttm-operating-profit-per-head|ttm-operating-cashflow-per-head)$' AND k <> 'plan:financials:consolidated:ttm-avg-headcount' AND k <> 'plan:financials:consolidated:adjusted-free-cash-balance' AND k !~ '^plan:financials:firm:(opex-core|opex-discretionary|debt-service|debt-service-override|partner-comp)$' AND k !~ '^plan:financials:debt-schedule:((amex-loc|headway|mt-loc|revenued-sbg|sba-loan|jt-note|jm-note|scott-w-note)-(balance|payments)|credit-cards-(balance|expense-payments|additional-payments)|(niki|flor|paz|scott)-backpay-(balance|payments))$' AND k !~ '^plan:(finserv-financial-metrics|consolidated-debt-pipeline|sales-dashboard-v2|sales-bd-roi):[a-z][a-z0-9-]{0,99}$' AND k !~ '^plan:brand-awareness:[a-z][a-z0-9-]{0,99}$' THEN RAISE EXCEPTION 'Invalid Master Plan metric key'; END IF;
   IF sc<>'operating' AND NOT (k ~ '^plan:(financials|finserv-financial-metrics|consolidated-debt-pipeline):' AND k !~ '^plan:financials:[a-z]+:ttm-') THEN RAISE EXCEPTION 'Reach plans apply only to Financials and Sales Dashboard rows'; END IF;
   IF k ~ ':cashflow-from-ops$' AND p ~ 'Q' THEN RAISE EXCEPTION 'Cashflow from Ops is entered monthly; quarters are the sum of their months'; END IF;
   IF k ~ ':(ending-cash-balance|adjusted-free-cash-balance)$' AND p ~ 'Q' THEN RAISE EXCEPTION 'Cash balance rows are entered monthly; a quarter shows its last month'; END IF;
   IF k ~ '^plan:financials:firm:' AND p ~ 'Q' THEN RAISE EXCEPTION 'OPEX & Partner Comp rows are entered monthly; quarters are the sum of their months'; END IF;
   IF k ~ '^plan:financials:debt-schedule:' AND p ~ 'Q' THEN RAISE EXCEPTION 'Debt Schedule rows are entered monthly; quarterly values are calculated'; END IF;
   IF (k ~ '^plan:financials:debt-schedule:' OR k = 'plan:financials:firm:debt-service-override') AND v < 0 THEN RAISE EXCEPTION 'Debt Schedule and Debt Service override values must be zero or positive'; END IF;
   -- Firm-level OPEX & Partner Comp rows hold one shared value: always stored as the Operating row, whichever scenario the write came from.
   -- The Debt Service override is the exception: it belongs to the plan it was written for.
   store_sc:=CASE WHEN k ~ '^plan:financials:firm:' AND k <> 'plan:financials:firm:debt-service-override' THEN 'operating' ELSE sc END;
   -- A Brand Awareness value must be in a period matching the row's cadence; clearing is allowed in any period.
   IF k ~ '^plan:brand-awareness:' THEN
    SELECT cadence INTO current_cadence FROM public.master_plan_row_settings WHERE company_id=workspace AND metric_key=k;
    IF NOT FOUND THEN RAISE EXCEPTION 'Invalid Master Plan metric key'; END IF;
    current_cadence:=coalesce(pending->>k,current_cadence);
    IF v IS NOT NULL AND public.master_plan_period_cadence(p) IS DISTINCT FROM current_cadence THEN RAISE EXCEPTION '% is entered %; % is not a % period', k, current_cadence, p, current_cadence; END IF;
   END IF;
   label:=item->>'metric_label'; IF label IS NULL OR length(label)>300 THEN RAISE EXCEPTION 'Metric label required'; END IF;
   SELECT id,target_value INTO existing_id,old_value FROM public.insights_metric_targets WHERE company_id=workspace AND metric_key=k AND period_month=p AND scenario=store_sc FOR UPDATE;
  ELSE
   IF p !~ '^20[2-9][0-9]-(0[1-9]|1[0-2])$' THEN RAISE EXCEPTION 'Headcount requires a monthly period'; END IF;
   IF k NOT IN ('193514877331929','9341451968897660','9130350272677286','123146077561874') THEN RAISE EXCEPTION 'Invalid Headcount entity'; END IF;
   IF v IS NOT NULL AND (v<0 OR v>9999.99 OR v<>round(v,2)) THEN RAISE EXCEPTION 'Headcount must be 0 to 9999.99 with two decimal places'; END IF;
   SELECT id,headcount INTO existing_id,old_value FROM public.monthly_entity_headcount WHERE company_id=workspace AND realm_id=k AND month=(p||'-01')::date FOR UPDATE;
  END IF;
  IF old_value IS NOT DISTINCT FROM v THEN status:='unchanged';
  ELSE
   changed:=changed+1;
   status:=CASE WHEN p_dry_run THEN CASE WHEN v IS NULL THEN 'would_clear' ELSE 'would_update' END ELSE CASE WHEN v IS NULL THEN 'cleared' ELSE 'updated' END END;
   IF NOT p_dry_run THEN
    IF p_kind='targets' THEN
     IF v IS NULL THEN DELETE FROM public.insights_metric_targets WHERE id=existing_id AND company_id=workspace AND scenario=store_sc;
     ELSE INSERT INTO public.insights_metric_targets(company_id,owner_user_id,metric_key,metric_label,period_month,target_value,scenario) VALUES(workspace,auth.uid(),k,label,p,v,store_sc) ON CONFLICT(company_id,metric_key,period_month,scenario) DO UPDATE SET target_value=excluded.target_value,metric_label=excluded.metric_label,updated_at=now(); END IF;
    ELSE
     INSERT INTO public.monthly_entity_headcount(company_id,realm_id,month,headcount,updated_by) VALUES(workspace,k,(p||'-01')::date,v,auth.uid()) ON CONFLICT(company_id,realm_id,month) DO UPDATE SET headcount=excluded.headcount,updated_by=auth.uid(),updated_at=now();
    END IF;
    INSERT INTO public.master_plan_mcp_audit(company_id,user_id,kind,cell_key,period,before_value,after_value,change_reason,scenario) VALUES(workspace,auth.uid(),p_kind,k,p,old_value,v,p_reason,sc);
   END IF;
  END IF;
  results:=results||jsonb_build_array(jsonb_build_object('cell_key',k,'period',p,'before',old_value,'after',v,'status',status));
 END LOOP;
 RETURN jsonb_build_object('scenario',sc,'dry_run',p_dry_run,'updated',CASE WHEN p_dry_run THEN 0 ELSE changed END,'would_update',CASE WHEN p_dry_run THEN changed ELSE 0 END,'unchanged',jsonb_array_length(p_updates)-changed,'cells',results);
END $$;
