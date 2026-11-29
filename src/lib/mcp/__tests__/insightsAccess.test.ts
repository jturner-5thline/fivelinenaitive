import { describe,it,expect,vi,beforeEach } from 'vitest';
vi.mock('@lovable.dev/mcp-js',()=>({defineTool:(t:unknown)=>t}));
vi.mock('../supabase',()=>({requireAuth:vi.fn(()=>null),supabaseForUser:vi.fn(),textResult:(v:unknown)=>v,errorResult:(message:string)=>({isError:true,message})}));
vi.mock('../insightsReports',()=>({reportCompany:vi.fn(async()=> '44556c46-9127-4b12-b14e-d6fee784afcf'),readReportConfig:vi.fn()}));
import { assertQuickBooksRequest,canOverrideSource,protectCalculatedBindings,assertFormula } from '../../insightsAccess';
import { reportPeriod } from '../../insightsReports';
import { reportDealValue } from '../../reportDealValues';
import { readReportConfig, reportCompany } from '../insightsReports';
import { assertInsightsSave } from '../insightsSaves';
import { requireAuth, supabaseForUser } from '../supabase';
import draft from '../tools/manage-insights-report-draft';
import override from '../tools/set-insights-metric-override';
import lock from '../tools/set-insights-report-lock';
import refresh from '../tools/refresh-insights-data';
import formula from '../tools/manage-insights-formula';
import page from '../tools/manage-insights-page';
const ctx={} as Parameters<typeof draft.handler>[1];
const rpc=vi.fn();const invoke=vi.fn();
beforeEach(()=>{vi.clearAllMocks();vi.mocked(requireAuth).mockReturnValue(null);vi.mocked(reportCompany).mockResolvedValue('44556c46-9127-4b12-b14e-d6fee784afcf');rpc.mockImplementation(async(name)=>({data:name==='insights_mcp_guard_revision'?'2026-11-29-provider-read-only-v1':{saved:true,change_id:'audit-id'},error:null}));vi.mocked(readReportConfig).mockResolvedValue({'qir:report-3:monthly:november-2026':{kpis:[{id:'revenue',templateConfig:{metricSourceId:'ba-seo-clicks'}}]}});vi.mocked(supabaseForUser).mockReturnValue({rpc,functions:{invoke}} as unknown as ReturnType<typeof supabaseForUser>);});
describe('QuickBooks read-only rule',()=>{
 it.each(['POST','PATCH','DELETE','PUT'])('blocks %s to both accounting table prefixes',method=>{
  expect(()=>assertQuickBooksRequest('https://app.invalid/rest/v1/quickbooks_invoices',method)).toThrow('read-only');
  expect(()=>assertQuickBooksRequest('https://app.invalid/rest/v1/qbo_pnl_snapshots',method)).toThrow('read-only');
 });
 it('allows accounting reads and unrelated operational writes',()=>{
  expect(()=>assertQuickBooksRequest('https://app.invalid/rest/v1/qbo_pnl_snapshots','GET')).not.toThrow();
  expect(()=>assertQuickBooksRequest('https://app.invalid/rest/v1/deals','PATCH')).not.toThrow();
 });
 it('does not permit stripping a protected source to replace its actual',()=>{
  const before=[{id:'revenue',actual:'0',templateConfig:{metricSourceId:'finserv-total-revenue'}}];
  expect(()=>protectCalculatedBindings([{id:'revenue',actual:'100'}],before)).toThrow('read-only');
  expect(()=>protectCalculatedBindings([{id:'revenue',actual:'0'}],before)).toThrow('source binding');
 });
 it.each(['harvest-hours','harvest-revenue-per-hour','finserv-utilization','qb-revenue','qbo-margin'])('rejects protected or potentially provider-derived %s overrides',id=>{expect(canOverrideSource(id)).toBe(false);});
 it('blocks Harvest table writes and all provider pull endpoints',()=>{expect(()=>assertQuickBooksRequest('https://app.invalid/rest/v1/harvest_time_entries','PATCH')).toThrow('read-only');expect(()=>assertQuickBooksRequest('https://app.invalid/functions/v1/harvest-sync','POST')).toThrow('disabled');expect(()=>assertQuickBooksRequest('https://app.invalid/functions/v1/quickbooks-sync','GET')).toThrow('disabled');expect(()=>assertQuickBooksRequest('https://app.invalid/rest/v1/rpc/refresh_qbo_snapshots','POST')).toThrow('disabled');});
 it('only known non-accounting sources qualify; prefixes and labels cannot bypass lineage',()=>{
  expect(canOverrideSource('finserv-total-revenue')).toBe(false);expect(canOverrideSource('qb-total-revenue')).toBe(false);
  expect(canOverrideSource('da-qbo-revenue')).toBe(false);expect(canOverrideSource('ba-invoices')).toBe(false);
  expect(canOverrideSource('ba-seo-clicks')).toBe(true);expect(canOverrideSource('da-terms-issued-count')).toBe(true);
 });
});
describe('Report metadata and formulas',()=>{
 it('preserves custom range boundaries and rejects rollover dates',()=>{
  expect(reportPeriod('2026-10-03..2026-11-15').slug).toBe('custom:2026-10-03..2026-11-15');
  expect(()=>reportPeriod('2026-02-30..2026-03-01')).toThrow();
 });
 it('accepts read-only QuickBooks formula sources, rejects executable/unknown nodes',()=>{
  expect(()=>assertFormula({type:'source',sourceId:'qb-total-revenue'})).not.toThrow();
  expect(()=>assertFormula({type:'execute',code:'write invoices'})).toThrow();
  expect(()=>assertFormula({type:'field',entity:'auth.users',field:'email',aggregation:'count'})).toThrow();
 });
 it('matches report scalar pipeline/closed-deal calculations',()=>{
  const rows=[{status:'active',value:100},{status:'archived',stage:'closed-won',value:200,total_fee:20},{status:'archived',stage:'closed-lost',value:300}];
  expect(reportDealValue('active-pipeline',rows)).toBe(100);expect(reportDealValue('total-fees',rows)).toBe(20);expect(reportDealValue('conversion-funnel',rows)).toBe(50);
 });
});
describe('Guarded live Insights saves',()=>{
 const args={tab:'jt' as const,period:'2026-11',expected_before:null,mode:'save' as const,confirm:true,revert_change_id:undefined};
 const metric='11111111-1111-4111-8111-111111111111';
 it('saves/finalizes drafts through the atomic audited RPC',async()=>{expect(await draft.handler({...args,action:'finalize',content:undefined},ctx)).toMatchObject({saved:true});expect(rpc).toHaveBeenLastCalledWith('mcp_manage_insights_report',expect.objectContaining({_action:'finalize',_dry_run:false,_confirm:true,_expected:null}));});
 it('saves non-provider overrides',async()=>{expect(await override.handler({...args,tab:'sw',tile_id:'revenue',value:99,reason:'manual alternative'},ctx)).toMatchObject({saved:true});expect(rpc).toHaveBeenLastCalledWith('mcp_manage_insights_report',expect.objectContaining({_action:'override',_dry_run:false}));});
 it.each(['qb-total-revenue','harvest-hours','finserv-utilization','unknown'])('rejects %s override before any write RPC',async(source)=>{vi.mocked(readReportConfig).mockResolvedValue({'qir:report-3:monthly:november-2026':{kpis:[{id:'revenue',templateConfig:{metricSourceId:source}}]}});expect(await override.handler({...args,tab:'sw',tile_id:'revenue',value:99,reason:'test'},ctx)).toMatchObject({isError:true});expect(rpc).not.toHaveBeenCalled();});
 it('rejects disguised provider lineage even on revert',async()=>{vi.mocked(readReportConfig).mockResolvedValue({'qir:report-3:monthly:november-2026':{kpis:[{id:'revenue',templateConfig:{metricSourceId:'ba-seo-clicks',sourceArea:'Harvest'}}]}});expect(await override.handler({...args,tab:'sw',tile_id:'revenue',value:null,reason:'',revert_change_id:metric},ctx)).toMatchObject({isError:true});expect(rpc).not.toHaveBeenCalled();});
 it('saves report locks',async()=>{expect(await lock.handler({...args,status:'submitted'},ctx)).toMatchObject({saved:true});expect(rpc).toHaveBeenLastCalledWith('mcp_manage_insights_report',expect.objectContaining({_action:'lock',_dry_run:false}));});
 it('saves formulas that read source data without a provider call',async()=>{expect(await formula.handler({...args,metric_id:metric,action:'write',value:{name:'Source revenue',description:null,formula:{type:'source',sourceId:'qb-total-revenue'},result_type:'currency',format_options:{}}},ctx)).toMatchObject({saved:true});expect(rpc).toHaveBeenLastCalledWith('mcp_manage_insights_formula',expect.objectContaining({_dry_run:false}));expect(invoke).not.toHaveBeenCalled();});
 it('saves Agenda pages',async()=>{expect(await page.handler({...args,target:'agenda',key:'2026-11',action:'edit',value:{}},ctx)).toMatchObject({saved:true});expect(rpc).toHaveBeenLastCalledWith('mcp_write_insights_page',expect.objectContaining({_dry_run:false}));});
 it.each(['quickbooks','harvest'] as const)('blocks %s provider refresh even when confirmed',async(source)=>{expect(await refresh.handler({source,action:'refresh',realm_id:'123',period:'2026-11',confirm:true},ctx)).toMatchObject({isError:true});expect(invoke).not.toHaveBeenCalled();expect(rpc).not.toHaveBeenCalled();});
 it('retains preview without activation or writes',async()=>{await draft.handler({...args,mode:'preview',confirm:false,action:'edit',content:{narrative:'preview'}},ctx);expect(rpc).toHaveBeenCalledTimes(1);expect(rpc).toHaveBeenCalledWith('mcp_manage_insights_report',expect.objectContaining({_dry_run:true}));});
 it('requires explicit confirmation and expected_before',async()=>{await expect(assertInsightsSave(vi.mocked(supabaseForUser)(ctx),{mode:'save',confirm:false,expected_before:null})).rejects.toThrow('confirmation');await expect(assertInsightsSave(vi.mocked(supabaseForUser)(ctx),{mode:'save',confirm:true})).rejects.toThrow('expected_before');expect(rpc).not.toHaveBeenCalled();});
 it('fails closed until database safeguards are deployed',async()=>{rpc.mockResolvedValue({data:null,error:{message:'not installed'}});expect(await lock.handler({...args,status:'draft'},ctx)).toMatchObject({isError:true});expect(rpc).toHaveBeenCalledTimes(1);expect(rpc).toHaveBeenCalledWith('insights_mcp_guard_revision');});
 it('preserves stale/error failures rather than claiming save succeeded',async()=>{rpc.mockImplementation(async(name)=>name==='insights_mcp_guard_revision'?{data:'2026-11-29-provider-read-only-v1',error:null}:{data:null,error:{message:'Data changed since preview'}});expect(await lock.handler({...args,status:'draft'},ctx)).toMatchObject({isError:true,message:expect.stringContaining('Data changed')});});
 it('rejects callers outside the workspace before writes',async()=>{vi.mocked(reportCompany).mockRejectedValueOnce(new Error('Forbidden: 5th Line workspace membership required'));expect(await lock.handler({...args,status:'submitted'},ctx)).toMatchObject({isError:true});expect(rpc).not.toHaveBeenCalled();});
});
