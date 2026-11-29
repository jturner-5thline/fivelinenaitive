import type { SupabaseClient } from '@supabase/supabase-js';
import { evaluateFormula, type FormulaNode } from '../customMetricEngine';
import { assertFormula } from '../insightsAccess';
import type { ResolvedPeriod } from './dashboardPeriods';
import { resolveReportKpi } from './insightsReports';
import { isExcludedDealName } from '../../utils/excludedDeals';
export async function resolveReportFormula(sb: SupabaseClient,company: string,id: string,p: ResolvedPeriod,seen=new Set<string>()): Promise<number> {
 if(seen.has(id)||seen.size>=20)throw new Error('Circular or excessively deep formula dependency');seen.add(id);
 try {
  const {data,error}=await sb.from('custom_metrics').select('formula').eq('id',id).maybeSingle();if(error)throw error;if(!data)throw new Error('Formula not accessible');assertFormula(data.formula);
  const sources: Record<string,number>={},widgets: Record<string,number>={},fields=new Map<string,number>();
  const walk=async(n: FormulaNode): Promise<void>=>{
   if(n.type==='source') {const tile=await resolveReportKpi(sb,company,{id:n.sourceId,label:n.sourceId,actual:'0',target:'0',format:'number',templateConfig:{metricSourceId:n.sourceId}},p);if(typeof tile.value!=='number')throw new Error(`Formula source unavailable: ${n.sourceId}; ${tile.no_data_reason??''}`);sources[n.sourceId]=tile.value;}
   else if(n.type==='widget'){
    const {readReportConfig}=await import('./insightsReports');const {reportPeriod}=await import('../insightsReports');const cfg=await readReportConfig(sb,company);const matches=Object.entries(cfg).filter(([key])=>key.startsWith('qir:')&&key.endsWith(':'+reportPeriod(p.period).slug)).flatMap(([,r])=>{const report=r as {kpis?:import('../insightsReports').ReportKpi[];narrativeKpis?:import('../insightsReports').ReportKpi[]};return [...(report.kpis??[]),...(report.narrativeKpis??[])].filter(k=>k.id===n.widgetId);});
    if(matches.length!==1)throw new Error('Formula widget reference missing or ambiguous');const k=matches[0];
    if(k.templateConfig?.customMetricId)widgets[n.widgetId]=await resolveReportFormula(sb,company,String(k.templateConfig.customMetricId),p,seen);
    else{const resolved=await resolveReportKpi(sb,company,k,p);const v=Number(resolved.value);if(resolved.value===null||!Number.isFinite(v))throw new Error('Formula widget value unavailable');widgets[n.widgetId]=v;}
   }
   else if(n.type==='operator'){await walk(n.left);await walk(n.right);}
   else if(n.type==='function'){for(const a of n.args)await walk(a);}
   else if(n.type==='field'){
    if(n.entity!=='deal')throw new Error(`Formula field ${n.entity}.${n.field} lacks a shared canonical report resolver; read-only accounting datasets remain available through query_insights_dataset`);
    if(!['value','fee_amount','fee_percentage','origination_fee','id','stage','status','close_date'].includes(n.field))throw new Error('Unsupported formula deal field');
    let q=sb.from('deals').select('*').eq('company_id',company).gte('updated_at',p.start).lte('updated_at',p.end+'T23:59:59.999Z');
    if(n.filter){if(!['stage','status','pipeline_id','deal_owner'].includes(n.filter.field)||n.filter.op!=='eq')throw new Error('Unsupported formula field filter');q=q.eq(n.filter.field,n.filter.value);}
    const rows: Record<string,unknown>[]=[];for(let offset=0;offset<100000;offset+=1000){const {data:r,error:e}=await q.order('id').range(offset,offset+999);if(e)throw e;rows.push(...(r??[]));if((r??[]).length<1000)break;if(offset===99000)throw new Error('Formula field exceeds bounded read limit');}
    const eligible=rows.filter(r=>!isExcludedDealName(String(r.company??'')));const vals=eligible.map(r=>Number(r[n.field])).filter(Number.isFinite);
    const sum=vals.reduce((s,v)=>s+v,0);const value=n.aggregation==='count'?eligible.length:n.aggregation==='sum'?sum:n.aggregation==='avg'?vals.length?sum/vals.length:0:n.aggregation==='min'?vals.length?Math.min(...vals):0:vals.length?Math.max(...vals):0;
    fields.set(JSON.stringify({entity:n.entity,field:n.field,aggregation:n.aggregation,filter:n.filter}),value);
   }
  };
  await walk(data.formula);const value=evaluateFormula(data.formula,{sources,widgets,resolveField:(entity,field,aggregation,filter)=>fields.get(JSON.stringify({entity,field,aggregation,filter}))??0});if(!Number.isFinite(value))throw new Error('Formula produced a non-finite value');return value;
 }finally{seen.delete(id);}
}
