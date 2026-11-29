import type { SupabaseClient } from '@supabase/supabase-js';
import { resolvePeriod, type ResolvedPeriod } from './dashboardPeriods';
import { isExcludedDealName } from '../../utils/excludedDeals';
export async function readSalesClients(sb: SupabaseClient,company: string,cfg: Record<string,unknown>,p: ResolvedPeriod) {
 const label=String(cfg.reportingQuarter??`Q${Math.ceil(Number(p.start.slice(5,7))/3)} ${p.start.slice(0,4)}`);const m=/^Q([1-4]) (20\d{2})$/.exec(label);if(!m)throw new Error('Invalid Sales & Clients reporting quarter');
 const current=resolvePeriod(`${m[2]}-Q${m[1]}`),q=Number(m[1]),prior=resolvePeriod(`${q===1?Number(m[2])-1:m[2]}-Q${q===1?4:q-1}`);
 const {data:pipe,error:pe}=await sb.from('deal_pipelines').select('id,stages').eq('company_id',company).eq('is_default',true).order('position').limit(1).maybeSingle();if(pe)throw pe;
 const stages=Array.isArray(pipe?.stages)?pipe.stages as {id?:string;label?:string}[]:[];const stage=stages.find(s=>s.label?.trim().toLowerCase()===String(cfg.entryStageLabel??'Final Credit Items').toLowerCase());if(!pipe||!stage?.id)throw new Error('Sales & Clients default pipeline entry stage not configured');
 const read=async(range: ResolvedPeriod)=>{
  const seen=new Map<string,{deal_id:string;company:string;value:number;entered_at:string}>();
  for(let offset=0;offset<100000;offset+=1000){const {data,error}=await sb.from('deal_stage_history').select('deal_id,changed_at,deals!inner(company,value)').eq('company_id',company).eq('pipeline_id',pipe.id).eq('to_stage',stage.id).gte('changed_at',range.start+'T00:00:00Z').lte('changed_at',range.end+'T23:59:59.999Z').order('changed_at').order('id').range(offset,offset+999);if(error)throw error;
   for(const row of data??[]){const d=row.deals as unknown as {company:string|null;value:number|null};if(isExcludedDealName(d.company)||seen.has(row.deal_id))continue;seen.set(row.deal_id,{deal_id:row.deal_id,company:d.company??'—',value:Number(d.value??0),entered_at:row.changed_at});}if((data??[]).length<1000)break;if(offset===99000)throw new Error('Sales & Clients exceeds bounded read limit');}
  const rows=[...seen.values()];return {count:rows.length,signed:rows.reduce((s,d)=>s+d.value,0),deals:rows};
 };
 return {period:label,current:await read(current),prior:await read(prior),data_source:'deal_stage_history + deals',definition:'Earliest per-deal entry to configured stage in default pipeline; template uses its configured/report quarter even on monthly reports, exactly as the UI'};
}
