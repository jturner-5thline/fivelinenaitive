import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { sheetKeyDown, sheetFocus, sheetDoubleClick, SHEET_TABLE, SHEET_INPUT, SHEET_WRAP, SHEET_HEAD, SHEET_TH, SHEET_TITLE_TH, SHEET_TITLE_TD } from '@/lib/sheetGrid';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useCompany } from '@/hooks/useCompany';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { DEFAULT_PLAN_SCENARIO, readAllPlanRows } from '@/lib/planScenario';
import { FINANCIAL_YEARS } from './financialsPlan';
import {
  BRAND_ROWS, BRAND_TAB_LABEL, CADENCES, CADENCE_LABELS, brandCell, brandMetricKey, brandPeriods, brandRollupText,
  brandRowFor, brandValueError, formatBrandValue, parseBrandInput, type BrandRowDef, type Cadence,
} from './brandAwarenessPlan';

export interface BrandAwarenessPlanGridHandle { save: () => Promise<boolean>; isDirty: () => boolean }

const cellId = (row: string, period: string) => `${row}|${period}`;
const defaultCadences = () => Object.fromEntries(BRAND_ROWS.map((r) => [r.key, r.defaultCadence])) as Record<string, Cadence>;
const BLANK = '–';

/** Spreadsheet editor for the single Brand Awareness plan: every period type in one grid, entry only at each row's cadence. */
export const BrandAwarenessPlanGrid = forwardRef<BrandAwarenessPlanGridHandle, { canEdit: boolean; year: number }>(function BrandAwarenessPlanGrid({ canEdit, year }, ref) {
  const { user } = useAuth();
  const { company } = useCompany();
  const [values, setValues] = useState<Record<string, string>>({});
  const [initial, setInitial] = useState<Record<string, string>>({});
  const [cadences, setCadences] = useState<Record<string, Cadence>>(defaultCadences);
  const [savedCadences, setSavedCadences] = useState<Record<string, Cadence>>(defaultCadences);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [focused, setFocused] = useState<string | null>(null);
  const periods = useMemo(() => brandPeriods(year), [year]);

  // Only the newest load may fill the grid.
  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    if (!company?.id) return;
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      const [settings, data] = await Promise.all([
        supabase.from('master_plan_row_settings').select('metric_key, cadence').eq('company_id', company.id),
        readAllPlanRows<{ metric_key: string; period_month: string | null; target_value: number }>((from, to) => supabase
          .from('insights_metric_targets')
          .select('metric_key, period_month, target_value')
          .eq('company_id', company.id)
          .eq('scenario', DEFAULT_PLAN_SCENARIO)
          .like('metric_key', brandMetricKey('%'))
          .gte('period_month', String(FINANCIAL_YEARS[0]))
          .order('id')
          .range(from, to)),
      ]);
      if (settings.error) throw settings.error;
      if (seq !== loadSeq.current) return;
      const nextCadences = defaultCadences();
      for (const s of settings.data ?? []) {
        const row = brandRowFor(s.metric_key);
        if (row) nextCadences[row.key] = s.cadence as Cadence;
      }
      const next: Record<string, string> = {};
      for (const r of data) {
        const row = brandRowFor(r.metric_key);
        if (row && r.period_month) next[cellId(row.key, r.period_month)] = String(r.target_value);
      }
      setCadences(nextCadences);
      setSavedCadences(nextCadences);
      setValues(next);
      setInitial(next);
      setLoadFailed(false);
    } catch (error) {
      if (seq !== loadSeq.current) return;
      setLoadFailed(true);
      toast.error('Failed to load Brand Awareness', { description: (error as { message?: string })?.message });
    }
    if (seq === loadSeq.current) setLoading(false);
  }, [company?.id]);
  useEffect(() => { load(); }, [load]);

  const dirtyKeys = useMemo(
    () => Array.from(new Set([...Object.keys(values), ...Object.keys(initial)])).filter((k) => (values[k] ?? '').trim() !== (initial[k] ?? '').trim()),
    [values, initial],
  );
  const dirtyCadences = useMemo(() => BRAND_ROWS.filter((r) => cadences[r.key] !== savedCadences[r.key]), [cadences, savedCadences]);

  const errors = useMemo(() => {
    const out: Record<string, string> = {};
    for (const k of dirtyKeys) {
      const [rowKey] = k.split('|');
      const n = parseBrandInput(values[k] ?? '');
      const error = n === null ? null : brandValueError(BRAND_ROWS.find((r) => r.key === rowKey)!, n);
      if (error) out[k] = error;
    }
    return out;
  }, [dirtyKeys, values]);
  const errorCount = Object.keys(errors).length;

  /** A new cadence hides the old periods, so unsaved typing in this row is dropped rather than saved unseen. */
  function changeCadence(row: BrandRowDef, next: Cadence) {
    const unsaved = dirtyKeys.filter((k) => k.startsWith(`${row.key}|`));
    if (unsaved.length) {
      setValues((v) => {
        const out = { ...v };
        for (const k of unsaved) out[k] = initial[k] ?? '';
        return out;
      });
      toast.info(`Unsaved entries for ${row.label} were removed`, { description: 'Save values before changing a cadence to keep them.' });
    }
    setCadences((c) => ({ ...c, [row.key]: next }));
  }

  async function save(): Promise<boolean> {
    if (!company?.id || !user?.id) return false;
    if (errorCount) { toast.error('Fix invalid cells before saving'); return false; }
    if (dirtyKeys.length === 0 && dirtyCadences.length === 0) return true;
    setSaving(true);
    try {
      // Cadence first: the database only accepts a value in a period matching the row's saved cadence.
      for (const row of dirtyCadences) {
        const { data, error } = await supabase.from('master_plan_row_settings')
          .update({ cadence: cadences[row.key] })
          .eq('company_id', company.id).eq('metric_key', brandMetricKey(row.key))
          .select('metric_key');
        if (error) throw error;
        if (!data?.length) throw new Error(`You do not have permission to change the cadence of ${row.label}`);
      }
      setSavedCadences(cadences);
      const upserts = [];
      const deletes: { key: string; period: string }[] = [];
      for (const k of dirtyKeys) {
        const [rowKey, period] = k.split('|');
        const n = parseBrandInput(values[k] ?? '');
        const metric_key = brandMetricKey(rowKey);
        if (n === null) deletes.push({ key: metric_key, period });
        else upserts.push({ company_id: company.id, owner_user_id: user.id, metric_key, metric_label: `${BRAND_TAB_LABEL} · ${brandRowFor(metric_key)!.label}`, period_month: period, target_value: n, scenario: DEFAULT_PLAN_SCENARIO });
      }
      if (upserts.length) {
        const { error } = await supabase.from('insights_metric_targets').upsert(upserts, { onConflict: 'company_id,metric_key,period_month,scenario' });
        if (error) throw error;
      }
      for (const d of deletes) {
        const { error } = await supabase.from('insights_metric_targets').delete().eq('company_id', company.id).eq('metric_key', d.key).eq('period_month', d.period).eq('scenario', DEFAULT_PLAN_SCENARIO);
        if (error) throw error;
      }
      const count = dirtyKeys.length + dirtyCadences.length;
      toast.success(`${BRAND_TAB_LABEL} saved — ${count} change${count === 1 ? '' : 's'}`);
      await load();
      return true;
    } catch (e) {
      toast.error(`Failed to save ${BRAND_TAB_LABEL}`, { description: (e as { message?: string })?.message });
      return false;
    } finally { setSaving(false); }
  }

  useImperativeHandle(ref, () => ({ save, isDirty: () => dirtyKeys.length > 0 || dirtyCadences.length > 0 }));

  function onPaste(e: React.ClipboardEvent<HTMLInputElement>, r: number, c: number) {
    const text = e.clipboardData.getData('text');
    if (!/[\t\n]/.test(text.trim())) return;
    e.preventDefault();
    const lines = text.replace(/\r/g, '').replace(/\n$/, '').split('\n');
    setValues((v) => {
      const next = { ...v };
      // Columns are the periods on screen; cells that are not entered at the row's cadence are skipped.
      lines.forEach((line, i) => line.split('\t').forEach((cell, j) => {
        const row = BRAND_ROWS[r + i]; const p = periods[c + j];
        if (row && p && p.period_type === cadences[row.key]) next[cellId(row.key, p.key)] = cell.trim();
      }));
      return next;
    });
  }

  if (loading) return <div className="flex-1 min-h-0 flex items-center justify-center text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /></div>;
  if (loadFailed) return (
    <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
      Brand Awareness could not be loaded.
      <Button size="sm" variant="secondary" onClick={load}>Retry</Button>
    </div>
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-2 min-w-0 max-w-full">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground min-w-0">
        <span>Type only in periods matching each row's cadence. Teal figures are calculated.</span>
        {canEdit && (dirtyKeys.length > 0 || dirtyCadences.length > 0) && (
          <Button size="sm" variant="ghost" className="h-6 px-2 py-0 text-xs" disabled={saving} onClick={() => { setValues(initial); setCadences(savedCadences); }}>Discard</Button>
        )}
      </div>
      <div className={SHEET_WRAP}>
        <table className={SHEET_TABLE}>
          <thead className={SHEET_HEAD}>
            <tr>
              <th className={SHEET_TITLE_TH}>Metric</th>
              {periods.map((p) => <th key={p.key} className={cn(SHEET_TH, 'min-w-20', p.period_type !== 'monthly' && 'text-primary')}>{p.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {BRAND_ROWS.map((row, r) => {
              const cadence = cadences[row.key];
              const read = (period: string) => { const n = parseBrandInput(values[cellId(row.key, period)] ?? ''); return n !== null && Number.isFinite(n) ? n : null; };
              return (
                <tr key={row.key} data-testid={`brand-row-${row.key}`} className="hover:bg-muted/20">
                  {/* Stacked and wrapped on phones so the sticky name column leaves room for the periods. */}
                  <td className={cn(SHEET_TITLE_TD, 'whitespace-normal sm:whitespace-nowrap')}>
                    <div className="flex w-36 flex-col items-start gap-1 sm:w-auto sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                      <span className="font-medium leading-tight sm:whitespace-nowrap" title={`Rollup: ${brandRollupText(row)}`}>{row.label}</span>
                      <Select value={cadence} onValueChange={(v) => changeCadence(row, v as Cadence)} disabled={!canEdit || saving}>
                        <SelectTrigger aria-label={`${row.label} cadence`} className="h-6 w-28 shrink-0 px-2 py-0 text-[11px]"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {CADENCES.map((c) => <SelectItem key={c} value={c} className="text-xs">{CADENCE_LABELS[c]}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                  </td>
                  {periods.map((p, c) => {
                    const cell = brandCell(row, cadence, p.key, read);
                    const k = cellId(row.key, p.key);
                    const label = `${row.label} ${p.label}`;
                    if (cell.kind !== 'entry') {
                      const shown = cell.value === null ? BLANK : formatBrandValue(cell.value, row.format);
                      return (
                        <td key={p.key} className="p-0">
                          <input readOnly tabIndex={0} aria-label={label} value={shown} data-row={r} data-col={c}
                            title={cell.kind === 'rollup' ? `Calculated: ${brandRollupText(row)}` : `Entered ${CADENCE_LABELS[cadence].toLowerCase()}`}
                            onFocus={sheetFocus} onPaste={(e) => e.preventDefault()}
                            onKeyDown={(e) => { if (e.key.length === 1 || e.key === 'Delete' || e.key === 'Backspace' || e.key === 'F2') { e.preventDefault(); return; } sheetKeyDown(e); }}
                            className={cn(SHEET_INPUT, 'cursor-default', cell.value === null ? 'text-muted-foreground' : 'text-primary')} />
                        </td>
                      );
                    }
                    const raw = values[k] ?? '';
                    const err = errors[k];
                    const display = focused !== k && raw.trim() && !err && Number.isFinite(parseBrandInput(raw)) ? formatBrandValue(parseBrandInput(raw)!, row.format) : raw;
                    return (
                      <td key={p.key} className="p-0 align-top">
                        <input
                          aria-label={label}
                          aria-invalid={!!err}
                          value={display}
                          readOnly={!canEdit}
                          inputMode="decimal"
                          title={err}
                          data-row={r}
                          data-col={c}
                          onDoubleClick={sheetDoubleClick}
                          onFocus={(e) => { setFocused(k); sheetFocus(e); }}
                          onBlur={() => setFocused((f) => (f === k ? null : f))}
                          onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') { e.stopPropagation(); setValues((v) => ({ ...v, [k]: initial[k] ?? '' })); return; }
                            if ((e.key === 'Delete' || e.key === 'Backspace') && e.currentTarget.dataset.editing !== '1') { e.preventDefault(); setValues((v) => ({ ...v, [k]: '' })); return; }
                            sheetKeyDown(e);
                          }}
                          onPaste={(e) => onPaste(e, r, c)}
                          className={cn(SHEET_INPUT, raw.trim() !== (initial[k] ?? '').trim() && 'bg-primary/10', err && 'outline outline-1 -outline-offset-1 outline-destructive')}
                        />
                        {err && <div className="text-[10px] text-destructive px-1 pb-0.5 text-center leading-tight">{err}</div>}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
});
