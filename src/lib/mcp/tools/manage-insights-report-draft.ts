import { defineTool } from '@lovable.dev/mcp-js';
import { z } from 'zod';
import { requireAuth,supabaseForUser,textResult,errorResult } from '../supabase';
import { reportCompany } from '../insightsReports';
import { reportTabSchema,reportPeriod,reportKey } from '../../insightsReports';
import { reportPeriodSchema } from '../../insightsAccess';
export default defineTool({
 name:'manage_insights_report_draft',title:'Read, edit, finalize or discard report drafts',
 description:'READ/PREVIEW ONLY in this revision. Live saves are disabled under James’s no-data-impact instruction; do not claim they succeeded. Separate persistent JT/JM/SW/custom-date draft, never the saved report. Read returns draft content and base saved content. Edit replaces the complete draft with expected_before; finalize saves it atomically only if its base saved report has not changed; discard removes only the draft. Preview default and explicit confirmation required for mutations. Caller must be James for OAuth writes; all actions preserve workspace permissions and submission locks. Monthly/quarterly/custom period YYYY-MM, YYYY-QN or YYYY-MM-DD..YYYY-MM-DD.',
 inputSchema:{tab:reportTabSchema,period:reportPeriodSchema,action:z.enum(['read','edit','finalize','discard']).default('read'),content:z.record(z.unknown()).optional(),expected_before:z.unknown().optional(),mode:z.enum(['preview','save']).default('preview'),confirm:z.boolean().default(false),revert_change_id:z.string().uuid().optional()},
 annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false},handler:async(a,ctx)=>{
  const err=requireAuth(ctx);if(err)return err;
  try{const sb=supabaseForUser(ctx),company=await reportCompany(sb,ctx),period=reportPeriod(a.period).slug;
   if(a.action==='read'){const {data,error}=await sb.from('insights_report_drafts').select('*').eq('company_id',company).eq('report_key',`qir:${reportKey(a.tab)}:${period}`).maybeSingle();if(error)throw error;return textResult({draft:data??null,saved_report_changed:undefined},{});}
   if(a.mode==='save')return errorResult('Live draft writes are disabled: James requested no data impact; only read and preview are available');
   const {data,error}=await sb.rpc('mcp_manage_insights_report',{_company_id:company,_tab:a.tab,_period:period,_action:a.action==='edit'?'draft':a.action,_value:a.content??null,_expected:a.expected_before??null,_dry_run:a.mode==='preview',_confirm:a.confirm,_tile:null,_revert_id:a.revert_change_id??null});if(error)throw error;return textResult(data,{});
  }catch(e){return errorResult(e instanceof Error?e.message:String((e as {message?:string})?.message??e));}
 }});
