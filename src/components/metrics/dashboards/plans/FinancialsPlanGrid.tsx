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
  financialRowsFor, financialSections, financialCalcRowsFor, type FinancialRowPart, FINANCIAL_YEARS,
  financialMetricKey, financialPeriods, formatFinancial, parseFinancialInput,
  FINANCIAL_CALC_ROWS, FINANCIAL_FIRM_SECTION, computeTtmSum, computeYtdSum, YTD_CALC_TITLE, deriveQuarterValue, linkedSourceLabel, liveLink, quarterRuleText, readLinkedSource, type FinancialRowDef,
} from './financialsPlan';
import {
  DEBT_GROUPS, DEBT_SCHEDULE_SECTION, DEBT_SERVICE_CALC_TEXT, DEBT_SERVICE_OVERRIDE_ROW, DEBT_TOTAL_ROWS, NON_NEGATIVE_MESSAGE,
  calculatedDebtService, debtCalcText, debtPeriodValue, debtQuarterRule, financialsCellLabel, resolveDebtService, type DebtGet, type DebtRow,
} from './debtSchedule';
import { DEFAULT_PLAN_SCENARIO, scenarioForMetricKey, planScenarioLabel, planSaveErrorMessage, readAllPlanRows, type PlanScenario } from '@/lib/planScenario';
import { HEADCOUNT_COMPANY_ID } from '@/lib/monthlyHeadcount';

type Mode = 'monthly' | 'quarterly';
type GridRow = FinancialRowDef & { source?: string; calc?: 'ttm' | 'ytd'; debt?: DebtRow; debtService?: boolean };
type FlatRow = { seg: string; sectionLabel: string; row: GridRow };
/** Calculated YTD and TTM sums stay below P&L on Financials; KPIs & Metrics contains efficiency rows only. */
const gridRows = (seg: string, part: FinancialRowPart): GridRow[] => part === 'ttm'
  ? financialRowsFor(seg, part)
  : [...financialRowsFor(seg, part), ...financialCalcRowsFor(seg)];
const cellId = (seg: string, row: string, period: string) => `${seg}|${row}|${period}`;
const debtGroupId = (group: string) => `${DEBT_SCHEDULE_SECTION.key}/${group}`;
const debtFlatRow = (r: DebtRow): FlatRow => ({
  seg: DEBT_SCHEDULE_SECTION.key, sectionLabel: DEBT_SCHEDULE_SECTION.label,
  row: { key: r.key, label: r.label, format: 'currency', quarterly: debtQuarterRule(r), debt: r },
});

