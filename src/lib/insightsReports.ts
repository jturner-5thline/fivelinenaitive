import { z } from "zod";
import { protectCalculatedBindings } from './insightsAccess';

export const REPORT_TABS = [
  { id: "jt", label: "JT", owner: "James Turner", reportKey: "report-1" },
  { id: "jm", label: "JM", owner: "John Moffitt", reportKey: "report-2" },
  { id: "sw", label: "SW", owner: "Scott Williams", reportKey: "report-3" },
] as const;
export const reportTabSchema = z.string().regex(/^(jt|jm|sw|custom-[a-z0-9-]{1,60})$/);
export const reportLayoutSchema = z.object({ tabs: z.array(z.object({
  id: reportTabSchema, label: z.string().min(1).max(80), owner: z.string().max(120).optional(),
  hidden: z.boolean().optional(),
})).max(20) }).strict().refine(v => new Set(v.tabs.map(t => t.id)).size === v.tabs.length, "Duplicate tab IDs");
export type ReportTab = { id: string; label: string; owner?: string; hidden?: boolean };
export const DEFAULT_REPORT_LAYOUT: { tabs: ReportTab[] } = { tabs: REPORT_TABS.map(t => ({ id: t.id, label: t.label, owner: t.owner })) };
export function reportKey(tab: string) { return REPORT_TABS.find(t => t.id === tab)?.reportKey ?? tab; }
const names = ["January","February","March","April","May","June","July","August","September","October","November","December"];
export function reportPeriod(period: string) {
  if (/^20\d{2}-\d{2}-\d{2}\.\.20\d{2}-\d{2}-\d{2}$/.test(period)) {
    const [start,end] = period.split('..');
    if (start > end || [start,end].some(d => Number.isNaN(Date.parse(d)) || new Date(d).toISOString().slice(0,10) !== d)) throw new Error('Invalid custom date range');
    return { period: 'monthly' as const, month: `${names[Number(start.slice(5,7))-1]} ${start.slice(0,4)}`, quarter: `Q${Math.ceil(Number(start.slice(5,7))/3)} ${start.slice(0,4)}`, slug: `custom:${period}` };
  }
  const m = /^(20\d{2})-(0[1-9]|1[0-2]|Q[1-4])$/.exec(period);
  if (!m) throw new Error("Report period must be YYYY-MM or YYYY-QN");
  const year = Number(m[1]); const quarterly = m[2].startsWith("Q");
  const month = quarterly ? (Number(m[2].slice(1)) - 1) * 3 + 1 : Number(m[2]);
  const quarter = `Q${Math.ceil(month / 3)} ${year}`;
  const label = quarterly ? quarter : `${names[month - 1]} ${year}`;
  return { period: quarterly ? "quarterly" as const : "monthly" as const, month: `${names[month - 1]} ${year}`, quarter,
    slug: `${quarterly ? "quarterly" : "monthly"}:${label.replace(/\s+/g,"-").toLowerCase()}` };
}
export type ReportKpi = { id: string; label: string; actual: string; target: string; format: "currency"|"currencyK"|"percent"|"number"; template?: string; templateConfig?: Record<string,unknown>; width?: number };
export const reportKpiSchema = z.object({ id: z.string().min(1).max(100), label: z.string().min(1).max(160), actual: z.string().max(100), target: z.string().max(100), format: z.enum(["currency","currencyK","percent","number"]), template: z.enum(["sales-clients","ttm-revenue-per-deal-hour"]).optional(), templateConfig: z.record(z.unknown()).optional(), width: z.number().int().min(1).max(4).optional() }).strict();
export const reportFields = ["narrative","preparedDate","authors","goalsPriorities","risks","goals","initiatives","initiativeOwnerFilter","coverTitle","coverSubtitle","coverTitlesByPeriod","coverSubtitlesByPeriod","asanaGoalFilters","asanaGoalOverride","asanaGoalExactMatch","narrativeAttachments","kpis","narrativeKpis"] as const;
export function isCalculatedKpi(k: { template?: string; templateConfig?: Record<string, unknown> }) { return !!(k.template || k.templateConfig?.metricSourceId || k.templateConfig?.customMetricId); }
export function assertReportEdit(field: string, value: unknown, before: unknown) {
  if (!reportFields.includes(field as typeof reportFields[number])) throw new Error("Calculated or unsupported field is read-only");
  if (field === "kpis" || field === "narrativeKpis") {
    protectCalculatedBindings(value,before);
    const rows = z.array(reportKpiSchema).max(field === "kpis" ? 8 : 5).parse(value);
    if (new Set(rows.map(k => k.id)).size !== rows.length) throw new Error("Duplicate widget IDs");
    for (const k of rows) {
      const old = Array.isArray(before) ? before.find(x => x.id === k.id) : undefined;
      if (isCalculatedKpi(k) && k.actual !== (old?.actual ?? "0")) throw new Error("Calculated KPI actual is read-only; edit its underlying manual input instead");
    }
  } else if (["narrative","preparedDate","initiativeOwnerFilter","coverTitle","coverSubtitle"].includes(field)) z.string().max(200000).parse(value);
  else if (["authors","goalsPriorities","risks","goals","initiatives","narrativeAttachments"].includes(field)) z.array(z.unknown()).max(500).parse(value);
  else if (field === "asanaGoalExactMatch") z.boolean().parse(value);
  else if (value !== null && (typeof value !== "object" || Array.isArray(value))) throw new Error("Expected an object or null");
}
export const BA_IDS = ["ba-website-users","ba-seo-clicks","ba-seo-impressions","ba-linkedin-impressions","ba-linkedin-interactions","ba-ai-search-readiness-score","ba-market-awareness-score"];
export function brandAwarenessValue(id: string, rows: { month_key: string; value: unknown }[], months: string[], quarters: string[]) {
  const collect = (keys: string[]) => rows.filter(r => keys.includes(r.month_key) && r.value != null && Number.isFinite(Number(r.value))).map(r => Number(r.value));
  const q = collect(quarters); const values = q.length ? q : collect(months);
  if (!values.length) return undefined;
  const sum = values.reduce((s,v) => s+v,0);
  return ["ba-ai-search-readiness-score","ba-market-awareness-score"].includes(id) ? sum / values.length : sum;
}
export function reportFinservValue(id: string, revenue: number, grossProfit: number, opex: number, months: number, clients: number) {
  if (id === "finserv-total-revenue") return revenue;
  if (id === "finserv-gross-profit") return grossProfit;
  if (id === "finserv-gross-margin") return revenue > 0 ? grossProfit / revenue * 100 : 0;
  if (id === "finserv-total-opex") return opex;
  return clients > 0 ? (revenue / Math.max(months,1)) / clients : 0;
}
export const JM_DEFAULTS = [
  ["ba-ai-search-readiness-score","AI Search Readiness Score","number"], ["ba-linkedin-impressions","LinkedIn Impressions","number"], ["ba-linkedin-interactions","LinkedIn Interactions","number"], ["ba-website-users","Website Users","number"], ["ba-seo-impressions","SEO Impressions","number"], ["ba-seo-clicks","SEO Clicks","number"],
] as const;
export const SW_DEFAULTS = [["finserv-total-revenue","Revenue","currency"],["finserv-gross-margin","Gross Margin %","percent"],["finserv-gross-profit","Gross Profit $","currency"],["finserv-utilization","Utilization Rate","percent"],["finserv-total-opex","Total OPEX","currency"],["finserv-avg-revenue-per-client","Avg. Revenue / Client","currency"]] as const;
export function hydrateReport(tab: string, period: string, saved: Record<string,unknown> = {}) {
  const p = reportPeriod(period); const t = REPORT_TABS.find(t => t.id === tab);
  const state = { period:p.period, quarter:p.quarter, month:p.month, preparedDate:"04/28/2026", authors:[t?.owner ?? ""], narrative:"", goals:[], initiatives:[], risks:[], goalsPriorities:[], kpis:[] as ReportKpi[], ...saved };
  const eligible = (tab === "jm" && (p.period === "monthly" ? period >= "2026-08" : period >= "2026-Q3")) || (tab === "sw" && (p.period === "monthly" ? period >= "2026-09" : period >= "2026-Q3"));
  const flag = tab === "jm" ? "jmDefaultKpisApplied" : "swDefaultKpisApplied";
  if (eligible && !saved[flag]) {
    const ids = new Set(state.kpis.map(k => k.templateConfig?.metricSourceId));
    const defs = tab === "jm" ? JM_DEFAULTS : SW_DEFAULTS;
    state.kpis = [...state.kpis, ...defs.filter(d => !ids.has(d[0])).map(([id,label,format]) => ({ id:`${tab}-default-${id}`,label,format,actual:"0",target:"0",templateConfig:{ metricSourceId:id,customMetricId:null,sourceArea:tab === "jm" ? "Brand Awareness" : "FinServ Financial Metrics" } }))].slice(0,8);
  }
  return state;
}
