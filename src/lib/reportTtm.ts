import type { SupabaseClient } from '@supabase/supabase-js';
import { isExcludedDealName } from '../utils/excludedDeals';
export function reportTtmWindow(date = new Date()) {
  const end = new Date(date), start = new Date(date);
  start.setMonth(start.getMonth() - 12); start.setHours(0,0,0,0);
  return { start, end };
}
export function reportTtmIncome(report: unknown): number | null {
  if (!report || typeof report !== 'object') return null;
  const rows = (report as { Rows?: { Row?: { type?: string; group?: string; Summary?: { ColData?: { value?: string }[] } }[] } }).Rows?.Row ?? [];
  for(const row of rows) if(row.type === 'Section' && row.group === 'Income') {
    const value = Number.parseFloat(row.Summary?.ColData?.[1]?.value ?? '0');
    return Number.isFinite(value) ? value : null;
  }
  return null;
}
export async function readReportTtm(sb: SupabaseClient, company: string, config: Record<string,unknown>, date = new Date()) {
  const { start,end } = reportTtmWindow(date);
  const from = start.toISOString().slice(0,10), to = end.toISOString().slice(0,10);
  const realm = String(config.revenueRealmId || '193514877331929');
  const names = Array.isArray(config.pipelineNames) && config.pipelineNames.length ? config.pipelineNames.map(String).map(n=>n.trim().toLowerCase()) : ['active pipeline','in development'];
  const {data:cache,error:cacheError}=await sb.from('quickbooks_reports').select('report_data').eq('report_type','profit_and_loss').eq('realm_id',realm).eq('period_start',from).eq('period_end',to).order('synced_at',{ascending:false}).limit(1).maybeSingle();
  if(cacheError)throw new Error(cacheError.message);
  const revenue = reportTtmIncome(cache?.report_data);
  const {data:pipelines,error:pipelineError}=await sb.from('deal_pipelines').select('id,name').eq('company_id',company);
  if(pipelineError)throw new Error(pipelineError.message);
  const ids = new Set((pipelines??[]).filter(p=>names.includes(String(p.name??'').trim().toLowerCase())).map(p=>p.id));
  let hours = 0;
  for(let offset=0;offset<100000;offset+=1000){
    const {data,error}=await sb.from('weekly_time_entries').select('deal_id,hours,deals!inner(company,pipeline_id,company_id)').gte('week_start_date',from).lte('week_start_date',to).order('id').range(offset,offset+999);
    if(error)throw new Error(error.message);
    for(const row of data??[]){ const deal=Array.isArray(row.deals)?row.deals[0]:row.deals; if(!deal || deal.company_id!==company || !ids.has(deal.pipeline_id) || !String(deal.company??'').trim() || isExcludedDealName(deal.company))continue; const h=Number(row.hours);if(Number.isFinite(h)&&h>0)hours+=h; }
    if((data??[]).length<1000)return { revenue,hours,value:revenue!=null&&hours>0?revenue/hours:null,start:from,end:to,anchor:date.toISOString(), missing_cache:revenue===null };
  }
  throw new Error('TTM hour read exceeded bounded limit');
}
