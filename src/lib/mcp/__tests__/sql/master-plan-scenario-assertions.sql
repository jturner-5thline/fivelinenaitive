-- Isolated test DB only. Run after master-plan-fixture.sql, migrations 0102 and 0137, and master-plan-assertions.sql.
-- While the pre-publish lock is on, Operating/Reach rows cannot be stored.
SET ROLE authenticated;
SELECT set_config('request.user_id','11111111-1111-4111-8111-111111111111',false),set_config('request.email','jturner@5thline.co',false);
DO $$ BEGIN
 BEGIN
  PERFORM mcp_write_master_plan('targets','[{"metric_key":"plan:financials:finserv:revenue","metric_label":"Revenue","period":"2027-03","value":5}]',false,true,NULL,'operating');
  RAISE EXCEPTION 'Locked scenario stored';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF EXISTS(SELECT 1 FROM insights_metric_targets WHERE scenario<>'conservative') THEN RAISE EXCEPTION 'Lock leaked a row'; END IF;
END $$;
RESET ROLE;
-- The follow-up unlock (after the scenario-aware app is published): drop the lock and the old one-plan-per-cell uniqueness.
ALTER TABLE insights_metric_targets DROP CONSTRAINT insights_metric_targets_scenarios_open_after_publish;
ALTER TABLE insights_metric_targets DROP CONSTRAINT insights_metric_targets_company_id_metric_key_period_month_key;
DELETE FROM insights_metric_targets; DELETE FROM master_plan_mcp_audit;
SET ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
 -- Default scenario is Conservative.
 r:=mcp_write_master_plan('targets','[{"metric_key":"plan:financials:finserv:revenue","metric_label":"Revenue","period":"2027-01","value":100}]',false,true);
 IF r->>'scenario'<>'conservative' OR (SELECT scenario FROM insights_metric_targets)<>'conservative' THEN RAISE EXCEPTION 'Default scenario is not conservative'; END IF;
 -- Operating is stored beside it, never over it; a dry run stores nothing.
 r:=mcp_write_master_plan('targets','[{"metric_key":"plan:financials:finserv:revenue","metric_label":"Revenue","period":"2027-01","value":250}]',true,false,NULL,'operating');
 IF (r->>'would_update')::int<>1 OR (r->'cells'->0->>'before') IS NOT NULL OR (SELECT count(*) FROM insights_metric_targets)<>1 THEN RAISE EXCEPTION 'Operating preview read or wrote another scenario'; END IF;
 r:=mcp_write_master_plan('targets','[{"metric_key":"plan:financials:finserv:revenue","metric_label":"Revenue","period":"2027-01","value":250}]',false,true,'op','operating');
 IF r->>'scenario'<>'operating' OR (SELECT target_value FROM insights_metric_targets WHERE scenario='conservative')<>100 OR (SELECT target_value FROM insights_metric_targets WHERE scenario='operating')<>250 OR EXISTS(SELECT 1 FROM insights_metric_targets WHERE scenario='reach') THEN RAISE EXCEPTION 'Scenarios are not stored separately'; END IF;
 IF (SELECT scenario FROM master_plan_mcp_audit WHERE after_value=250)<>'operating' OR (SELECT scenario FROM master_plan_mcp_audit WHERE after_value=100)<>'conservative' THEN RAISE EXCEPTION 'Audit does not record the scenario'; END IF;
 -- Updating and clearing Operating leaves Conservative alone.
 PERFORM mcp_write_master_plan('targets','[{"metric_key":"plan:financials:finserv:revenue","metric_label":"Revenue","period":"2027-01","value":300}]',false,true,NULL,'operating');
 IF (SELECT count(*) FROM insights_metric_targets)<>2 OR (SELECT target_value FROM insights_metric_targets WHERE scenario='operating')<>300 THEN RAISE EXCEPTION 'Operating update duplicated or missed'; END IF;
 PERFORM mcp_write_master_plan('targets','[{"metric_key":"plan:financials:finserv:revenue","metric_label":"Revenue","period":"2027-01","value":null}]',false,true,NULL,'operating');
 IF (SELECT count(*) FROM insights_metric_targets)<>1 OR (SELECT target_value FROM insights_metric_targets)<>100 THEN RAISE EXCEPTION 'Clearing Operating touched Conservative'; END IF;
 -- Sales Dashboard rows take scenarios; single-plan tabs, headcount and unknown scenarios are refused.
 PERFORM mcp_write_master_plan('targets','[{"metric_key":"plan:consolidated-debt-pipeline:deals-signed","metric_label":"Deals Signed","period":"2027-01","value":4}]',false,true,NULL,'reach');
 IF (SELECT scenario FROM insights_metric_targets WHERE metric_key='plan:consolidated-debt-pipeline:deals-signed')<>'reach' THEN RAISE EXCEPTION 'Sales Dashboard reach not stored'; END IF;
 BEGIN PERFORM mcp_write_master_plan('targets','[{"metric_key":"plan:financials:finserv:ttm-revenue-per-head","metric_label":"x","period":"2027-01","value":1}]',false,true,NULL,'operating'); RAISE EXCEPTION 'KPI row took a scenario';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM='KPI row took a scenario' THEN RAISE; END IF; END;
 BEGIN PERFORM mcp_write_master_plan('targets','[{"metric_key":"plan:sales-bd-roi:some-row","metric_label":"x","period":"2027-01","value":1}]',false,true,NULL,'reach'); RAISE EXCEPTION 'ROI row took a scenario';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM='ROI row took a scenario' THEN RAISE; END IF; END;
 BEGIN PERFORM mcp_write_master_plan('headcount','[{"realm_id":"193514877331929","month":"2027-01","value":3}]',false,true,NULL,'operating'); RAISE EXCEPTION 'Headcount took a scenario';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM='Headcount took a scenario' THEN RAISE; END IF; END;
 BEGIN PERFORM mcp_write_master_plan('targets','[{"metric_key":"plan:financials:finserv:revenue","metric_label":"Revenue","period":"2027-01","value":1}]',false,true,NULL,'aggressive'); RAISE EXCEPTION 'Unknown scenario accepted';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM='Unknown scenario accepted' THEN RAISE; END IF; END;
 IF (SELECT count(*) FROM insights_metric_targets)<>2 THEN RAISE EXCEPTION 'A refused write left a row'; END IF;
 -- The table itself refuses a scenario on a single-plan key, whatever writes it.
 BEGIN INSERT INTO insights_metric_targets(company_id,owner_user_id,metric_key,metric_label,period_month,target_value,scenario) VALUES('44556c46-9127-4b12-b14e-d6fee784afcf','11111111-1111-4111-8111-111111111111','plan:sales-bd-roi:some-row','x','2027-01',1,'operating'); RAISE EXCEPTION 'Table took a scenario on a single-plan key';
 EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
RESET ROLE;
SELECT 'Master Plan scenario lock, separation, audit and scope passed' AS result;
