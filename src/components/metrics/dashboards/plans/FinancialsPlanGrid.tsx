import { sheetKeyDown, sheetFocus, sheetDoubleClick, SHEET_TABLE, SHEET_INPUT, SHEET_WRAP, SHEET_HEAD, SHEET_TH, SHEET_TITLE_TH, SHEET_TITLE_TD, SHEET_GROUP_TD } from '@/lib/sheetGrid';
import { Fragment, forwardRef, useImperativeHandle, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, ChevronRight } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useCompany } from '@/hooks/useCompany';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  financialRowsFor, financialSections, financialSectionLabel, financialCalcRowsFor, type FinancialRowPart, FINANCIAL_YEARS,
  financialMetricKey, financialPeriods, formatFinancial, parseFinancialInput,
  FINANCIAL_CALC_ROWS, computeTtmSum, computeYtdSum, YTD_CALC_TITLE, deriveQuarterValue, linkedSourceLabel, readLinkedSource, type FinancialRowDef,
} from './financialsPlan';
import { DEFAULT_PLAN_SCENARIO, scenarioForMetricKey, planScenarioLabel, planSaveErrorMessage, readAllPlanRows, type PlanScenario } from '@/lib/planScenario';

type Mode = 'monthly' | 'quarterly';
type GridRow = FinancialRowDef & { source?: string; calc?: 'ttm' | 'ytd' };
/** Calculated YTD and TTM sums stay below P&L on Financials; KPIs & Metrics contains efficiency rows only. */
const gridRows = (seg: string, part: FinancialRowPart): GridRow[] => part === 'ttm'
  ? financialRowsFor(seg, part)
  : [...financialRowsFor(seg, part), ...financialCalcRowsFor(seg)];
const cellId = (seg: string, row: string, period: string) => `${seg}|${row}|${period}`;

/** Spreadsheet-style editor for the unit plan financials plus the firm-level OPEX & Partner Comp section. */
export interface FinancialsPlanGridHandle { save: () => Promise<boolean>; isDirty: () => boolean }

