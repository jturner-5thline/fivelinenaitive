import type { SupabaseClient } from '@supabase/supabase-js';
export function reportDraftTarget(key: string) {
 const match=/^qir:(report-[123]|custom-[a-z0-9-]+):(.+)$/.exec(key);
 if(!match)return null;
 return {tab:({'report-1':'jt','report-2':'jm','report-3':'sw'} as Record<string,string>)[match[1]]??match[1],period:match[2]};
}
export async function persistInsightsDraft(sb: SupabaseClient,company: string,key: string,content: unknown,expected: unknown) {
 const target=reportDraftTarget(key);if(!target)throw new Error('Not a report draft target');
 const {data,error}=await sb.rpc('mcp_manage_insights_report',{_company_id:company,_tab:target.tab,_period:target.period,_action:'draft',_value:content,_expected:expected??null,_dry_run:false,_confirm:true,_tile:null,_revert_id:null});
 if(error)throw new Error(error.message);return data;
}
export async function finalizeInsightsDraft(sb: SupabaseClient,company: string,key: string,expected: unknown) {
 const target=reportDraftTarget(key);if(!target)throw new Error('Not a report draft target');
 const {error}=await sb.rpc('mcp_manage_insights_report',{_company_id:company,_tab:target.tab,_period:target.period,_action:'finalize',_value:null,_expected:expected,_dry_run:false,_confirm:true,_tile:null,_revert_id:null});if(error)throw new Error(error.message);
}
