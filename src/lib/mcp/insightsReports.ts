import { REPORT_DEAL_IDS, reportDealValue } from '../reportDealValues';
import { readReportTtm } from "../reportTtm";
import type { ToolContext } from "@lovable.dev/mcp-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BA_IDS, DEFAULT_REPORT_LAYOUT, hydrateReport, reportKey, reportPeriod, brandAwarenessValue, reportFinservValue, type ReportKpi } from "../insightsReports";
import { type ResolvedPeriod } from "./dashboardPeriods";
import { loadFinServPipelineSnapshot, FINSERV_QBO_REALM_ID } from "../dashboardTiles/finservTiles";
import { FINSERV_SOURCE_TO_PLAN } from "../reportPlanMapping";
import { isExcludedDealName } from "../../utils/excludedDeals";
export async function reportCompany(sb: SupabaseClient, ctx: ToolContext) {
 const { data, error } = await sb.from("company_members").select("company_id").eq("user_id",ctx.getUserId()).eq("company_id","44556c46-9127-4b12-b14e-d6fee784afcf").maybeSingle();
 if (error) throw new Error(error.message);
 if (!data) throw new Error("Forbidden: 5th Line workspace membership required");
 return data.company_id as string;
}
export async function readReportConfig(sb: SupabaseClient, company: string) {
 const { data,error } = await sb.from("company_settings").select("fpa_dashboard_config").eq("company_id",company).single();
 if (error) throw new Error(error.message);
 return (data.fpa_dashboard_config ?? {}) as Record<string,unknown>;
}
const STAGES: Record<string,string> = { "da-proposals-issued":"proposal-issued", "da-debt-deals-signed":"final-credit-items", "da-terms-issued":"terms-issued", "da-terms-signed":"in-due-diligence", "da-deals-closed":"funded-invoiced" };
async function allRows<T>(query: (from:number,to:number) => PromiseLike<{data: T[]|null;error: {message:string}|null}>) {
 const out:T[]=[];
 for (let start=0; start<100000; start+=1000) { const {data,error}=await query(start,start+999); if(error)throw new Error(error.message); out.push(...(data??[])); if((data??[]).length<1000)return out; }
 throw new Error("Report data exceeds bounded read limit");
}
export async function resolveReportKpi(sb:SupabaseClient, company:string,k:ReportKpi,p:ResolvedPeriod) {
 const id=String(k.templateConfig?.metricSourceId??"");
 let actual:number|string|null = k.actual; let reason:string|undefined; let definition="User-entered actual stored in this report"; let source="company_settings.fpa_dashboard_config";
 let templateDetails: Record<string,unknown> | undefined;
 if(k.template === 'ttm-revenue-per-deal-hour') {
  const ttm=await readReportTtm(sb,company,k.templateConfig??{});
  actual=ttm.value;templateDetails=ttm;source='quickbooks_reports + weekly_time_entries';definition='Current-clock trailing 12-month Income / positive hours on configured pipelines, exactly as this report template currently anchors; independent of selected report period';
  if(ttm.missing_cache)reason='Exact runtime-clock P&L cache missing; connector never syncs QuickBooks';
 } else if(k.template === 'sales-clients') {
  try { const {readSalesClients}=await import('./reportSalesClients');const sales=await readSalesClients(sb,company,k.templateConfig??{},p);actual=sales.current.count;templateDetails=sales;source=sales.data_source;definition=sales.definition; }
  catch(e) { actual=null;reason=String((e as {message?:string})?.message??e); }
 } else if(k.templateConfig?.customMetricId) {
  try { const {resolveReportFormula}=await import('./reportFormulas');actual=await resolveReportFormula(sb,company,String(k.templateConfig.customMetricId),p);source='custom_metrics (read-only source evaluation)';definition='Existing formula AST evaluator; source dependencies are read-only'; }
  catch(e) { actual=null;reason=String((e as {message?:string})?.message??e); }
 } else if(k.template) { actual=null; reason="This template/custom formula resolver is not yet available server-side; stored actual is not used as a calculated value."; definition="Configured template/custom formula; read-only"; }
 else if(id.startsWith("ba-")) {
  if(!BA_IDS.includes(id)) { actual=null;reason="Unmapped metric"; } else {
   const quarters=[...new Set(p.months.map(m=>`${m.slice(0,4)}-Q${Math.ceil(Number(m.slice(5))/3)}`))];
   const {data,error}=await sb.from("metric_manual_inputs").select("month_key,value").eq("company_id",company).eq("metric_key",id).in("month_key",[...p.months,...quarters]);
   if(error)throw new Error(error.message); actual=brandAwarenessValue(id,data??[],p.months,quarters)??0;
  }
  source="metric_manual_inputs";definition="Quarterly workbook cells take precedence over monthly cells; scores average, other metrics sum; missing values display 0";
 } else if(id.startsWith("da-")) {
  const board=id.startsWith("da-deals-on-board-");const stage=STAGES[id.replace(/-(count|dollars)$/,"")];
  if(!board&&!stage){actual=null;reason="Unmapped Debt Advisory source";}else{
   const rows=await allRows<{deal_id:string;changed_by:string|null;pipeline_id:string|null;deals:{id:string;company:string|null;value:number|null;pipeline_id?:string;deal_owner?:string|null}}>((from,to)=>{
    let q=sb.from("deal_stage_history").select("deal_id,changed_by,pipeline_id,deals!inner(id,company,value,pipeline_id,deal_owner)").eq("event_type","stage_enter").gte("changed_at",p.start).lte("changed_at",p.end+"T23:59:59.999Z").order("changed_at").order("id");
    q=board?q.in("to_stage",["ndaneeds-list-sent","NDA/Needs List Sent","NDA / Needs List Sent","NDA/NEEDS LIST SENT","NDA / NEEDS LIST SENT"]):q.eq("pipeline_id","b78ad452-b489-4c89-8a91-789347c05f79").eq("to_stage",stage);
    return q.range(from,to) as unknown as PromiseLike<{data: {deal_id:string;changed_by:string|null;pipeline_id:string|null;deals:{id:string;company:string|null;value:number|null;pipeline_id?:string;deal_owner?:string|null}}[]|null;error:{message:string}|null}>;
   });
   const seen=new Map<string,number>();
   for(const r of rows){const d=r.deals;if(!d||isExcludedDealName(d.company))continue;
    if(board){if(r.pipeline_id&&r.pipeline_id!=="b78ad452-b489-4c89-8a91-789347c05f79")continue;if(r.changed_by==="2e65a4b1-bd94-46ef-87c6-9afe697b3180"||String(d.deal_owner??"").toLowerCase().trim()==="john moffitt")continue;}
    else if(d.pipeline_id!=="b78ad452-b489-4c89-8a91-789347c05f79")continue;
    const key=board?String(d.company??"").toLowerCase().trim()||d.id:r.deal_id;if(!seen.has(key))seen.set(key,Number(d.value)||0);
   }
   actual=id.endsWith("-dollars")?[...seen.values()].reduce((s,v)=>s+v,0):seen.size;
  }
  source="deal_stage_history + deals";definition=board?"NDA entries on Active pipeline in the period, earliest per normalized company, excluding John Moffitt and test deals":"First matching stage entry per deal within period on Active pipeline; sum current deal volume or count; test deals excluded";
 }else if(id==="finserv-utilization") {
  const {data,error}=await sb.from("metric_manual_inputs").select("value").eq("company_id",company).in("metric_key",["util_pct_scott","util_pct_siddhi","util_pct_kris"]).in("month_key",p.months);if(error)throw new Error(error.message);
  const vals=(data??[]).filter(r=>r.value!=null&&Number.isFinite(Number(r.value))).map(r=>Number(r.value));actual=vals.length?vals.reduce((s,v)=>s+v,0)/vals.length:0;
  source="metric_manual_inputs";definition="Mean of available Scott, Siddhi and Kris monthly utilization percentage inputs";
 } else if(id === "finserv-active-client-count" || id === "finserv-total-mrr") {
  const snapshot = await loadFinServPipelineSnapshot(sb,p.end);
  actual=id === "finserv-active-client-count" ? snapshot.totalClients : snapshot.totalMrr;
  source="deals + deal_stage_history";definition="FinServ point-in-time client/MRR snapshot at period end, capped at now; distinct clients by CRM company or normalized name";
 } else if(["finserv-revenue-per-hour","finserv-profit-per-hour","finserv-total-revenue","finserv-gross-profit","finserv-gross-margin","finserv-total-opex","finserv-avg-revenue-per-client"].includes(id)) {
  const {data,error}=await sb.from("qbo_pnl_snapshots").select("period_start,period_end,income_total,gross_profit,operating_expenses,net_operating_income,fetched_at").eq("company_id",company).eq("realm_id",FINSERV_QBO_REALM_ID).eq("accounting_method","Accrual").gte("period_start",p.start).lte("period_end",p.end).order("fetched_at",{ascending:false});if(error)throw new Error(error.message);
  const chosen=p.months.map(m=>{const days=new Date(Date.UTC(Number(m.slice(0,4)),Number(m.slice(5)),0)).getUTCDate();return data?.find(r=>r.period_start===m+"-01"&&r.period_end===`${m}-${days}`);});
  if(chosen.some(r=>!r)){actual=null;reason="Missing cached monthly P&L snapshots; connector does not trigger sync";}
  else{const revenue=chosen.reduce((s,r)=>s+Number(r?.income_total??0),0),gp=chosen.reduce((s,r)=>s+Number(r?.gross_profit??0),0),opex=chosen.reduce((s,r)=>s+Number(r?.operating_expenses??0),0);
   const clients=id==="finserv-avg-revenue-per-client"?(await loadFinServPipelineSnapshot(sb,p.end)).totalClients:0;
   if(id.endsWith("per-hour")) {
    const {data:hours,error:hoursError}=await sb.from("metric_manual_inputs").select("value").eq("company_id",company).eq("metric_key","revenue_per_hour_hours").in("month_key",p.months);if(hoursError)throw new Error(hoursError.message);
    const totalHours=(hours??[]).reduce((sum,r)=>sum+Number(r.value??0),0);
    const profit=chosen.reduce((sum,r)=>sum+Number(r?.net_operating_income??(Number(r?.gross_profit??0)-Number(r?.operating_expenses??0))),0);
    actual=totalHours>0?(id==="finserv-revenue-per-hour"?revenue:profit)/totalHours:0;
   }else actual=reportFinservValue(id,revenue,gp,opex,p.months.length,clients);
  }
  source="qbo_pnl_snapshots + FinServ clients";definition="Accrual P&L monthly sums; margin = gross profit/revenue; average revenue/client = period revenue/month count/end-period clients";
 }else if(REPORT_DEAL_IDS.includes(id)) {
  const rows=await allRows<Record<string,unknown>>((from,to)=>sb.from('deals').select('*').eq('company_id',company).gte('updated_at',p.start).lte('updated_at',p.end+'T23:59:59.999Z').order('id').range(from,to));
  actual=reportDealValue(id,rows.filter(r=>!isExcludedDealName(String(r.company??''))));source='deals';definition='Report scalar reduction of updated-at period-scoped deals; mirrors the live report hook';
 }else if(id){actual=null;reason="Live source is not yet exposed server-side; no stored placeholder returned";definition="Live metric; read-only";source=String(k.templateConfig?.sourceArea??id);}
 let target:number|string=k.target;
 const map=FINSERV_SOURCE_TO_PLAN[id];
 if(map&&!(k.target!==""&&Number.isFinite(Number(k.target))&&Number(k.target)!==0)){
  const keys=(map.dashboards??["finserv-financial-metrics"]).map(d=>`plan:${d}:${map.widget}`);
  const {data,error}=await sb.from("insights_metric_targets").select("metric_key,period_month,target_value").eq("company_id",company).eq("scenario","conservative").in("metric_key",keys).in("period_month",p.months);if(error)throw new Error(error.message);
  const vals=p.months.map(m=>keys.map(key=>data?.find(r=>r.metric_key===key&&r.period_month===m)).find(Boolean)?.target_value).filter(v=>v!=null).map(Number);
  if(vals.length)target=map.agg==="sum"?vals.reduce((s,v)=>s+v,0):vals.reduce((s,v)=>s+v,0)/vals.length;
 }
 return {tile_key:k.id,tile_label:k.label,value:actual,target,stored_actual:k.actual,stored_target:k.target,unit:k.format,definition,data_source:source,calculated:!!(id||k.template||k.templateConfig?.customMetricId),...(templateDetails?{details:templateDetails}:{}),...(reason?{no_data_reason:reason}:{})};
}
export async function getReportTab(sb:SupabaseClient,company:string,tab:string,p:ResolvedPeriod,config:Record<string,unknown>) {
 const period=p.period;
 const slug=reportPeriod(period).slug;const key=`qir:${reportKey(tab)}:${slug}`;
 const saved=(config[key]??{}) as Record<string,unknown>;
 const {data:draft,error:draftError}=await sb.from('insights_report_drafts').select('content,base_content,updated_at,updated_by').eq('company_id',company).eq('report_key',key).maybeSingle();if(draftError)throw new Error(draftError.message);
 const {data:overrides,error:overrideError}=await sb.from('insights_metric_overrides').select('tile_id,value,reason,updated_at').eq('company_id',company).eq('report_key',key);if(overrideError)throw new Error(overrideError.message);
 const state=hydrateReport(tab,period,saved);
 const tiles=[];
 for(const k of [...state.kpis.slice(0,8), ...((state as {narrativeKpis?:ReportKpi[]}).narrativeKpis??[]).slice(0,5)]) {
  const tile=await resolveReportKpi(sb,company,k,p);
  const monthly_values=[];
  if(k.templateConfig?.metricSourceId === 'finserv-avg-revenue-per-client' && p.months.length>1) {
   for(const month of p.months) {
    const days=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).getUTCDate();
    const monthly=await resolveReportKpi(sb,company,k,{period:month,start:month+'-01',end:`${month}-${days}`,months:[month]});
    monthly_values.push({period:month,value:monthly.value,target:monthly.target});
   }
  }
  tiles.push({...tile,live_value:tile.value,override:overrides?.find(o=>o.tile_id===k.id)??null,...(monthly_values.length?{monthly_values}:{})});
 }

 const {data:notes,error:notesError}=await sb.from("qir_section_notes").select("id,section_key,body,updated_at").eq("company_id",company).in("report_key",[reportKey(tab),`qir:${key}`]);if(notesError)throw new Error(notesError.message);
 const sourceKeys = [...new Set(state.kpis.map(k=>String(k.templateConfig?.metricSourceId??'')).filter(id=>BA_IDS.includes(id)))];
 if(tab === 'sw') sourceKeys.push('util_pct_scott','util_pct_siddhi','util_pct_kris','revenue_per_hour_hours');
 const quarters=[...new Set(p.months.map(m=>`${m.slice(0,4)}-Q${Math.ceil(Number(m.slice(5))/3)}`))];
 let sourceCells: { metric_key: string; month_key: string; value: number | null }[] = [];
 if(sourceKeys.length) {
  const {data,error}=await sb.from('metric_manual_inputs').select('metric_key,month_key,value').eq('company_id',company).in('metric_key',sourceKeys).in('month_key',[...p.months,...quarters]);
  if(error)throw new Error(error.message);
  sourceCells=data??[];
 }
 const {data:submission,error:submissionError}=await sb.from("insights_report_submissions").select("status,submitted_at").eq("company_id",company).eq("report_key",reportKey(tab)).eq("period_key",slug).maybeSingle();if(submissionError)throw new Error(submissionError.message);
 return {tab_id:tab,config_key:key,period:p.period,start:p.start,end:p.end,saved:config[key]!==undefined,draft:draft??null,storage_source:"company_settings.fpa_dashboard_config",report:state,tiles,source_cells:sourceCells,section_notes:notes??[],locked:submission?.status==="submitted",layout:config["insights-report-layout"]??DEFAULT_REPORT_LAYOUT,
  limitations:["Absent period reports stay empty; drafts and historical snapshots are explicitly separate, never substituted from another period.","Unsupported live resolvers remain explicitly unavailable, never fabricated values."],raw_report:saved};
}
