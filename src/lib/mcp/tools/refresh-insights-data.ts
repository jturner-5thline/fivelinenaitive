import { defineTool } from '@lovable.dev/mcp-js';
import { z } from 'zod';
import { requireAuth,supabaseForUser,textResult,errorResult } from '../supabase';
import { reportCompany } from '../insightsReports';
export default defineTool({
 name:'refresh_insights_data',title:'Inspect Insights data freshness',
 description:'Read-only freshness status for QuickBooks, Harvest, deals or manual inputs. QuickBooks and Harvest provider refresh/re-pull is permanently DISABLED for Claude: existing naitive source data is authoritative. Refresh requests return an explicit error even if confirmed. This tool never writes to QuickBooks or Harvest, never changes any local figures, never starts an import, and never reports an unexecuted sync as completed. Existing provider sync history/state is returned as-is.',
 inputSchema:{source:z.enum(['quickbooks','harvest','deals','manual_inputs']),action:z.enum(['status','refresh']).default('status'),realm_id:z.string().regex(/^\d{1,30}$/).optional(),period:z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/).optional(),confirm:z.boolean().default(false)},
 annotations:{readOnlyHint:true,idempotentHint:true,openWorldHint:false},handler:async(a,ctx)=>{
  const err=requireAuth(ctx);if(err)return err;
  if(a.action==='refresh')return errorResult('QuickBooks/Harvest refresh and re-pull are disabled: existing naitive source data is the source of truth');
  try {
   const sb=supabaseForUser(ctx),company=await reportCompany(sb,ctx);
   if(a.source==='harvest'){const {data,error}=await sb.from('harvest_sync_state').select('active_run,pending_run,next_page,last_synced_at,last_error,total_entries').eq('company_id',company).maybeSingle();if(error)throw error;return textResult({source:a.source,state:data??null,sync_started:false},{});}
   if(a.source==='quickbooks'){let q=sb.from('quickbooks_sync_history').select('id,realm_id,status,started_at,completed_at').eq('user_id',ctx.getUserId()).order('started_at',{ascending:false}).limit(20);if(a.realm_id)q=q.eq('realm_id',a.realm_id);const {data,error}=await q;if(error)throw error;return textResult({source:a.source,history:data??[],sync_started:false},{});}
   const table=a.source==='deals'?'deals':'metric_manual_inputs';const {data,error}=await sb.from(table).select('updated_at').eq('company_id',company).order('updated_at',{ascending:false}).limit(1);if(error)throw error;
   return textResult({source:a.source,read_at:new Date().toISOString(),latest_update:data?.[0]?.updated_at??null,no_write:true},{});
  }catch(e){return errorResult(String((e as {message?:string})?.message??e));}
 }});