export const FinancialsPlanGrid = forwardRef<FinancialsPlanGridHandle, { canEdit: boolean; year: number; mode: Mode; part?: FinancialRowPart; scenario?: PlanScenario }>(function FinancialsPlanGrid({ canEdit, year, mode, part = 'base', scenario: scenarioProp = DEFAULT_PLAN_SCENARIO }, ref) {
  // Only the base P&L rows have scenarios; the per-head TTM rows (KPIs & Metrics) are a single plan.
  const scenario: PlanScenario = part === 'base' ? scenarioProp : DEFAULT_PLAN_SCENARIO;
  const { user } = useAuth();
  const { company } = useCompany();
  const [values, setValues] = useState<Record<string, string>>({});
  const [initial, setInitial] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [focused, setFocused] = useState<string | null>(null);
  // Entity sections start collapsed every time the Master Plan opens.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const toggleSeg = (k: string) => setExpanded((e) => { const n = new Set(e); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const inputs = useRef<Map<string, HTMLInputElement>>(new Map());

  const periods = useMemo(() => (mode === 'quarterly' ? FINANCIAL_YEARS.flatMap((y) => financialPeriods(y, 'quarterly')) : financialPeriods(year, mode)), [year, mode]);
  const sections = useMemo(() => financialSections(part), [part]);
  const rowsFlat = useMemo(() => financialSections(part).flatMap((s) => gridRows(s.key, part).map((r) => ({ seg: s.key, row: r }))), [part]);

  // Only the newest load may fill the grid: a slower read for another scenario must never land in this one.
  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    if (!company?.id) return;
    const seq = ++loadSeq.current;
    setLoading(true);
    let data: { metric_key: string; period_month: string | null; target_value: number; scenario: string | null }[];
    try {
      // Paged: three years of four sections is more than one response holds.
      data = await readAllPlanRows((from, to) => supabase
        .from('insights_metric_targets')
        .select('metric_key, period_month, target_value, scenario')
        .eq('company_id', company.id)
        .like('metric_key', 'plan:financials:%')
        // Shared rows (OPEX & Partner Comp) live in the Conservative plan, so every scenario view reads them from there.
        .in('scenario', Array.from(new Set([DEFAULT_PLAN_SCENARIO, scenario])))
        .gte('period_month', `${FINANCIAL_YEARS[0]}-`)
        .lte('period_month', `${FINANCIAL_YEARS[FINANCIAL_YEARS.length - 1]}-~`)
        .order('id')
        .range(from, to));
    } catch (error) { if (seq === loadSeq.current) { setLoading(false); toast.error('Failed to load financials', { description: (error as { message?: string })?.message }); } return; }
    if (seq !== loadSeq.current) return;
    setLoading(false);
    const next: Record<string, string> = {};
    for (const r of data) {
      // Another scenario's cell never lands in the one being edited; shared rows always come from their single stored value.
      if ((r.scenario ?? DEFAULT_PLAN_SCENARIO) !== scenarioForMetricKey(r.metric_key, scenario)) continue;
      const [, , seg, row] = r.metric_key.split(':');
      if (r.period_month) next[cellId(seg, row, r.period_month)] = String(r.target_value);
    }
    setValues(next);
    setInitial(next);
  }, [company?.id, scenario]);
  // A scenario switch never carries another scenario's cells or unsaved edits across.
  useEffect(() => { setValues({}); setInitial({}); }, [scenario]);
  useEffect(() => { load(); }, [load]);

  const errors = useMemo(() => {
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries(values)) {
      try { parseFinancialInput(v); } catch { e[k] = 'Enter a number'; }
    }
    return e;
  }, [values]);
  const dirtyKeys = useMemo(
    () => Array.from(new Set([...Object.keys(values), ...Object.keys(initial)])).filter((k) => (values[k] ?? '').trim() !== (initial[k] ?? '').trim()),
    [values, initial],
  );

  async function save(): Promise<boolean> {
    if (!company?.id || !user?.id) return false;
    if (Object.keys(errors).length) { toast.error('Fix invalid cells before saving'); return false; }
    if (dirtyKeys.length === 0) return true;
    setSaving(true);
    try {
      const upserts: any[] = [];
      const deletes: { key: string; period: string }[] = [];
      for (const k of dirtyKeys) {
        const [seg, row, period] = k.split('|');
        const n = parseFinancialInput(values[k] ?? '');
        const metric_key = financialMetricKey(seg, row);
        if (n === null) deletes.push({ key: metric_key, period });
        else {
          const segLabel = financialSectionLabel(seg);
          const rowLabel = financialRowsFor(seg, part).find((r) => r.key === row)?.label;
          upserts.push({ company_id: company.id, owner_user_id: user.id, metric_key, metric_label: `Financials · ${segLabel} · ${rowLabel}`, period_month: period, target_value: n, scenario: scenarioForMetricKey(metric_key, scenario) });
        }
      }
      if (upserts.length) {
        const { error } = await supabase.from('insights_metric_targets').upsert(upserts, { onConflict: 'company_id,metric_key,period_month,scenario' });
        if (error) throw error;
      }
      for (const d of deletes) {
        const { error } = await supabase.from('insights_metric_targets').delete().eq('company_id', company.id).eq('metric_key', d.key).eq('period_month', d.period).eq('scenario', scenarioForMetricKey(d.key, scenario));
        if (error) throw error;
      }
      toast.success(part === 'base'
        ? `Financials (${planScenarioLabel(scenario)}) saved — ${dirtyKeys.length} cell${dirtyKeys.length === 1 ? '' : 's'}`
        : `Financials saved — ${dirtyKeys.length} cell${dirtyKeys.length === 1 ? '' : 's'} updated`);
      await load();
      return true;
    } catch (e: any) {
      toast.error('Failed to save financials', { description: planSaveErrorMessage(e) });
      return false;
    } finally { setSaving(false); }
  }

  useImperativeHandle(ref, () => ({ save, isDirty: () => dirtyKeys.length > 0 }));

  /** Paste a block copied from Excel (tabs/newlines) starting at this cell. */
  function onPaste(e: React.ClipboardEvent<HTMLInputElement>, r: number, c: number) {
    const text = e.clipboardData.getData('text');
    if (!/[\t\n]/.test(text.trim())) return;
    e.preventDefault();
    const lines = text.replace(/\r/g, '').replace(/\n$/, '').split('\n');
    setValues((v) => {
      const next = { ...v };
      lines.forEach((line, i) => line.split('\t').forEach((cell, j) => {
        const t = rowsFlat[r + i]; const p = periods[c + j];
        if (t && p && !t.row.source && !t.row.linked && !(mode === 'quarterly' && t.row.quarterly)) next[cellId(t.seg, t.row.key, p.key)] = cell.trim();
      }));
      return next;
    });
  }

  const toggle = (active: boolean) => cn('h-8 px-3 text-xs', active ? '' : 'text-muted-foreground');

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3 min-w-0 max-w-full">
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground min-w-0">
          <Button size="sm" variant="ghost" className="h-6 px-2 py-0 text-xs" onClick={() => setExpanded(new Set(sections.map((x) => x.key)))}>Expand all</Button>
          <Button size="sm" variant="ghost" className="h-6 px-2 py-0 text-xs" onClick={() => setExpanded(new Set())}>Collapse all</Button>
          {canEdit && dirtyKeys.length > 0 && (
            <Button size="sm" variant="ghost" className="h-8" onClick={() => setValues(initial)}>Discard</Button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="flex-1 min-h-0 flex items-center justify-center text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /></div>
      ) : (
        <div className={SHEET_WRAP}>
          <table className={SHEET_TABLE}>
            <thead className={SHEET_HEAD}>
              <tr>
                <th className={SHEET_TITLE_TH}>Line item</th>
                {periods.map((p) => <th key={p.key} className={cn(SHEET_TH, 'min-w-24')}>{p.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {sections.map((seg, si) => (
                <Fragment key={seg.key}>
                  <tr className="cursor-pointer" onClick={() => toggleSeg(seg.key)}>
                    <td colSpan={1 + periods.length} className={SHEET_GROUP_TD}>
                      <div>
                        <button type="button" aria-expanded={expanded.has(seg.key)} className="inline-flex items-center gap-1.5 uppercase hover:text-primary/80">
                          <ChevronRight className={cn('h-3.5 w-3.5 transition-transform', expanded.has(seg.key) && 'rotate-90')} />
                          {seg.label}
                        </button>
                        {seg.note && <span className="block pl-5 text-[10px] font-normal normal-case tracking-normal leading-tight text-muted-foreground">{seg.note}</span>}
                      </div>
                    </td>
                  </tr>
                  {expanded.has(seg.key) && gridRows(seg.key, part).map((row, ri) => {
                    const r = sections.slice(0, si).reduce((n, x) => n + gridRows(x.key, part).length, 0) + ri;
                    return (
                      <tr key={row.key} className={cn('hover:bg-muted/20', row.source && 'sheet-ttm-row', row.key === FINANCIAL_CALC_ROWS[0].key && 'sheet-ttm-start')}>
                        <td className={SHEET_TITLE_TD}>
                          <span title={row.calc === 'ytd' ? YTD_CALC_TITLE : undefined} className={row.format === 'percent' ? 'pl-3 text-muted-foreground' : 'font-medium'}>{row.label}</span>
                          {row.linked && (
                            <span title={`${linkedSourceLabel(row.linked)}. Read-only: this row will fill in from the liquidity chart once it is connected.`} className="block text-[10px] font-normal leading-tight text-muted-foreground">{linkedSourceLabel(row.linked)}</span>
                          )}
                        </td>
                        {periods.map((p, c) => {
                          const k = cellId(seg.key, row.key, p.key);
                          const num = (rowKey: string) => (pk: string) => { const v = values[cellId(seg.key, rowKey, pk)]; if (!v?.trim()) return null; try { return parseFinancialInput(v); } catch { return null; } };
                          // Read-only cells: calculated YTD and TTM sums, linked rows, and quarters derived from their months.
                          let calc: { value: number | null; title: string } | null = null;
                          if (row.source && row.calc === 'ytd') calc = { value: computeYtdSum(num(row.source), p.key), title: YTD_CALC_TITLE };
                          else if (row.source) calc = { value: computeTtmSum(num(row.source), p.key), title: 'Calculated: sum of trailing 12 months' };
                          else if (row.linked) {
                            // No source is wired yet, so every cell is blank; a quarter will show its last month.
                            const link = row.linked; const src = (pk: string) => readLinkedSource(link, { scenario, segment: seg.key, period: pk });
                            calc = { value: mode === 'quarterly' ? deriveQuarterValue(row.quarterly ?? 'last-month', src, p.key) : src(p.key), title: linkedSourceLabel(row.linked) };
                          } else if (mode === 'quarterly' && row.quarterly) calc = { value: deriveQuarterValue(row.quarterly, num(row.key), p.key), title: 'Calculated: sum of the 3 months in the quarter' };
                          if (calc) {
                            const shown = calc.value == null ? '—' : formatFinancial(calc.value, row.format);
                            return (
                              <td key={p.key} className="p-0">
                                <input readOnly tabIndex={0} aria-label={`${seg.label} ${row.label} ${p.label}`} title={calc.title} value={shown} data-row={r} data-col={c}
                                  onFocus={sheetFocus} onKeyDown={(e) => { if (e.key.length === 1 || e.key === 'Delete' || e.key === 'Backspace' || e.key === 'F2') { e.preventDefault(); return; } sheetKeyDown(e); }}
                                  className={cn(SHEET_INPUT, 'text-foreground cursor-default', shown.startsWith('-') && 'text-destructive')} />
                              </td>
                            );
                          }
                          const raw = values[k] ?? '';
                          const err = errors[k];
                          let display = raw;
                          if (focused !== k && raw.trim() && !err) display = formatFinancial(parseFinancialInput(raw)!, row.format);
                          const dirty = (raw.trim()) !== (initial[k] ?? '').trim();
                          return (
                            <td key={p.key} className="p-0">
                              <input
                                ref={(el) => { if (el) inputs.current.set(k, el); else inputs.current.delete(k); }}
                                aria-label={`${seg.label} ${row.label} ${p.label}`}
                                value={display}
                                readOnly={!canEdit}
                                inputMode="decimal"
                                placeholder=""
                                title={err}
                                data-row={r}
                                data-col={c}
                                onDoubleClick={sheetDoubleClick}
                                onFocus={(e) => { setFocused(k); sheetFocus(e); }}
                                onBlur={() => setFocused((f) => (f === k ? null : f))}
                                onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))}
                                onKeyDown={(e) => { if (e.key === 'Escape') { setValues((v) => ({ ...v, [k]: initial[k] ?? '' })); return; } if ((e.key === 'Delete' || e.key === 'Backspace') && e.currentTarget.dataset.editing !== '1') { e.preventDefault(); setValues((v) => ({ ...v, [k]: '' })); return; } sheetKeyDown(e); }}
                                onPaste={(e) => onPaste(e, r, c)}
                                className={cn(
                                  SHEET_INPUT,
                                  display.startsWith('-') && 'text-destructive',
                                  dirty && 'bg-primary/10',
                                  err && 'outline outline-1 -outline-offset-1 outline-destructive',
                                )}
                              />
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
});
