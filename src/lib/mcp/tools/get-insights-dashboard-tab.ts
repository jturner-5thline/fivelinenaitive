import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { requireAuth,supabaseForUser,textResult,errorResult } from "../supabase";
import { getReportTab,reportCompany,readReportConfig } from "../insightsReports";
import { resolvePeriod,resolveCustom } from "../dashboardPeriods";
import { reportTabSchema,DEFAULT_REPORT_LAYOUT } from "../../insightsReports";
export default defineTool({name:"get_insights_dashboard_tab",title:"Read Insights report tabs",description:"Read JT/JM/SW or a custom report tab in management-review. For AI Search Readiness Score (ba-ai-search-readiness-score), use tab=jm with view=month, period=2026-11 or view=quarter, period=2026-Q4 (or another requested period). Existing score calculations prefer applicable saved quarterly inputs, otherwise average available monthly inputs; missing inputs display zero, matching the report. Returns saved report content, visible KPI values/targets, sources, definitions, notes and submission locks for a month/quarter. Custom dates read a separate custom-range report; optionally pass report_period to borrow a saved month/quarter widget configuration, with original configuration provenance. Drafts are returned separately, never substituted for saved content. Cached reads only, no sync. Unsupported templates/embedded resolvers explicitly report null; never treat stored placeholders as actuals.",inputSchema:{tab:z.union([reportTabSchema,z.literal("all")]).default("all"),view:z.enum(["month","quarter","custom"]).default("month"),period:z.string().optional(),report_period:z.string().optional(),from:z.string().optional(),to:z.string().optional()},annotations:{readOnlyHint:true,idempotentHint:true,openWorldHint:false},handler:async({tab,view,period,report_period,from,to},ctx)=>{const err=requireAuth(ctx);if(err)return err;try{
const sb=supabaseForUser(ctx);const company=await reportCompany(sb,ctx);const config=await readReportConfig(sb,company);
if(view==="custom"&&(!from||!to))return errorResult("Custom dates require from and to; report_period is optional for borrowing a month/quarter widget configuration");
if(view!=="custom"&&!period)return errorResult("Provide period YYYY-MM or YYYY-QN");
const p=view==="custom"?resolveCustom(from??"",to??""):resolvePeriod(period??"");
if(view!=="custom"&&((view==="quarter")!==p.period.includes("Q")))return errorResult("Period does not match view");
const layout=(config["insights-report-layout"]??DEFAULT_REPORT_LAYOUT) as typeof DEFAULT_REPORT_LAYOUT;
const ids=tab==="all"?layout.tabs.map(t=>t.id):[tab];const results=[];
for(const id of ids){const sourceP=view==="custom"&&report_period?resolvePeriod(report_period):p;const r=await getReportTab(sb,company,id,sourceP,config);if(view==="custom"&&report_period){const {resolveReportKpi}=await import("../insightsReports");r.tiles=[];for(const k of r.report.kpis.slice(0,8))r.tiles.push(await resolveReportKpi(sb,company,k,p));r.start=p.start;r.end=p.end;r.period=p.period;}results.push(r);}
return textResult({dashboard_id:"management-review",tabs:results},{dashboard_id:"management-review"});}catch(e){return errorResult(e instanceof Error?e.message:String(e));}}});
