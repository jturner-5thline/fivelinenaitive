import { z } from 'zod';
import type { FormulaNode } from './customMetricEngine';

export const reportPeriodSchema = z.string().regex(/^(20\d{2}-(0[1-9]|1[0-2]|Q[1-4])|20\d{2}-\d{2}-\d{2}\.\.20\d{2}-\d{2}-\d{2})$/);
/** Unknown provenance is never eligible for an override. */
export function canOverrideSource(id: string) {
  return ['ba-website-users','ba-seo-clicks','ba-seo-impressions','ba-linkedin-impressions','ba-linkedin-interactions','ba-ai-search-readiness-score','ba-market-awareness-score','finserv-active-client-count','finserv-total-mrr',...['deals-on-board','proposals-issued','debt-deals-signed','terms-issued','terms-signed','deals-closed'].flatMap(k=>[`da-${k}-count`,`da-${k}-dollars`])].includes(id);
}
export function quickBooksSource(id: string) {
  return /(^qb[-_]|^qbo[-_]|quickbooks|revenue|profit|margin|opex|cash|invoice|expense|accounts.receivable|^ar$)/i.test(id) && !/^da-/.test(id);
}
export function protectCalculatedBindings(rows: unknown, before: unknown) {
  if (!Array.isArray(rows)) return;
  for (const k of rows) {
    const old = Array.isArray(before) ? before.find(o => o?.id === k?.id) : undefined;
    if (!old) continue;
    if (old.template || old.templateConfig?.metricSourceId || old.templateConfig?.customMetricId) {
      if (k.actual !== old.actual) throw new Error('Live calculated actuals, including QuickBooks and Harvest figures, are read-only');
      if (JSON.stringify(k.templateConfig ?? {}) !== JSON.stringify(old.templateConfig ?? {}) || k.template !== old.template) {
        throw new Error('Cannot replace a live source binding to bypass QuickBooks/Harvest read-only protection; remove the widget and add a separate widget instead');
      }
    }
  }
}
export function assertFormula(value: unknown): asserts value is FormulaNode {
  let count = 0;
  const walk = (v: unknown, depth: number) => {
    if (++count > 200 || depth > 20 || !v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Invalid or excessively complex formula');
    const n = v as Record<string, unknown>;
    if (n.type === 'number') { z.number().finite().parse(n.value); return; }
    if (n.type === 'source') { z.string().min(1).max(120).parse(n.sourceId); return; }
    if (n.type === 'widget') { z.string().min(1).max(120).parse(n.widgetId); return; }
    if (n.type === 'field') {
      z.enum(['deal','qb_invoice','qb_expense']).parse(n.entity);
      z.string().regex(/^[a-z_]+$/).parse(n.field);
      z.enum(['sum','avg','count','min','max']).parse(n.aggregation); return;
    }
    if (n.type === 'operator') { z.enum(['+','-','*','/']).parse(n.op); walk(n.left,depth+1); walk(n.right,depth+1); return; }
    if (n.type === 'function') {
      z.enum(['ABS','ROUND','FLOOR','CEIL','MIN','MAX','SUM','AVG','COUNT','MEDIAN','IF','COUNTIF','SUMIF','PCT_CHANGE','RATIO','PERCENT_OF','MTD','QTD','YTD','LAST_N_DAYS','DELTA_VS']).parse(n.name);
      if (!Array.isArray(n.args) || n.args.length > 50) throw new Error('Invalid formula arguments');
      n.args.forEach(a => walk(a,depth+1)); return;
    }
    throw new Error('Unknown formula node');
  };
  walk(value,0);
}
/** Defense in depth for every OAuth MCP tool's user-scoped Data API request. */
export function assertQuickBooksRequest(url: string, method: string) {
  const path = decodeURIComponent(new URL(url).pathname);
  if (!['GET','HEAD','OPTIONS'].includes(method.toUpperCase()) && /\/rest\/v1\/(quickbooks_|qbo_|harvest_)/i.test(path)) {
    throw new Error('QuickBooks and Harvest source data is strictly read-only for Claude; writes, overwrites and deletes are forbidden');
  }
  if (/\/functions\/v1\/[^/]*(quickbooks|qbo|harvest)/i.test(path) || /\/rest\/v1\/rpc\/[^/]*(quickbooks|qbo|harvest)/i.test(path)) {
    throw new Error('QuickBooks and Harvest refresh, re-pull and provider operations are disabled for Claude');
  }
}