/** Spreadsheet-style editor for the unit plan financials plus the firm-level OPEX & Partner Comp and Debt Schedule sections. */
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
  /** Whether the focused Debt Service cell has been edited: until then it shows the current figure. */
  const [typed, setTyped] = useState(false);
  // Entity sections start collapsed every time the Master Plan opens.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const toggleSeg = (k: string) => setExpanded((e) => { const n = new Set(e); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const inputs = useRef<Map<string, HTMLInputElement>>(new Map());

  const periods = useMemo(() => (mode === 'quarterly' ? FINANCIAL_YEARS.flatMap((y) => financialPeriods(y, 'quarterly')) : financialPeriods(year, mode)), [year, mode]);
  const sections = useMemo(() => financialSections(part), [part]);
  // The Debt Schedule is 5th Line's own debt, and makes Debt Service a per-plan calculated row there.
  const withDebtSchedule = part === 'base' && company?.id === HEADCOUNT_COMPANY_ID;
  const sectionRows = useMemo<FlatRow[]>(() => sections.flatMap((s) => gridRows(s.key, part).map((r) => ({
    seg: s.key, sectionLabel: s.label,
    row: withDebtSchedule && s.key === FINANCIAL_FIRM_SECTION.key && r.key === 'debt-service' ? { ...r, debtService: true } : r,
  }))), [sections, part, withDebtSchedule]);
  // Keyboard moves and pasted blocks follow this order; Debt Schedule rows count only while on screen.
  const rowsFlat = useMemo<FlatRow[]>(() => {
    if (!withDebtSchedule || !expanded.has(DEBT_SCHEDULE_SECTION.key)) return sectionRows;
    const open = DEBT_GROUPS.filter((g) => expanded.has(debtGroupId(g.key))).flatMap((g) => g.rows);
    return [...sectionRows, ...[...open, ...DEBT_TOTAL_ROWS].map(debtFlatRow)];
  }, [sectionRows, withDebtSchedule, expanded]);
  const rowIndex = useMemo(() => new Map(rowsFlat.map((f, i) => [`${f.seg}|${f.row.key}`, i])), [rowsFlat]);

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
        // Shared rows (OPEX & Partner Comp) live in the Operating plan, so every scenario view reads them from there.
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
      try {
        const n = parseFinancialInput(v);
        const [seg, row] = k.split('|');
        if (n !== null && n < 0 && (seg === DEBT_SCHEDULE_SECTION.key || row === DEBT_SERVICE_OVERRIDE_ROW)) e[k] = NON_NEGATIVE_MESSAGE;
      } catch { e[k] = 'Enter a number'; }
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
          upserts.push({ company_id: company.id, owner_user_id: user.id, metric_key, metric_label: financialsCellLabel(seg, row), period_month: period, target_value: n, scenario: scenarioForMetricKey(metric_key, scenario) });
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
        if (!t || !p || t.row.source || t.row.debt?.sumOf || liveLink(t.row) || (mode === 'quarterly' && t.row.quarterly)) return;
        next[cellId(t.seg, t.row.debtService ? DEBT_SERVICE_OVERRIDE_ROW : t.row.key, p.key)] = cell.trim();
      }));
      return next;
    });
  }

  /** The typed number in a cell, or null when blank or invalid. */
  const read = (seg: string, row: string, period: string): number | null => {
    const v = values[cellId(seg, row, period)];
    if (!v?.trim()) return null;
    try { return parseFinancialInput(v); } catch { return null; }
  };
  const debtGet: DebtGet = (row, month) => read(DEBT_SCHEDULE_SECTION.key, row, month);
  const debtService = (month: string) => resolveDebtService(
    read(FINANCIAL_FIRM_SECTION.key, DEBT_SERVICE_OVERRIDE_ROW, month),
    calculatedDebtService(month, debtGet),
    read(FINANCIAL_FIRM_SECTION.key, 'debt-service', month),
  );

  const readOnlyCell = (label: string, shown: string, title: string, key: string, r: number, c: number) => (
    <td key={key} className="p-0">
      <input readOnly tabIndex={0} aria-label={label} title={title} value={shown} data-row={r} data-col={c}
        onFocus={sheetFocus} onKeyDown={(e) => { if (e.key.length === 1 || e.key === 'Delete' || e.key === 'Backspace' || e.key === 'F2') { e.preventDefault(); return; } sheetKeyDown(e); }}
        className={cn(SHEET_INPUT, 'text-foreground cursor-default', shown.startsWith('-') && 'text-destructive')} />
    </td>
  );

  /** A monthly Debt Service cell: shows override, calculated or saved value; typing sets this plan's override. */
  function debtServiceCell(label: string, period: { key: string; label: string }, r: number, c: number) {
    const k = cellId(FINANCIAL_FIRM_SECTION.key, DEBT_SERVICE_OVERRIDE_ROW, period.key);
    const ds = debtService(period.key);
    const raw = values[k];
    const err = errors[k];
    const shown = ds.value === null ? '' : formatFinancial(ds.value, 'currency');
    const current = raw?.trim() ? raw : ds.value === null ? '' : String(ds.value);
    const display = err ? raw : focused === k ? (typed ? raw ?? '' : current) : shown;
    const calculated = ds.calculated === null ? 'none (no Debt Schedule payments entered this month)' : formatFinancial(ds.calculated, 'currency');
    const lead = ds.source === 'override' ? 'Manual override. ' : ds.source === 'saved' ? 'Saved value. ' : '';
    const title = err ?? `${lead}Calculated: ${calculated}${ds.source === 'calculated' ? ` (${DEBT_SERVICE_CALC_TEXT})` : ''}`;
    const reset = () => setValues((v) => ({ ...v, [k]: '' }));
    return (
      <td key={period.key} className="p-0 align-top">
        <input
          aria-label={label}
          aria-invalid={!!err}
          value={display}
          readOnly={!canEdit}
          inputMode="decimal"
          title={title}
          data-row={r}
          data-col={c}
          onDoubleClick={sheetDoubleClick}
          onFocus={(e) => { setFocused(k); setTyped(false); sheetFocus(e); }}
          onBlur={() => setFocused((f) => (f === k ? null : f))}
          onChange={(e) => { setTyped(true); setValues((v) => ({ ...v, [k]: e.target.value })); }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') { setTyped(false); setValues((v) => { const next = { ...v }; if (initial[k] === undefined) delete next[k]; else next[k] = initial[k]; return next; }); return; }
            if ((e.key === 'Delete' || e.key === 'Backspace') && e.currentTarget.dataset.editing !== '1') { e.preventDefault(); if (canEdit) { setTyped(true); reset(); } return; }
            sheetKeyDown(e);
          }}
          onPaste={(e) => onPaste(e, r, c)}
          className={cn(SHEET_INPUT, display.startsWith('-') && 'text-destructive', (raw ?? '').trim() !== (initial[k] ?? '').trim() && 'bg-primary/10', err && 'outline outline-1 -outline-offset-1 outline-destructive')}
        />
        {ds.source === 'override' && (
          <div className="flex flex-col items-center px-1 pb-0.5 text-[10px] leading-tight">
            <span title={`Calculated: ${calculated}`} className="font-medium text-primary">Manual</span>
            {canEdit && (
              <button type="button" aria-label={`Reset ${label} to calculated`} title={`Calculated: ${calculated}`} onClick={reset}
                className="whitespace-nowrap text-muted-foreground underline underline-offset-2 hover:text-foreground">
                Reset to calculated
              </button>
            )}
          </div>
        )}
      </td>
    );
  }

  function dataRow({ seg, sectionLabel, row }: FlatRow) {
    const r = rowIndex.get(`${seg}|${row.key}`)!;
    const locked = liveLink(row);
    const calculatedRow = !!row.source || !!row.debt?.sumOf;
    const note = !withDebtSchedule || seg !== FINANCIAL_FIRM_SECTION.key ? null : row.debtService ? 'By plan, from Debt Schedule' : FINANCIAL_FIRM_SECTION.note;
    return (
      <tr key={row.key} className={cn('hover:bg-muted/20', calculatedRow && 'sheet-ttm-row', (row.key === FINANCIAL_CALC_ROWS[0].key || row.key === DEBT_TOTAL_ROWS[0].key) && 'sheet-ttm-start')}>
        <td className={cn(SHEET_TITLE_TD, row.debt?.level === 1 && 'pl-6', row.debt?.level === 2 && 'pl-10')}>
          <span title={row.calc === 'ytd' ? YTD_CALC_TITLE : row.debt?.sumOf ? debtCalcText(row.debt) : undefined} className={row.format === 'percent' ? 'pl-3 text-muted-foreground' : row.debt?.level === 2 ? 'text-muted-foreground' : 'font-medium'}>{row.debt ? row.debt.short : row.label}</span>
          {locked && (
            <span title={`${linkedSourceLabel(locked)}. Read-only.`} className="block text-[10px] font-normal leading-tight text-muted-foreground">{linkedSourceLabel(locked)}</span>
          )}
          {note && <span className="block text-[10px] font-normal leading-tight text-muted-foreground">{note}</span>}
        </td>
        {periods.map((p, c) => {
          const k = cellId(seg, row.key, p.key);
          const label = `${sectionLabel} ${row.label} ${p.label}`;
          const num = (rowKey: string) => (pk: string) => read(seg, rowKey, pk);
          // Read-only cells: calculated totals, YTD and TTM sums, linked rows, and quarters derived from their months.
          let calc: { value: number | null; title: string } | null = null;
          if (row.debt?.sumOf) calc = { value: debtPeriodValue(row.key, p.key, debtGet), title: debtCalcText(row.debt) };
          else if (row.debtService && mode === 'quarterly') calc = { value: deriveQuarterValue('sum-months', (m) => debtService(m).value, p.key), title: `Calculated: ${quarterRuleText('sum-months')}` };
          else if (row.source && row.calc === 'ytd') calc = { value: computeYtdSum(num(row.source), p.key), title: YTD_CALC_TITLE };
          else if (row.source) calc = { value: computeTtmSum(num(row.source), p.key), title: 'Calculated: sum of trailing 12 months' };
          else if (locked) {
            const src = (pk: string) => readLinkedSource(locked, { scenario, segment: seg, period: pk });
            calc = { value: mode === 'quarterly' ? deriveQuarterValue(row.quarterly ?? 'last-month', src, p.key) : src(p.key), title: linkedSourceLabel(locked) };
          } else if (mode === 'quarterly' && row.quarterly) calc = { value: deriveQuarterValue(row.quarterly, num(row.key), p.key), title: `Calculated: ${quarterRuleText(row.quarterly)}` };
          if (calc) return readOnlyCell(label, calc.value == null ? '—' : formatFinancial(calc.value, row.format), calc.title, p.key, r, c);
          if (row.debtService) return debtServiceCell(label, p, r, c);
          const raw = values[k] ?? '';
          const err = errors[k];
          let display = raw;
          if (focused !== k && raw.trim() && !err) display = formatFinancial(parseFinancialInput(raw)!, row.format);
          const dirty = (raw.trim()) !== (initial[k] ?? '').trim();
          return (
            <td key={p.key} className="p-0">
              <input
                ref={(el) => { if (el) inputs.current.set(k, el); else inputs.current.delete(k); }}
                aria-label={label}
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
  }

  /** A collapsible header row: a section title, or (with `item`) a Debt Schedule item inside it. */
  function headerRow(id: string, label: string, note?: string, item = false) {
    return (
      <tr className="cursor-pointer" onClick={() => toggleSeg(id)}>
        <td colSpan={1 + periods.length} className={cn(SHEET_GROUP_TD, item && 'normal-case tracking-normal text-xs text-foreground [&>*]:pl-6')}>
          <div>
            <button type="button" aria-expanded={expanded.has(id)} className={cn('inline-flex items-center gap-1.5 hover:text-primary/80', !item && 'uppercase')}>
              <ChevronRight className={cn('h-3.5 w-3.5 transition-transform', expanded.has(id) && 'rotate-90')} />
              {label}
            </button>
            {note && <span className="block pl-5 text-[10px] font-normal normal-case tracking-normal leading-tight text-muted-foreground">{note}</span>}
          </div>
        </td>
      </tr>
    );
  }

  const allOpen = () => new Set([...sections.map((x) => x.key), ...(withDebtSchedule ? [DEBT_SCHEDULE_SECTION.key, ...DEBT_GROUPS.map((g) => debtGroupId(g.key))] : [])]);

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3 min-w-0 max-w-full">
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground min-w-0">
          <Button size="sm" variant="ghost" className="h-6 px-2 py-0 text-xs" onClick={() => setExpanded(allOpen())}>Expand all</Button>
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
              {sections.map((seg) => (
                <Fragment key={seg.key}>
                  {headerRow(seg.key, seg.label, withDebtSchedule && seg.key === FINANCIAL_FIRM_SECTION.key ? undefined : seg.note)}
                  {expanded.has(seg.key) && sectionRows.filter((f) => f.seg === seg.key).map(dataRow)}
                </Fragment>
              ))}
              {withDebtSchedule && (
                <Fragment key={DEBT_SCHEDULE_SECTION.key}>
                  {headerRow(DEBT_SCHEDULE_SECTION.key, DEBT_SCHEDULE_SECTION.label)}
                  {expanded.has(DEBT_SCHEDULE_SECTION.key) && (
                    <>
                      {DEBT_GROUPS.map((g) => (
                        <Fragment key={g.key}>
                          {headerRow(debtGroupId(g.key), g.label, undefined, true)}
                          {expanded.has(debtGroupId(g.key)) && g.rows.map((r) => dataRow(debtFlatRow(r)))}
                        </Fragment>
                      ))}
                      {DEBT_TOTAL_ROWS.map((r) => dataRow(debtFlatRow(r)))}
                    </>
                  )}
                </Fragment>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
});
