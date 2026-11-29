import { describe,it,expect,vi,beforeEach } from 'vitest';
vi.mock('@lovable.dev/mcp-js',()=>({defineTool:(t:unknown)=>t}));
vi.mock('../supabase',()=>({requireAuth:()=>null,supabaseForUser:vi.fn(),textResult:(v:unknown)=>v,errorResult:(message:string)=>({isError:true,message})}));
vi.mock('../insightsReports',()=>({reportCompany:async()=> '44556c46-9127-4b12-b14e-d6fee784afcf'}));
import { assertQuickBooksRequest,canOverrideSource,protectCalculatedBindings,assertFormula } from '../../insightsAccess';
import { reportPeriod } from '../../insightsReports';
import { reportDealValue } from '../../reportDealValues';
import { supabaseForUser } from '../supabase';
import draft from '../tools/manage-insights-report-draft';
import override from '../tools/set-insights-metric-override';
import lock from '../tools/set-insights-report-lock';
import refresh from '../tools/refresh-insights-data';
import formula from '../tools/manage-insights-formula';
import page from '../tools/manage-insights-page';
const ctx={} as Parameters<typeof draft.handler>[1];
const rpc=vi.fn();const invoke=vi.fn();
beforeEach(()=>{vi.clearAllMocks();vi.mocked(supabaseForUser).mockReturnValue({rpc,functions:{invoke}} as unknown as ReturnType<typeof supabaseForUser>);});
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
describe('No data impact hold',()=>{
 it('blocks draft save and finalization without calling the database',async()=>{
  const result=await draft.handler({tab:'jt',period:'2026-11',action:'finalize',content:undefined,expected_before:null,mode:'save',confirm:true,revert_change_id:undefined},ctx);
  expect(result).toMatchObject({isError:true});expect(rpc).not.toHaveBeenCalled();
 });
 it('blocks override saves',async()=>{expect(await override.handler({tab:'sw',period:'2026-11',tile_id:'revenue',value:99,reason:'test',expected_before:null,mode:'save',confirm:true,revert_change_id:undefined},ctx)).toMatchObject({isError:true});expect(rpc).not.toHaveBeenCalled();});
 it('blocks lock changes',async()=>{expect(await lock.handler({tab:'jt',period:'2026-11',status:'submitted',expected_before:null,mode:'save',confirm:true,revert_change_id:undefined},ctx)).toMatchObject({isError:true});expect(rpc).not.toHaveBeenCalled();});
 it('blocks provider refresh even when confirmed',async()=>{expect(await refresh.handler({source:'quickbooks',action:'refresh',realm_id:'123',period:'2026-11',confirm:true},ctx)).toMatchObject({isError:true});expect(invoke).not.toHaveBeenCalled();});
 it('blocks formula saves',async()=>{expect(await formula.handler({metric_id:'11111111-1111-4111-8111-111111111111',action:'write',value:null,expected_before:null,mode:'save',confirm:true,revert_change_id:undefined},ctx)).toMatchObject({isError:true});expect(rpc).not.toHaveBeenCalled();});
 it('blocks page saves',async()=>{expect(await page.handler({target:'agenda',key:'2026-11',action:'edit',value:{},expected_before:null,mode:'save',confirm:true,revert_change_id:undefined},ctx)).toMatchObject({isError:true});expect(rpc).not.toHaveBeenCalled();});
});
