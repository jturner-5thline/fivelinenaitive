import { useCashThresholds } from './cashThresholds';
import { CashFlowFiltersMenu } from './CashFlowFiltersMenu';
import { useState, useCallback, useEffect, useRef, useMemo, memo } from 'react';
import type {
  DailyData, WeeklyData, SidebarData, RecurringTag,
  PlanSnapshot, ActivityLogEntry, ExportArchiveEntry,
  ExportFlag, RoleMode, ActiveTab, ThemeMode, WeeklyOverrides, CreditFacility,
  UndoEntry,
} from './types';
import {
  SEED_SIDEBAR_DATA,
} from './seedData';
import { IMPORTED_DAILY_DATA, IMPORTED_ROW_STRUCTURE } from './importedCashFlowData';
import { aggregateDailyToWeekly } from './dailyToWeekly';
import { CashFlowHeader } from './CashFlowHeader';
import { DailySourceTab } from './DailySourceTab';
import { WeeklyReportTab, WEEKLY_ROW_ORDER } from './WeeklyReportTab';
import { ExportModal } from './ExportModal';
import { generateSupersetCashFlowPdf } from './exportSupersetPdf';
import { ActivityLogDialog } from './ActivityLogDialog';
import { AddCashInModal } from './AddCashInModal';
import { ScheduledCashFlowsModal } from './ScheduledCashFlowsModal';
import { useCashFlowImport } from './useCashFlowImport';
import { useCashInItems } from './useCashInItems';
import { useAccountTransfers, useBankAccounts } from './useAccountTransfers';
import {
  accountMovements,
  buildAccountBreakdown,
  defaultAccountForCategory,
  forwardWeeks,
  weeklyTransferNet,
  type AccountTransfer,
  type TransferDraft,
} from './accountBreakdown';
import { AccountBreakdownSection } from './AccountBreakdownSection';
import { useOffTrackExclusion } from './useOffTrackExclusion';
import { offTrackNote } from './offTrackExclusion';
import { AccountWeekDialog, type AccountWeekView } from './AccountWeekDialog';
import { TransferFormDialog, type TransferChangeKind, type TransferRequest } from './TransferFormDialog';
import { TransfersList } from './TransfersList';
import { useScheduledCashFlows } from './useScheduledCashFlows';
import { useQuickbooksDerivedCashFlows } from './useQuickbooksDerivedCashFlows';
import { useDealProjectedCashFlows } from './useDealProjectedCashFlows';
import { useDealCashflowOverrides } from './useDealCashflowOverrides';
import { useCustomCashFlowRows } from './useCustomCashFlowRows';
import { mergeScheduledIntoWeekly, ACCOUNT_OPTIONS, resolveCategoryToGridRow, DEBT_ADVISORY_DEFAULT_SUBCATEGORY, generateOccurrences, applyVariance, gridRowToCanonicalCategory, type ScheduledCashFlow } from './scheduledCashFlows';
import { WEEKLY_HISTORICAL_SEED, LAST_HISTORICAL_WEEK_ENDING } from './weeklyHistoricalSeed';
import { computeCashflowKpis } from './cashflowKpis';
import { buildFinanceWeeklyBalance, composeCombinedScheduledItems, stripCashInFeeSuffix } from './financeWeeklyBalance';
import { clampWeeksFuture } from './financeWeeklyBalanceCore';
import { computeFacilityWeekStates, totalAvailableLocForWeek } from './creditFacilities';
import { useCompany } from '@/hooks/useCompany';
import { supabase } from '@/integrations/supabase/client';
import { useFinanceLiveSync, type FinanceLiveResource } from './financeLiveSync';
import { Skeleton } from '@/components/ui/skeleton';
import { FilterMultiSelect } from './FilterMultiSelect';
import './cashflow.css';
import { computeCashInTotal } from './WeeklySidebar';
import { fmtShort } from './formatters';
import { ArrowRightLeft, MessageSquare } from 'lucide-react';
import { toast } from 'sonner';
import { buildCashflowSnapshot, setCashflowSnapshot } from '@/lib/cashflowSnapshot';

function deepClone<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj));
}

// Format a YYYY-MM-DD date as "week of Mon D" for human-readable activity log entries.
function formatWeekOf(dateStr?: string | null): string {
  if (!dateStr) return '';
  const d = new Date(dateStr + (dateStr.length === 10 ? 'T00:00:00' : ''));
  if (isNaN(d.getTime())) return '';
  return ` for the week of ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
}

function formatAmountUsd(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1000) return `$${Math.round(n / 1000).toLocaleString()}K`;
  return `$${Math.round(n).toLocaleString()}`;
}

const QUARTER_RANGES: Record<string, [number, number]> = {
  Q1: [0, 2],
  Q2: [3, 5],
  Q3: [6, 8],
  Q4: [9, 11],
};

const EMPTY_DAILY_DATA: DailyData = { dates: [], rows: {} };
const EMPTY_SIDEBAR_DATA: SidebarData = { cash_in_next_8_weeks: [], notes: [] };

function normalizeDailyData(data: DailyData | null | undefined): DailyData {
  return {
    dates: Array.isArray(data?.dates) ? data.dates : [],
    rows: data?.rows && typeof data.rows === 'object' ? data.rows : {},
  };
}

function normalizeWeeklyData(data: WeeklyData | null | undefined): WeeklyData {
  return data && typeof data === 'object' ? data : {};
}

function normalizeSidebarData(data: SidebarData | null | undefined): SidebarData {
  return {
    cash_in_next_8_weeks: Array.isArray(data?.cash_in_next_8_weeks) ? data.cash_in_next_8_weeks : [],
    notes: Array.isArray(data?.notes) ? data.notes : [],
  };
}

function getAvailableYears(dates: string[]): number[] {
  const years = new Set<number>();
  for (const d of dates) {
    const y = parseInt(d.slice(0, 4));
    if (y >= 2025) years.add(y);
  }
  return Array.from(years).sort();
}

function filterDailyByPeriod(data: DailyData, years: string[], quarters: string[]): DailyData {
  const safeData = normalizeDailyData(data);
  if (years.length === 0 && quarters.length === 0) return safeData;
  const yearNums = (years || []).map(Number);
  const indices: number[] = [];

  for (let i = 0; i < safeData.dates.length; i++) {
    const d = safeData.dates[i] || '';
    const y = parseInt(d.slice(0, 4));
    const m = parseInt(d.slice(5, 7)) - 1;

    const yearMatch = yearNums.length === 0 || yearNums.includes(y);
    if (!yearMatch) continue;

    if (quarters.length > 0) {
      const inQuarter = quarters.some(q => {
        const [qStart, qEnd] = QUARTER_RANGES[q];
        return m >= qStart && m <= qEnd;
      });
      if (!inQuarter) continue;
    }

    indices.push(i);
  }

  if (indices.length === safeData.dates.length) return safeData;

  const filteredDates = indices.map(i => safeData.dates[i]).filter((date): date is string => Boolean(date));
  const filteredRows: Record<string, { label: string; entity: string; values: number[] }> = {};
  for (const [key, row] of Object.entries(safeData.rows || {})) {
    filteredRows[key] = {
      label: row.label,
      entity: row.entity,
      values: indices.map(i => row.values?.[i] ?? 0),
    };
  }

  return { dates: filteredDates, rows: filteredRows };
}

function filterWeeklyByPeriod(data: WeeklyData, years: string[], quarters: string[]): WeeklyData {
  const safeData = normalizeWeeklyData(data);
  if (years.length === 0 && quarters.length === 0) return safeData;
  const yearNums = (years || []).map(Number);
  const filtered: WeeklyData = {};

  for (const [key, entry] of Object.entries(safeData || {})) {
    const y = parseInt(key.slice(0, 4));
    const m = parseInt(key.slice(5, 7)) - 1;

    const yearMatch = yearNums.length === 0 || yearNums.includes(y);
    if (!yearMatch) continue;

    if (quarters.length > 0) {
      const inQuarter = quarters.some(q => {
        const [qStart, qEnd] = QUARTER_RANGES[q];
        return m >= qStart && m <= qEnd;
      });
      if (!inQuarter) continue;
    }

    filtered[key] = entry;
  }

  return filtered;
}

function CashFlowSkeleton() {
  return (
    <div className="cf-root" style={{ padding: 16 }}>
      <div className="space-y-4">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-10 w-full" />
        <div className="grid grid-cols-2 gap-4">
          <Skeleton className="h-[200px] w-full" />
          <Skeleton className="h-[200px] w-full" />
        </div>
        <Skeleton className="h-[400px] w-full" />
      </div>
    </div>
  );
}

export function CashFlowManager({ readOnly = false }: { readOnly?: boolean } = {}) {
  const { company } = useCompany();
  const transferStore = useAccountTransfers(company?.id);
  const bankStore = useBankAccounts(company?.id);
  const [transferRequest, setTransferRequest] = useState<TransferRequest | null>(null);
  const [accountWeek, setAccountWeek] = useState<{ rowKey: string; weekKey: string; transfersOnly: boolean } | null>(null);
  const { importedDailyData, importedRowStructure, isImported, isImportLoading, importFile } = useCashFlowImport(company?.id);
  const { items: cashInDbItems, fetchItems: refreshCashInItems, removeItem: removeCashInDbItem, updateItem: updateCashInDbItem, toSidebarItems } = useCashInItems();
  const { items: scheduledItems, saveAll: saveScheduledItems, addItem: addScheduledItem, fetchItems: refreshScheduledItems } = useScheduledCashFlows(company?.id);
  // Auto-populated entries — read-only, stacked on top of manual Configure rows.
  const { items: qbDerivedItems } = useQuickbooksDerivedCashFlows(!!company?.id);
  const {
    overrides: dealOverrides,
    excludeOccurrence: excludeDealOccurrence,
    truncateSeries: truncateDealSeries,
    setDateAmount: setDealDateAmount,
  } = useDealCashflowOverrides(company?.id);
  const { items: dealProjectedItems } = useDealProjectedCashFlows(
    company?.id,
    !!company?.id,
    dealOverrides,
  );
  // Canonical scheduled-items composition — defined in financeWeeklyBalance.ts
  // so /insights "12-Week Cashflow Forecast" sees the same exact inputs as
  // the weekly grid here. Do not inline any equivalent — both surfaces must
  // call this composer for parity.
  const composedItems = useMemo(
    () =>
      composeCombinedScheduledItems({
        qbDerivedItems,
        dealProjectedItems,
        scheduledItems,
        cashInDbItems,
        companyId: company?.id,
      }),
    [qbDerivedItems, dealProjectedItems, scheduledItems, cashInDbItems, company?.id],
  );
  // Off Track deals' upcoming fees are left out of every figure below (display only).
  const {
    items: combinedScheduledItems,
    excludedDeals: offTrackExcluded,
    excludedCashInIds,
    error: offTrackError,
  } = useOffTrackExclusion(company?.id, composedItems, cashInDbItems);
  const { rows: customRows, addRow: addCustomRow, removeRow: removeCustomRow } = useCustomCashFlowRows(company?.id);
  const [addCashInOpen, setAddCashInOpen] = useState(false);
  const [scheduledModalOpen, setScheduledModalOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const sidebarDbItems = useMemo(
    () => toSidebarItems().filter((item) => !excludedCashInIds.has(item.id)),
    [toSidebarItems, excludedCashInIds],
  );

  // Master data — weekly is always derived from daily
  const [dailyData, setDailyData] = useState<DailyData>(() => {
    try { return normalizeDailyData(deepClone(IMPORTED_DAILY_DATA)); } catch { return EMPTY_DAILY_DATA; }
  });
  const [sidebarData, setSidebarData] = useState<SidebarData>(() => normalizeSidebarData(deepClone(SEED_SIDEBAR_DATA)));
  const sidebarLoadedRef = useRef(false);
  const sidebarSaveTimerRef = useRef<ReturnType<typeof setTimeout>>();
  // Diff guard — last payload we actually persisted/broadcast for sidebar.
  // Prevents the autosave effect (which fires on every state mutation,
  // including post-load setState) from re-upserting and re-broadcasting
  // a payload that is byte-for-byte identical to what's already in the
  // database. This is what was causing the "[user] updated this view"
  // toast to fire on innocuous re-renders / refreshes.
  const lastSavedSidebarRef = useRef<string | null>(null);
  // Forward-declared so the autosave effects below (which run before the
  // useFinanceLiveSync hook is wired up) can still emit broadcasts. The
  // ref is populated immediately once the live-sync hook returns.
  const broadcastRef = useRef<(resource: FinanceLiveResource) => void>(
    () => {},
  );

  // Load persisted sidebar data from DB. Wrapped in a useCallback so the
  // live-sync subscriber can re-invoke it when Mark/James push edits.
  const loadSidebarData = useCallback(async () => {
    if (!company?.id) return;
    try {
      const { data, error } = await supabase
        .from('cashflow_sidebar_data' as any)
        .select('cash_in_items, notes')
        .eq('company_id', company.id)
        .maybeSingle();

      if (error) { console.error('Error loading sidebar data:', error); }

      if (data) {
        const cashInItems = (data as any).cash_in_items;
        const notes = (data as any).notes;
        if (Array.isArray(cashInItems) || Array.isArray(notes)) {
          const loaded = {
            cash_in_next_8_weeks: Array.isArray(cashInItems) ? cashInItems : [],
            notes: Array.isArray(notes) ? notes : [],
          };
          setSidebarData(loaded);
          // Prime the diff snapshot so the autosave effect that fires from
          // this setState does not treat freshly-loaded data as an edit.
          try {
            lastSavedSidebarRef.current = JSON.stringify({
              cash_in_items: loaded.cash_in_next_8_weeks,
              notes: loaded.notes,
            });
          } catch { /* ignore */ }
        }
      }
      // If no data found, keep SEED_SIDEBAR_DATA as fallback
    } catch (err) {
      console.error('Error loading sidebar data:', err);
    } finally {
      sidebarLoadedRef.current = true;
    }
  }, [company?.id]);

  useEffect(() => {
    loadSidebarData();
  }, [loadSidebarData]);

  // Auto-save sidebar data to DB when it changes (debounced)
  useEffect(() => {
    if (!company?.id || !sidebarLoadedRef.current) return;

    if (sidebarSaveTimerRef.current) clearTimeout(sidebarSaveTimerRef.current);
    sidebarSaveTimerRef.current = setTimeout(async () => {
      // Diff-guard: skip both the DB upsert and the live broadcast when
      // the serialized payload is identical to what we last persisted.
      let nextSnapshot = '';
      try {
        nextSnapshot = JSON.stringify({
          cash_in_items: sidebarData.cash_in_next_8_weeks,
          notes: sidebarData.notes,
        });
      } catch { /* fall through and save */ }
      if (nextSnapshot && nextSnapshot === lastSavedSidebarRef.current) return;
      try {
        await supabase
          .from('cashflow_sidebar_data' as any)
          .upsert({
            company_id: company.id,
            cash_in_items: sidebarData.cash_in_next_8_weeks,
            notes: sidebarData.notes,
            updated_at: new Date().toISOString(),
          } as any, { onConflict: 'company_id' });
        if (nextSnapshot) lastSavedSidebarRef.current = nextSnapshot;
        // Live-sync — only Mark/James actually emit (no-op for everyone else).
        // Only fires when the payload genuinely changed (diff above).
        broadcastRef.current('sidebar');
      } catch (err) {
        console.error('Error saving sidebar data:', err);
      }
    }, 800);

    return () => {
      if (sidebarSaveTimerRef.current) clearTimeout(sidebarSaveTimerRef.current);
    };
  }, [company?.id, sidebarData]);

  // --- Daily data + recurring tags persistence ---
  const dailySaveTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const dailyLoadedRef = useRef(false);
  // Diff guard for the daily/recurring/overrides/credit-facilities blob.
  // Same rationale as lastSavedSidebarRef: prevents no-op autosaves from
  // emitting spurious "[user] updated this view" toasts.
  const lastSavedDailyRef = useRef<string | null>(null);

  // Load persisted daily data + recurring tags from DB. Wrapped in a
  // callback so the live-sync subscriber can re-invoke it when Mark/James
  // push edits.
  const loadDailyData = useCallback(async () => {
    if (!company?.id) return;
    try {
      const { data, error } = await supabase
        .from('cash_flow_imports' as any)
        .select('daily_data, recurring_tags, weekly_overrides, credit_facilities')
        .eq('company_id', company.id)
        .maybeSingle();

      if (error) { console.error('Error loading daily data:', error); }

      if (data) {
        const dd = (data as any).daily_data;
        if (dd && typeof dd === 'object' && Array.isArray(dd.dates)) {
          setDailyData(normalizeDailyData(dd));
        }
        const rt = (data as any).recurring_tags;
        if (Array.isArray(rt)) {
          setRecurringTags(rt);
        }
        const wo = (data as any).weekly_overrides;
        if (wo && typeof wo === 'object' && !Array.isArray(wo)) {
          setWeeklyOverrides(wo as WeeklyOverrides);
        }
        const cf = (data as any).credit_facilities;
        if (Array.isArray(cf)) {
          setCreditFacilities(cf as CreditFacility[]);
        }
        // Prime the diff snapshot from what's now in DB so the autosave
        // effect fired by these setStates is a no-op until a real edit.
        try {
          lastSavedDailyRef.current = JSON.stringify({
            daily_data: (data as any).daily_data ?? null,
            recurring_tags: (data as any).recurring_tags ?? null,
            weekly_overrides: (data as any).weekly_overrides ?? null,
            credit_facilities: (data as any).credit_facilities ?? null,
          });
        } catch { /* ignore */ }
      }
    } catch (err) {
      console.error('Error loading daily data:', err);
    } finally {
      dailyLoadedRef.current = true;
    }
  }, [company?.id]);

  useEffect(() => {
    loadDailyData();
  }, [loadDailyData]);

  // ---------------------------------------------------------------------
  // Live collaboration — restricted publisher allowlist (Mark + James)
  //
  // Subscribes every viewer of this company's finance experience to a
  // realtime channel scoped to `finance:${companyId}`. When Mark or James
  // saves an edit, their client emits a small broadcast describing which
  // resource changed, and every other subscribed client refetches just
  // that slice — preserving local UI state (scroll, open modals, active
  // tab, selected weeks).
  //
  // Edits made by other users persist normally but do NOT trigger the
  // live broadcast pipeline.
  // ---------------------------------------------------------------------
  const { broadcast: broadcastFinanceEdit } = useFinanceLiveSync(company?.id, {
    onScheduledChange: refreshScheduledItems,
    onCashInChange: refreshCashInItems,
    onSidebarChange: loadSidebarData,
    onDailyChange: loadDailyData,
    onTransfersChange: transferStore.fetchItems,
  });
  // Keep the forward-declared broadcaster ref in sync so write paths
  // anywhere in this component (including effects defined before this
  // hook call) can emit.
  useEffect(() => {
    broadcastRef.current = broadcastFinanceEdit;
  }, [broadcastFinanceEdit]);




  // Inject manual sidebar cash-in items into dailyData and roll them through
  // dependent cash rows. NOTE: deal-based DB cash-in items
  // (cashflow_cash_in_items) are intentionally excluded here — they are routed
  // through `mergeScheduledIntoWeekly` (via combinedScheduledItems) so they
  // land in their correct fee row (Retainers / Milestones / Closing Fees) in
  // the right week bucket. Including them here too would double-count.
  const enhancedDailyData = useMemo(() => {
    const safeDailyData = normalizeDailyData(dailyData);
    const safeSidebarData = normalizeSidebarData(sidebarData);
    const allCashInItems = [
      ...safeSidebarData.cash_in_next_8_weeks.map(i => ({ date: i.date, amount: i.amount })),
    ];
    if (allCashInItems.length === 0 || !safeDailyData.rows) return safeDailyData;

    const findRowKey = (pattern: RegExp) => Object.entries(safeDailyData.rows || {}).find(
      ([, row]) => pattern.test(row.label)
    )?.[0];

    const custPayKey = findRowKey(/Customer\s*Payment/i);
    const totalReceiptsKey = findRowKey(/TOTAL.*CASH.*RECEIPTS|TOTAL.*RECEIPTS/i);
    const netCashChangeKey = findRowKey(/NET.*CASH.*CHANGE/i);
    const endingCashKey = findRowKey(/ENDING.*(CASH|BANK|BALANCE)/i);
    const beginningCashKey = findRowKey(/BEGINNING.*(CASH|BANK|BALANCE)/i);
    if (!custPayKey) return dailyData;

    // Build a date→amount map from cash-in items
    const dateAmountMap: Record<string, number> = {};
    for (const item of allCashInItems) {
      if (!item.date || !item.amount) continue;
      // Normalize to YYYY-MM-DD
      const dateKey = item.date.slice(0, 10);
      dateAmountMap[dateKey] = (dateAmountMap[dateKey] || 0) + item.amount;
    }

    // Build date→index lookup
    const dateIndexMap: Record<string, number> = {};
    for (let i = 0; i < safeDailyData.dates.length; i++) {
      dateIndexMap[safeDailyData.dates[i]] = i;
    }

    // Check if any cash-in dates match dailyData dates
    let hasMatch = false;
    for (const d of Object.keys(dateAmountMap)) {
      if (dateIndexMap[d] !== undefined) { hasMatch = true; break; }
    }
    if (!hasMatch) return dailyData;

    const customerPaymentValues = [...(safeDailyData.rows[custPayKey]?.values || [])];
    const totalReceiptsValues = totalReceiptsKey ? [...(safeDailyData.rows[totalReceiptsKey]?.values || [])] : null;
    const netCashChangeValues = netCashChangeKey ? [...(safeDailyData.rows[netCashChangeKey]?.values || [])] : null;
    const endingCashValues = endingCashKey ? [...(safeDailyData.rows[endingCashKey]?.values || [])] : null;
    const beginningCashValues = beginningCashKey ? [...(safeDailyData.rows[beginningCashKey]?.values || [])] : null;
    const dailyDeltas = new Array(safeDailyData.dates.length).fill(0);

    for (const [date, amount] of Object.entries(dateAmountMap)) {
      const idx = dateIndexMap[date];
      if (idx !== undefined) {
        customerPaymentValues[idx] = (customerPaymentValues[idx] || 0) + amount;
        if (totalReceiptsValues) totalReceiptsValues[idx] = (totalReceiptsValues[idx] || 0) + amount;
        if (netCashChangeValues) netCashChangeValues[idx] = (netCashChangeValues[idx] || 0) + amount;
        dailyDeltas[idx] += amount;
      }
    }

    let runningDelta = 0;
    const cumulativeDelta = dailyDeltas.map((delta) => {
      runningDelta += delta;
      return runningDelta;
    });

    if (endingCashValues) {
      for (let i = 0; i < endingCashValues.length; i++) {
        endingCashValues[i] = (endingCashValues[i] || 0) + cumulativeDelta[i];
      }
    }

    if (beginningCashValues) {
      for (let i = 1; i < beginningCashValues.length; i++) {
        beginningCashValues[i] = (beginningCashValues[i] || 0) + cumulativeDelta[i - 1];
      }
    }

    const updatedRows = {
      ...(safeDailyData.rows || {}),
      [custPayKey]: { ...safeDailyData.rows[custPayKey], values: customerPaymentValues },
    };

    if (totalReceiptsKey && totalReceiptsValues) {
      updatedRows[totalReceiptsKey] = { ...safeDailyData.rows[totalReceiptsKey], values: totalReceiptsValues };
    }

    if (netCashChangeKey && netCashChangeValues) {
      updatedRows[netCashChangeKey] = { ...safeDailyData.rows[netCashChangeKey], values: netCashChangeValues };
    }

    if (endingCashKey && endingCashValues) {
      updatedRows[endingCashKey] = { ...safeDailyData.rows[endingCashKey], values: endingCashValues };
    }

    if (beginningCashKey && beginningCashValues) {
      updatedRows[beginningCashKey] = { ...safeDailyData.rows[beginningCashKey], values: beginningCashValues };
    }

    return {
      ...safeDailyData,
      rows: updatedRows,
    };
  }, [dailyData, sidebarData.cash_in_next_8_weeks]);

  // Weekly data derived from enhanced daily (includes cash-in items)
  const weeklyData = useMemo(() => aggregateDailyToWeekly(normalizeDailyData(enhancedDailyData)), [enhancedDailyData]);

  useEffect(() => {
    if (isImported && importedDailyData) {
      const data = normalizeDailyData(deepClone(importedDailyData));
      const importedStructureRows = importedRowStructure?.rows ?? [];
      const dateCount = data.dates.length;
      // Inject M&T Bank Balance rows if not present in imported data
      const hasMtBegin = Object.entries(data.rows || {}).some(([k, r]) => {
        const struct = importedStructureRows.find(s => `row_${s.row_num}` === k);
        return /M&T\s*Bank\s*Balance/i.test(r.label) && struct?.section === 'balance_begin';
      });
      if (!hasMtBegin) {
        data.rows['row_mt_begin'] = { label: 'M&T Bank Balance', entity: 'ALL', values: new Array(dateCount).fill(46000) };
      }
      const hasMtEnd = Object.values(data.rows || {}).some(r => /M&T\s*Bank\s*Balance/i.test(r.label));
      if (!hasMtEnd || !hasMtBegin) {
        if (!data.rows['row_mt_end']) {
          data.rows['row_mt_end'] = { label: 'M&T Bank Balance', entity: 'ALL', values: new Array(dateCount).fill(46000) };
        }
      }
      setDailyData(data);
    }
  }, [isImported, importedDailyData, importedRowStructure]);

  // Sandbox data (viewer mode)
  const [sandboxDaily, setSandboxDaily] = useState<DailyData | null>(null);
  const [sandboxSidebar, setSandboxSidebar] = useState<SidebarData | null>(null);

  // UI state
  const [activeTab, setActiveTab] = useState<ActiveTab>('weekly');
  const [role, setRole] = useState<RoleMode>('admin');
  const [theme, setTheme] = useState<ThemeMode>('dark');
  const [recurringTags, setRecurringTags] = useState<RecurringTag[]>([]);
  const [weeklyOverrides, setWeeklyOverrides] = useState<WeeklyOverrides>({});
  const [creditFacilities, setCreditFacilities] = useState<CreditFacility[]>([]);

  // Runtime check: confirm role is a valid RoleMode for all navigation flows.
  // CashFlowManager owns its own role state (FPAWorkspace does not pass it as a prop),
  // so this guards against future regressions where role might become undefined or
  // an unexpected value, which would silently break override saves.
  useEffect(() => {
    const validRoles: RoleMode[] = ['admin', 'viewer'];
    const isValid = validRoles.includes(role);
    if (import.meta.env.DEV) {
      // eslint-disable-next-line no-console
      console.info('[CashFlowManager] role check', {
        role,
        isValid,
        companyId: company?.id ?? null,
        route: typeof window !== 'undefined' ? window.location.pathname + window.location.hash : null,
      });
    }
    if (!isValid) {
      // eslint-disable-next-line no-console
      console.warn(
        `[CashFlowManager] Invalid role detected: "${String(role)}". ` +
          `Expected one of ${validRoles.join(', ')}. ` +
          `Override saves and admin-gated effects may silently no-op.`
      );
    }
  }, [role, company?.id]);

  // Auto-save daily data + recurring tags to DB when they change (debounced)
  useEffect(() => {
    if (!company?.id || !dailyLoadedRef.current || role !== 'admin') return;

    if (dailySaveTimerRef.current) clearTimeout(dailySaveTimerRef.current);
    dailySaveTimerRef.current = setTimeout(async () => {
      // Diff-guard: only persist + broadcast on a real content change.
      let nextSnapshot = '';
      try {
        nextSnapshot = JSON.stringify({
          daily_data: dailyData,
          recurring_tags: recurringTags,
          weekly_overrides: weeklyOverrides,
          credit_facilities: creditFacilities,
        });
      } catch { /* fall through and save */ }
      if (nextSnapshot && nextSnapshot === lastSavedDailyRef.current) return;
      try {
        await supabase
          .from('cash_flow_imports' as any)
          .upsert({
            company_id: company.id,
            daily_data: dailyData,
            recurring_tags: recurringTags,
            weekly_overrides: weeklyOverrides,
            credit_facilities: creditFacilities,
            updated_at: new Date().toISOString(),
          } as any, { onConflict: 'company_id' });
        if (nextSnapshot) lastSavedDailyRef.current = nextSnapshot;
        broadcastRef.current('daily');
      } catch (err) {
        console.error('Error saving daily data:', err);
      }
    }, 800);

    return () => {
      if (dailySaveTimerRef.current) clearTimeout(dailySaveTimerRef.current);
    };
  }, [company?.id, dailyData, recurringTags, weeklyOverrides, creditFacilities, role]);

  // Date filter with debounce
  const [filterYears, setFilterYears] = useState<string[]>([]);
  const [filterQuarters, setFilterQuarters] = useState<string[]>([]);
  const [debouncedYears, setDebouncedYears] = useState<string[]>([]);
  const [debouncedQuarters, setDebouncedQuarters] = useState<string[]>([]);
  const [notesDialogOpen, setNotesDialogOpen] = useState(false);
  const [cashInDialogOpen, setCashInDialogOpen] = useState(false);
  const [cellCommentCount, setCellCommentCount] = useState(0);
  // Lifted from WeeklyReportTab so headline KPIs can scope to (current week → +weeksFuture).
  const [weeksFuture, setWeeksFuture] = useState<number>(8);
  // Lifted so the PDF export can scope to the same (weeksPast .. weeksFuture) viewport.
  const [weeksPast, setWeeksPast] = useState<number>(1);
  // Hydrate from global system_settings on mount. User edits after hydration are
  // session-only and never write back here — the global defaults are admin-managed.
  const didHydrateWeeksRef = useRef(false);
  useEffect(() => {
    if (didHydrateWeeksRef.current) return;
    didHydrateWeeksRef.current = true;
    (async () => {
      const { data, error } = await supabase
        .from('system_settings')
        .select('key,value')
        .in('key', ['cashflow.default_weeks_past', 'cashflow.default_weeks_future']);
      if (error || !data) return;
      for (const row of data) {
        const raw = (row as any).value;
        const n = typeof raw === 'number' ? raw : Number(raw);
        if (!Number.isFinite(n)) continue;
        if ((row as any).key === 'cashflow.default_weeks_past') setWeeksPast(n);
        if ((row as any).key === 'cashflow.default_weeks_future') setWeeksFuture(clampWeeksFuture(n));
      }
    })();
  }, []);

  // Entity (account) and Category filters for Configure-driven KPIs/charts/grid
  const [filterEntities, setFilterEntities] = useState<string[]>([]);
  const [filterCategories, setFilterCategories] = useState<string[]>([]);

  // Debounce filters by 200ms
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedYears(filterYears);
      setDebouncedQuarters(filterQuarters);
    }, 200);
    return () => clearTimeout(t);
  }, [filterYears, filterQuarters]);

  // Undo
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);

  // Activity log
  const [activityLog, setActivityLog] = useState<ActivityLogEntry[]>([]);
  const [activityLogOpen, setActivityLogOpen] = useState(false);
  const [currentUserName, setCurrentUserName] = useState<string>('Unknown user');

  // Resolve the signed-in user's display name once for activity log attribution.
  useEffect(() => {
    (async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;
        const { data: profile } = await supabase
          .from('profiles')
          .select('display_name, full_name, first_name, last_name')
          .eq('id', user.id)
          .maybeSingle();
        const p: any = profile || {};
        const composed =
          p.display_name ||
          p.full_name ||
          [p.first_name, p.last_name].filter(Boolean).join(' ').trim() ||
          user.email ||
          'Unknown user';
        setCurrentUserName(composed);
      } catch {
        /* best-effort */
      }
    })();
  }, []);

  // Plans
  const [planSnapshots, setPlanSnapshots] = useState<PlanSnapshot[]>([]);
  const [activePlanId, setActivePlanId] = useState<string | null>(null);

  // Export
  const [exportOpen, setExportOpen] = useState(false);
  const [archiveEntries, setArchiveEntries] = useState<ExportArchiveEntry[]>([]);

  // Data accessors — stable references (use enhancedDailyData so cash-in items flow through)
  const rawDaily = useMemo(() => normalizeDailyData(role === 'viewer' && sandboxDaily ? sandboxDaily : enhancedDailyData), [role, sandboxDaily, enhancedDailyData]);
  const computedWeekly = useMemo(() => normalizeWeeklyData(aggregateDailyToWeekly(rawDaily)), [rawDaily]);

  // Sequential weekly resolver with roll-forward chain.
  // Precedence per week:
  //   Beginning Cash = explicit beginningCash override
  //                  | else prior week's resolved Ending Cash (if any prior week exists)
  //                  | else computed base Beginning Cash
  //   Ending Cash    = explicit endingCash override
  //                  | else resolved Beginning Cash + Net Change
  // The resolved Ending Cash carries into the next week's Beginning Cash unless
  // that next week has its own explicit override (which starts a new chain).
  // SHARED SOURCE OF TRUTH — see financeWeeklyBalance.ts. /insights "12-Week
  // Cashflow Forecast" reads from the same builder. Do not inline an
  // equivalent here or the two surfaces will drift.
  const financeWeeklyBalance = useMemo(
    () => buildFinanceWeeklyBalance({ combinedScheduledItems, weeklyOverrides }),
    [combinedScheduledItems, weeklyOverrides],
  );
  const rawWeekly = financeWeeklyBalance.rawWeekly;
  const unfilteredWeeklyWithScheduled = financeWeeklyBalance.weeklyWithScheduled;

  // Apply Entity and Category filters to the scheduled (Configure) entries.
  // When neither filter is active, all entries pass through unchanged.
  const isConfigureFilterActive = filterEntities.length > 0 || filterCategories.length > 0;
  const filteredScheduledItems = useMemo(() => {
    if (!isConfigureFilterActive) return combinedScheduledItems;
    return (combinedScheduledItems || []).filter((e) => {
      // Migrate legacy parent storage so filtering is consistent with the grid.
      const cat = resolveCategoryToGridRow(e.category);
      const entityOk = filterEntities.length === 0 || filterEntities.includes(e.account);
      const categoryOk = filterCategories.length === 0 || filterCategories.includes(cat);
      return entityOk && categoryOk;
    });
  }, [combinedScheduledItems, filterEntities, filterCategories, isConfigureFilterActive]);

  // Build a zeroed shell of weekly entries (preserves week_ending, week_num, etc.)
  // so that when a Configure filter is active we show ONLY filtered Configure
  // values without inheriting daily-source receipts/disbursements.
  const zeroedWeeklyShell = useMemo<WeeklyData>(() => {
    const out: WeeklyData = {};
    for (const [k, v] of Object.entries(rawWeekly)) {
      const weekEnding = typeof (v as any).week_ending === 'string' ? (v as any).week_ending : k;
      // Historical (locked) weeks remain untouched even when Configure
      // filters are active.
      if (weekEnding <= LAST_HISTORICAL_WEEK_ENDING) {
        out[k] = { ...(v as any) };
        continue;
      }
      const begin = (v['BEGINNING CASH'] as number) || 0;
      out[k] = {
        ...v,
        // Zero out flow values; keep position/meta fields.
        'TOTAL RECEIPTS': 0,
        'TOTAL DISBURSEMENTS': 0,
        'NET CHANGE': 0,
        'BEGINNING CASH': begin,
        'ENDING CASH': begin,
      } as any;
      // Zero out any per-category line items inherited from rawWeekly so the
      // weekly grid only shows the filtered Configure rows.
      for (const key of Object.keys(out[k])) {
        const reserved = new Set([
          'BEGINNING CASH', 'ENDING CASH', "Add'l Liquidity (Delayed Draw)",
          'TOTAL CASH ON HAND', 'TOTAL RECEIPTS', 'TOTAL DISBURSEMENTS',
          'NET CHANGE', 'week_ending', 'week_num', 'Internal Transfers',
        ]);
        if (reserved.has(key)) continue;
        const val = (out[k] as any)[key];
        if (typeof val === 'number') (out[k] as any)[key] = 0;
      }
    }
    return out;
  }, [rawWeekly]);

  // Merge scheduled (filtered) cash flow entries into the weekly grid.
  const weeklyWithScheduled = useMemo<WeeklyData>(
    () =>
      isConfigureFilterActive
        ? mergeScheduledIntoWeekly(zeroedWeeklyShell, filteredScheduledItems, {
            lockHistoricalThrough: LAST_HISTORICAL_WEEK_ENDING,
            weeklyOverrides,
          })
        : // Unfiltered path: reuse the canonical series so /insights and
          // /finance render byte-identical ENDING CASH values.
          unfilteredWeeklyWithScheduled,
    [
      unfilteredWeeklyWithScheduled,
      zeroedWeeklyShell,
      filteredScheduledItems,
      isConfigureFilterActive,
      weeklyOverrides,
    ],
  );

  // Overlay Line of Credit availability onto the weekly data:
  //   - "Add'l Liquidity (Delayed Draw)" reflects total available LOC per week
  //   - Per-facility availability stashed under __loc_facilities for sub-rows
  //   - TOTAL CASH ON HAND recomputed = ENDING CASH + addl
  // Historical (locked) weeks are left alone.
  const weeklyWithLoc = useMemo<WeeklyData>(() => {
    if (!creditFacilities || creditFacilities.length === 0) return weeklyWithScheduled;
    const sortedKeys = Object.keys(weeklyWithScheduled).sort();
    if (sortedKeys.length === 0) return weeklyWithScheduled;
    const weekEndingByKey: Record<string, string> = {};
    for (const k of sortedKeys) {
      const we = (weeklyWithScheduled[k] as any)?.week_ending;
      weekEndingByKey[k] = typeof we === 'string' ? we : k;
    }
    const states = computeFacilityWeekStates(
      creditFacilities,
      filteredScheduledItems || [],
      sortedKeys,
      weekEndingByKey,
    );
    const out: WeeklyData = {};
    for (const k of sortedKeys) {
      const target = { ...(weeklyWithScheduled[k] as any) };
      const weekEnding = weekEndingByKey[k];
      const isHistorical = weekEnding <= LAST_HISTORICAL_WEEK_ENDING;
      const perFacility: Record<string, { name: string; available: number; drawn: number; active: boolean }> = {};
      let totalAvail = 0;
      for (const f of creditFacilities) {
        const s = states[f.id]?.[k];
        if (!s) continue;
        perFacility[f.id] = { name: f.name, available: s.available, drawn: s.drawn, active: s.active };
        if (s.active) totalAvail += s.available;
      }
      target.__loc_facilities = perFacility;
      // NOTE: Add'l Liquidity (Delayed Draw) is now a user-editable row whose
      // default cascades from the previous week's TOTAL CASH ON HAND. The
      // resolution + TOTAL CASH ON HAND recompute happens in a dedicated
      // pass below (see weeklyWithAddl) so the LOC overlay no longer stomps
      // user overrides. Per-facility availability is still surfaced via the
      // __loc_facilities sub-rows.
      void isHistorical;
      void totalAvail;
      out[k] = target;
    }
    return out;
  }, [weeklyWithScheduled, creditFacilities, filteredScheduledItems]);

  const rawSidebar = useMemo(() => normalizeSidebarData(role === 'viewer' && sandboxSidebar ? sandboxSidebar : sidebarData), [role, sandboxSidebar, sidebarData]);

  // Sum of all Configure-modal Cash-In entries with occurrences in the next 8 weeks (today → +56 days).
  const scheduledCashInNext8Weeks = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const end = new Date(today);
    end.setDate(end.getDate() + 56);
    let total = 0;
    const savedIds = new Set((scheduledItems || []).map((e) => e.id));
    for (const entry of combinedScheduledItems) {
      if (!savedIds.has(entry.id) || entry.flow_type !== 'cash_in') continue;
      const occurrences = generateOccurrences(entry, today, end);
      const base = Number(entry.amount) || 0;
      const v = entry.frequency_config?.variance_pct;
      for (const occ of occurrences) {
        total += applyVariance(base, v, `${entry.id || entry.category}:${occ}`);
      }
    }
    return total;
  }, [scheduledItems, combinedScheduledItems]);

  const availableYears = useMemo(() => getAvailableYears(rawDaily.dates), [rawDaily.dates]);

  // Distinct entities/categories present in Configure entries (preserve canonical ordering)
  const availableEntities = useMemo(() => {
    const present = new Set((scheduledItems || []).map((e) => e.account));
    const inOrder = (ACCOUNT_OPTIONS as readonly string[]).filter((a) => present.has(a));
    const extras = Array.from(present).filter((a) => !(ACCOUNT_OPTIONS as readonly string[]).includes(a)).sort();
    return [...inOrder, ...extras];
  }, [scheduledItems]);
  const availableCategories = useMemo(() => {
    const set = new Set<string>();
    for (const e of scheduledItems || []) {
      const cat = resolveCategoryToGridRow(e.category);
      set.add(cat);
    }
    return Array.from(set).sort();
  }, [scheduledItems]);

  // Filtered data using debounced values
  const filteredDaily = useMemo(() => filterDailyByPeriod(rawDaily, debouncedYears, debouncedQuarters), [rawDaily, debouncedYears, debouncedQuarters]);
  // Final pass: resolve Add'l Liquidity (Delayed Draw) per-week as
  //   override.addlLiquidity  ?? previous week's TOTAL CASH ON HAND
  // and recompute TOTAL CASH ON HAND = ENDING CASH + Add'l Liquidity.
  // Runs after the scheduled merge + LOC overlay so it sees the final
  // ENDING CASH and is not stomped by upstream recomputes.
  const weeklyWithAddl = useMemo<WeeklyData>(() => {
    const sortedKeys = Object.keys(weeklyWithLoc).sort();
    if (sortedKeys.length === 0) return weeklyWithLoc;
    const out: WeeklyData = {};
    let prevAddl: number | null = null;
    for (let i = 0; i < sortedKeys.length; i++) {
      const k = sortedKeys[i];
      const target = { ...(weeklyWithLoc[k] as any) };
      const ov = weeklyOverrides?.[k];
      const hasAddlOverride = ov?.addlLiquidity !== undefined && ov.addlLiquidity !== null;
      const seededAddl = Number(target["Add'l Liquidity (Delayed Draw)"]) || 0;
      const addl = hasAddlOverride
        ? Math.round(Number(ov!.addlLiquidity))
        : (prevAddl !== null ? Math.round(prevAddl) : Math.round(seededAddl));
      const ec = Number(target['ENDING CASH']) || 0;
      const total = Math.round(ec + addl);
      target["Add'l Liquidity (Delayed Draw)"] = addl;
      // Zero the legacy alias so the mergeScheduledIntoWeekly roll-forward
      // (which sums both keys) doesn't double-count on subsequent passes.
      target['Addl Liquidity Chase Tax Reserve MT Chk'] = 0;
      target['TOTAL CASH ON HAND'] = total;
      out[k] = target;
      prevAddl = addl;
    }
    return out;
  }, [weeklyWithLoc, weeklyOverrides]);

  const filteredWeekly = useMemo(() => filterWeeklyByPeriod(weeklyWithAddl, debouncedYears, debouncedQuarters), [weeklyWithAddl, debouncedYears, debouncedQuarters]);

  const setActiveData = useCallback((setter: 'daily' | 'sidebar', updater: (prev: any) => any) => {
    if (role === 'viewer') {
      if (setter === 'daily') setSandboxDaily(prev => normalizeDailyData(updater(normalizeDailyData(prev || dailyData))));
      if (setter === 'sidebar') setSandboxSidebar(prev => normalizeSidebarData(updater(normalizeSidebarData(prev || sidebarData))));
    } else {
      if (setter === 'daily') setDailyData(prev => normalizeDailyData(updater(normalizeDailyData(prev))));
      if (setter === 'sidebar') setSidebarData(prev => normalizeSidebarData(updater(normalizeSidebarData(prev))));
    }
  }, [role, dailyData, sidebarData]);

  const logAction = useCallback((action: string) => {
    setActivityLog(prev => [...prev, {
      timestamp: new Date().toISOString(),
      user: role === 'viewer' ? `${currentUserName} (sandbox)` : currentUserName,
      action,
    }]);
  }, [role, currentUserName]);

  const pushUndo = useCallback((description: string) => {
    // Capture a complete pre-image of every server-persisted slice that
    // a saved cash-flow edit can touch. This is what makes Undo *real*:
    //  - scheduled rows (recurring + one-time, incl. per-period
    //    amount_overrides used by the "For this Period Only" flow)
    //  - weekly cell overrides
    //  - credit facilities
    //  - daily/sidebar/recurring tags (already captured)
    // Non-material UI actions (opening modals, switching tabs, scrolling,
    // filter changes, passive refreshes) deliberately do NOT call
    // pushUndo, so they never enter the stack.
    setUndoStack(prev => [...prev.slice(-49), {
      description,
      dailyData: deepClone(dailyData),
      weeklyData: deepClone(weeklyData),
      sidebarData: deepClone(sidebarData),
      recurringTags: deepClone(recurringTags),
      scheduledItems: deepClone(scheduledItems || []),
      weeklyOverrides: deepClone(weeklyOverrides),
      creditFacilities: deepClone(creditFacilities),
    }]);
  }, [dailyData, weeklyData, sidebarData, recurringTags, scheduledItems, weeklyOverrides, creditFacilities]);

  const { add: addTransferRow, update: updateTransferRow, remove: removeTransferRow } = transferStore;

  const performUndo = useCallback(async () => {
    if (undoStack.length === 0) return;
    const snapshot = undoStack[undoStack.length - 1];
    setUndoStack(prev => prev.slice(0, -1));

    // A transfer change is reversed on its own record only.
    if ('transferChange' in snapshot) {
      const { before, after } = snapshot.transferChange;
      const ok = before && after
        ? await updateTransferRow(after.id, before)
        : after
          ? await removeTransferRow(after.id)
          : before
            ? !!(await addTransferRow(before, before.id))
            : false;
      if (!ok) {
        toast.error('Could not undo the transfer change');
        return;
      }
      broadcastRef.current('transfers');
      logAction(`Undo: ${snapshot.description}`);
      return;
    }

    // 1) Restore client-managed slices. The diff-guarded autosave
    //    effects (sidebar + daily blob) will persist these to the DB,
    //    refresh dependent grids/charts, and broadcast to live viewers.
    setDailyData(snapshot.dailyData);
    setSidebarData(snapshot.sidebarData);
    setRecurringTags(snapshot.recurringTags);
    if (snapshot.weeklyOverrides) setWeeklyOverrides(snapshot.weeklyOverrides as WeeklyOverrides);
    if (snapshot.creditFacilities) setCreditFacilities(snapshot.creditFacilities as CreditFacility[]);

    // 2) Restore server-side scheduled cash flows by diffing snapshot
    //    pre-image against the current rows. Adds since the snapshot →
    //    delete; edits → revert via update; deletes → re-insert with
    //    the original id so downstream references stay stable.
    try {
      if (company?.id && Array.isArray(snapshot.scheduledItems)) {
        const before: ScheduledCashFlow[] = snapshot.scheduledItems as ScheduledCashFlow[];
        const now = scheduledItems || [];
        const beforeById = new Map(before.filter(e => e.id).map(e => [e.id as string, e]));
        const nowById = new Map(now.filter(e => e.id).map(e => [e.id as string, e]));

        // Rows present now but absent in snapshot → user added them; delete.
        const idsToDelete = [...nowById.keys()].filter(id => !beforeById.has(id));
        if (idsToDelete.length > 0) {
          await supabase
            .from('scheduled_cash_flows' as any)
            .delete()
            .in('id', idsToDelete)
            .eq('company_id', company.id);
        }

        // Rows present in snapshot but missing now → user deleted them;
        // re-insert with their original id so the UI restores cleanly.
        const reinsertRows = before
          .filter(e => e.id && !nowById.has(e.id as string))
          .map(e => ({
            id: e.id,
            company_id: company.id,
            account: e.account,
            category: e.category,
            amount: e.amount,
            frequency_type: e.frequency_type,
            frequency_config: e.frequency_config || {},
            flow_type: e.flow_type,
            start_date: e.start_date,
            end_date: e.end_date,
            notes: e.notes,
          }));
        if (reinsertRows.length > 0) {
          await supabase.from('scheduled_cash_flows' as any).insert(reinsertRows as any);
        }

        // Rows present in both with any field drift → revert via update.
        // This covers both "Going Forward" (base amount / config drift)
        // and "For this Period Only" (amount_overrides map drift).
        const updates = before.filter(e => {
          if (!e.id) return false;
          const cur = nowById.get(e.id as string);
          if (!cur) return false;
          return JSON.stringify({
            account: cur.account, category: cur.category, amount: cur.amount,
            frequency_type: cur.frequency_type, frequency_config: cur.frequency_config || {},
            flow_type: cur.flow_type, start_date: cur.start_date, end_date: cur.end_date,
            notes: cur.notes,
          }) !== JSON.stringify({
            account: e.account, category: e.category, amount: e.amount,
            frequency_type: e.frequency_type, frequency_config: e.frequency_config || {},
            flow_type: e.flow_type, start_date: e.start_date, end_date: e.end_date,
            notes: e.notes,
          });
        });
        for (const e of updates) {
          await supabase
            .from('scheduled_cash_flows' as any)
            .update({
              account: e.account, category: e.category, amount: e.amount,
              frequency_type: e.frequency_type, frequency_config: e.frequency_config || {},
              flow_type: e.flow_type, start_date: e.start_date, end_date: e.end_date,
              notes: e.notes,
            })
            .eq('id', e.id as string)
            .eq('company_id', company.id);
        }

        if (idsToDelete.length || reinsertRows.length || updates.length) {
          await refreshScheduledItems();
          // Notify live viewers (no-op unless current user is in allowlist).
          broadcastRef.current('scheduled');
        }
      }
    } catch (err) {
      console.error('[CashFlowManager] performUndo scheduled restore failed', err);
    }

    logAction(`Undo: ${snapshot.description}`);
  }, [undoStack, logAction, company?.id, scheduledItems, refreshScheduledItems, addTransferRow, updateTransferRow, removeTransferRow]);

  // ---- Transfers between accounts (planning entries; no money moves) ----
  const recordTransferChange = (description: string, before: AccountTransfer | null, after: AccountTransfer | null) => {
    setUndoStack((prev) => [...prev.slice(-49), { description, transferChange: { before, after } }]);
    const t = (after ?? before)!;
    const date = t.frequency_config?.one_time_date || t.start_date;
    logAction(`${description}: ${formatAmountUsd(Number(t.amount))} from ${t.from_account} to ${t.to_account}${formatWeekOf(date)}`);
    broadcastRef.current('transfers');
  };

  const createTransfer = async (draft: TransferDraft) => {
    const saved = await addTransferRow(draft);
    if (!saved) return false;
    recordTransferChange('Added transfer', null, saved);
    return true;
  };

  const changeTransfer = async (before: AccountTransfer, draft: TransferDraft, kind: TransferChangeKind, date: string) => {
    if (!(await updateTransferRow(before.id, draft))) return false;
    const description = kind === 'series'
      ? 'Edited transfer'
      : `${kind === 'occurrence' ? 'Edited' : 'Deleted'} one transfer occurrence (${date})`;
    recordTransferChange(description, before, { ...before, ...draft, id: before.id });
    return true;
  };

  const deleteTransfer = async (before: AccountTransfer) => {
    if (!(await removeTransferRow(before.id))) return false;
    recordTransferChange('Deleted transfer', before, null);
    return true;
  };

  const handleRoleChange = useCallback((newRole: RoleMode) => {
    if (newRole === 'viewer' && role === 'admin') {
      setSandboxDaily(deepClone(dailyData));
      setSandboxSidebar(deepClone(sidebarData));
    }
    setRole(newRole);
  }, [role, dailyData, sidebarData]);

  const resetSandbox = useCallback(() => {
    setSandboxDaily(deepClone(dailyData));
    setSandboxSidebar(deepClone(sidebarData));
  }, [dailyData, sidebarData]);

  const toggleTheme = useCallback(() => {
    setTheme(prev => prev === 'dark' ? 'light' : 'dark');
  }, []);

  // KPIs scoped to the forward-looking window: current week → current week + weeksFuture.
  // Driven from `filteredWeekly` so Year / Quarter / Entity / Category filters and Configure
  // entries all flow through to the headline Cash In / Cash Out / Net Change tiles.
  const headlineKpis = useMemo(
    () => computeCashflowKpis(filteredWeekly, weeksFuture, weeksPast),
    [filteredWeekly, weeksFuture, weeksPast],
  );
  const { cashIn, cashOut, netChange, kpiRangeLabel, kpiWeekCount } = headlineKpis;

  // Peak / Low Ending Cash over the *visible* window (weeksPast → weeksFuture).
  // Mirrors the column window used by WeeklyReportTab so the chips, chart
  // markers, and warning banner all reflect the same forward-looking horizon.
  const cashThresholds = useCashThresholds();
  const CAUTION_THRESHOLD = cashThresholds.caution;
  const APPROACHING_THRESHOLD = cashThresholds.caution * 1.5;
  const { peakCash, lowCash } = headlineKpis;
  const lowCashBelowCaution = !!lowCash && lowCash.value < CAUTION_THRESHOLD;

  // Publish the visible grid so the Copilot chat can read the on-screen figures.
  useEffect(() => {
    const keys = [
      ...WEEKLY_ROW_ORDER.filter((r: any) => !r.isHeader && !String(r.key).startsWith('__')).map((r) => String(r.key)),
      ...customRows.receipts,
      ...customRows.disbursements,
    ];
    const disb = new Set<string>([
      ...WEEKLY_ROW_ORDER.filter((r: any) => r.section === 'disbursements').map((r) => String(r.key)),
      ...customRows.disbursements,
    ]);
    const snap = buildCashflowSnapshot(filteredWeekly as any, Array.from(new Set(keys)), disb, weeksPast, weeksFuture);
    setCashflowSnapshot(
      snap ? { ...snap, thresholds: { minimumLiquidity: cashThresholds.minLiquidity, caution: cashThresholds.caution } } : null,
    );
  }, [filteredWeekly, weeksPast, weeksFuture, customRows.receipts, customRows.disbursements, cashThresholds.minLiquidity, cashThresholds.caution]);
  useEffect(() => () => setCashflowSnapshot(null), []);

  const handleCellEdit = useCallback((rowKey: string, colIdx: number, value: number) => {
    pushUndo(`Edit daily cell: ${rowKey}, col ${colIdx}`);
    setActiveData('daily', (prev: DailyData) => {
      const next = deepClone(prev);
      if (next.rows[rowKey]) {
        next.rows[rowKey].values[colIdx] = value;
      }
      return next;
    });
    logAction(`Edit daily cell: ${rowKey}, col ${colIdx} → $${value.toFixed(0)}`);
  }, [pushUndo, setActiveData, logAction]);

  const handleRowRemove = useCallback((rowKey: string) => {
    pushUndo(`Remove row: ${rowKey}`);
    setActiveData('daily', (prev: DailyData) => {
      const next = deepClone(prev);
      delete next.rows[rowKey];
      return next;
    });
    logAction(`Remove row: ${rowKey}`);
  }, [pushUndo, setActiveData, logAction]);

  const handleRowAdd = useCallback((section: string, label: string, entity: string) => {
    pushUndo(`Add row: ${label}`);
    const newKey = `row_${Date.now()}`;
    setActiveData('daily', (prev: DailyData) => {
      const next = deepClone(prev);
      next.rows[newKey] = {
        label,
        entity,
        values: new Array(next.dates.length).fill(0),
      };
      return next;
    });
    logAction(`Add row: ${label} to ${section}`);
  }, [pushUndo, setActiveData, logAction]);

  const handleRowRename = useCallback((rowKey: string, newLabel: string) => {
    pushUndo(`Rename row: ${rowKey}`);
    setActiveData('daily', (prev: DailyData) => {
      const next = deepClone(prev);
      if (next.rows[rowKey]) next.rows[rowKey].label = newLabel;
      return next;
    });
    logAction(`Rename row ${rowKey} → ${newLabel}`);
  }, [pushUndo, setActiveData, logAction]);

  const handleRecurringTag = useCallback((rowKey: string, frequency: string, date: string) => {
    setRecurringTags(prev => [...prev.filter(t => t.rowKey !== rowKey), { rowKey, frequency: frequency as any, date }]);
  }, []);

  const handleSidebarEditItem = useCallback((index: number, field: string, value: string | number) => {
    pushUndo(`Edit Cash-In item: ${field}`);
    setActiveData('sidebar', (prev: SidebarData) => {
      const next = deepClone(prev);
      (next.cash_in_next_8_weeks[index] as any)[field] = value;
      return next;
    });
    logAction(`Edit Cash-In item ${index}: ${field}`);
  }, [pushUndo, setActiveData, logAction]);

  const handleSidebarRemoveItem = useCallback((index: number) => {
    pushUndo(`Remove Cash-In item`);
    setActiveData('sidebar', (prev: SidebarData) => {
      const next = deepClone(prev);
      next.cash_in_next_8_weeks.splice(index, 1);
      return next;
    });
    logAction(`Remove Cash-In item ${index}`);
  }, [pushUndo, setActiveData, logAction]);

  const handleSidebarAddItem = useCallback(() => {
    setAddCashInOpen(true);
  }, []);

  const handleCashInItemsAdded = useCallback(() => {
    refreshCashInItems();
    logAction('Added cash-in items from deals');
    broadcastRef.current('cash_in');
  }, [refreshCashInItems, logAction]);

  const handleRemoveCashInDbItem = useCallback(async (id: string) => {
    await removeCashInDbItem(id);
    logAction('Removed cash-in deal item');
    broadcastRef.current('cash_in');
  }, [removeCashInDbItem, logAction]);

  const handleNoteEdit = useCallback((index: number, value: string) => {
    pushUndo(`Edit note ${index}`);
    setActiveData('sidebar', (prev: SidebarData) => {
      const next = deepClone(prev);
      next.notes[index] = value;
      return next;
    });
    logAction(`Edit note ${index}`);
  }, [pushUndo, setActiveData, logAction]);

  const handleNoteRemove = useCallback((index: number) => {
    pushUndo(`Remove note`);
    setActiveData('sidebar', (prev: SidebarData) => {
      const next = deepClone(prev);
      next.notes.splice(index, 1);
      return next;
    });
    logAction(`Remove note ${index}`);
  }, [pushUndo, setActiveData, logAction]);

  const handleNoteAdd = useCallback(() => {
    pushUndo(`Add note`);
    setActiveData('sidebar', (prev: SidebarData) => {
      const next = deepClone(prev);
      next.notes.push('New note');
      return next;
    });
    logAction(`Add note`);
  }, [pushUndo, setActiveData, logAction]);

  const handleSavePlan = useCallback((name: string) => {
    const snapshot: PlanSnapshot = {
      id: Date.now().toString(),
      name,
      timestamp: new Date().toISOString(),
      weeklyData: deepClone(rawWeekly),
    };
    setPlanSnapshots(prev => [...prev, snapshot]);
    logAction(`Save plan: ${name}`);
  }, [rawWeekly, logAction]);

  // Set or clear a Beginning/Ending Cash override for a specific week.
  // Pass `value === null` to clear the override and revert to computed value.
  const handleWeeklyCashOverride = useCallback(
    (weekKey: string, field: 'beginningCash' | 'endingCash' | 'addlLiquidity', value: number | null) => {
      setWeeklyOverrides(prev => {
        const next = { ...prev };
        const current = { ...(next[weekKey] || {}) };
        if (value === null || Number.isNaN(value)) {
          delete current[field];
        } else {
          current[field] = Math.round(value);
        }
        if (
          current.beginningCash === undefined &&
          current.endingCash === undefined &&
          current.addlLiquidity === undefined
        ) {
          delete next[weekKey];
        } else {
          next[weekKey] = current;
        }
        return next;
      });
      const fieldLabel =
        field === 'beginningCash'
          ? 'Beginning Cash'
          : field === 'endingCash'
            ? 'Ending Cash'
            : "Add'l Liquidity";
      logAction(
        value === null
          ? `Clear ${fieldLabel} override (${weekKey})`
          : `Override ${fieldLabel} → ${value} (${weekKey})`
      );
    },
    [logAction]
  );

  const handleArchive = useCallback((entry: { title: string; flags: ExportFlag[]; notes: string; weekCount: number; dateRange: string }) => {
    setArchiveEntries(prev => [...prev, {
      id: Date.now().toString(),
      timestamp: new Date().toISOString(),
      ...entry,
    }]);
  }, []);

  const handleImportExcel = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleFileChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      importFile(file);
      e.target.value = '';
    }
  }, [importFile]);

  const handleOpenExport = useCallback(() => setExportOpen(true), []);
  const handleCloseExport = useCallback(() => setExportOpen(false), []);
  const handleOpenActivityLog = useCallback(() => setActivityLogOpen(true), []);
  const handleCloseActivityLog = useCallback(() => setActivityLogOpen(false), []);

  // Listen for the top-right "Export" button (rendered by DashboardModule into
  // `#finance-header-actions`). When it fires, build the SUPERSET PDF — same
  // weekly cash-flow table as the in-table Export PDF, plus a prepended KPI
  // summary row, active-filters line, and the two cash-flow charts rendered
  // light-mode at print DPI. The in-table Export PDF is unchanged.
  useEffect(() => {
    const onSupersetExport = () => {
      try {
        const visibleWeekKeys = Object.keys(filteredWeekly || {})
          .sort()
          .slice(0); // full sorted set; computeVisibleWeeks does the windowing
        const cashInNext8W =
          computeCashInTotal(rawSidebar, sidebarDbItems) + scheduledCashInNext8Weeks;
        generateSupersetCashFlowPdf({
          title: '5th Line Capital — Weekly Cash Flow Report',
          weeklyData: filteredWeekly,
          weeksPast,
          weeksFuture,
          customReceiptRows: customRows.receipts,
          customDisbursementRows: customRows.disbursements,
          kpis: {
            cashIn,
            cashOut,
            netChange,
            kpiRangeLabel,
            peakCash,
            lowCash,
          },
          filters: {
            years: filterYears,
            quarters: filterQuarters,
            entities: filterEntities,
            categories: filterCategories,
            cashInNext8WLabel: fmtShort(cashInNext8W),
          },
          visibleWeekKeys,
        }).catch((err) => console.error('Superset cash-flow PDF failed', err));
      } catch (err) {
        console.error('Superset cash-flow PDF failed', err);
      }
    };
    window.addEventListener('cashflow:superset-export', onSupersetExport as EventListener);
    return () =>
      window.removeEventListener('cashflow:superset-export', onSupersetExport as EventListener);
  }, [
    filteredWeekly, weeksPast, weeksFuture,
    customRows.receipts, customRows.disbursements,
    cashIn, cashOut, netChange, kpiRangeLabel, peakCash, lowCash,
    filterYears, filterQuarters, filterEntities, filterCategories,
    rawSidebar, sidebarDbItems, scheduledCashInNext8Weeks,
  ]);

  // Keyboard: Escape closes dialogs, Ctrl+Z for undo
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExportOpen(false);
        setActivityLogOpen(false);
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) {
        e.preventDefault();
        performUndo();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [performUndo]);

  // ---- By bank account (display only; never feeds the combined forecast) ----
  const todayISO = new Date().toISOString().split('T')[0];
  const accountBreakdown = useMemo(
    () =>
      buildAccountBreakdown({
        bankAccounts: bankStore.accounts,
        items: combinedScheduledItems,
        transfers: transferStore.items,
        weeks: forwardWeeks(unfilteredWeeklyWithScheduled, weeksFuture, todayISO),
        todayISO,
        combinedWeekly: unfilteredWeeklyWithScheduled,
      }),
    [bankStore.accounts, combinedScheduledItems, transferStore.items, unfilteredWeeklyWithScheduled, weeksFuture, todayISO],
  );
  const weekNumbers = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(unfilteredWeeklyWithScheduled).map(([key, e]) => [key, Number(e.week_num) || undefined]),
      ),
    [unfilteredWeeklyWithScheduled],
  );
  // Forecast weeks only; historical weeks keep their recorded transfer figures.
  const transferNet = useMemo(() => {
    const weeks = Object.entries(unfilteredWeeklyWithScheduled)
      .map(([weekKey, e]) => ({ weekKey, weekEnding: String(e.week_ending ?? weekKey) }))
      .filter((w) => w.weekEnding > LAST_HISTORICAL_WEEK_ENDING);
    const net = weeklyTransferNet(transferStore.items, weeks);
    return Object.fromEntries(weeks.map((w) => [w.weekKey, net[w.weekKey] ?? {}]));
  }, [unfilteredWeeklyWithScheduled, transferStore.items]);
  const accountWeekView = useMemo<AccountWeekView | null>(() => {
    if (!accountWeek) return null;
    const { rowKey, weekKey, transfersOnly } = accountWeek;
    if (transfersOnly) {
      const weekEnding = String(unfilteredWeeklyWithScheduled[weekKey]?.week_ending ?? weekKey);
      return {
        accountLabel: rowKey,
        account: rowKey,
        weekEnding,
        transfersOnly,
        movements: accountMovements([], transferStore.items, weekKey, weekEnding).filter((m) => m.account === rowKey),
      };
    }
    const row = accountBreakdown.rows.find((r) => r.key === rowKey);
    const index = row?.weeks.findIndex((w) => w.weekKey === weekKey) ?? -1;
    if (!row || index < 0) return null;
    const week = row.weeks[index];
    return {
      accountLabel: row.label,
      account: row.account,
      weekEnding: week.weekEnding,
      movements: week.movements,
      startBalance: index === 0 ? row.balanceNow : row.weeks[index - 1].endingBalance,
      endBalance: week.endingBalance,
    };
  }, [accountWeek, accountBreakdown, transferStore.items, unfilteredWeeklyWithScheduled]);

  const rowStructure = useMemo(() => {
    const base = isImported && importedRowStructure ? importedRowStructure : IMPORTED_ROW_STRUCTURE;
    const baseRows = base?.rows ?? [];
    const hasMtInStruct = baseRows.some(r => /M&T\s*Bank\s*Balance/i.test(r.label));
    if (hasMtInStruct) return { rows: baseRows };

    const rows = [...baseRows];
    const lastBeginIdx = rows.reduce((acc, r, i) => r.section === 'balance_begin' && !r.is_total ? i : acc, -1);
    if (lastBeginIdx >= 0) {
      rows.splice(lastBeginIdx + 1, 0, {
        row_num: 'mt_begin', label: 'M&T Bank Balance', entity: 'ALL',
        section: 'balance_begin', is_total: false, is_protected: false, indent: true,
      });
    }
    const lastEndIdx = rows.reduce((acc, r, i) => r.section === 'balance_end' && !r.is_total ? i : acc, -1);
    if (lastEndIdx >= 0) {
      rows.splice(lastEndIdx + 1, 0, {
        row_num: 'mt_end', label: 'M&T Bank Balance', entity: 'ALL',
        section: 'balance_end', is_total: false, is_protected: false, indent: true,
      });
    }
    return { rows };
  }, [isImported, importedRowStructure]);

  // Show skeleton while import data is loading
  if (isImportLoading && !isImported) {
    return <CashFlowSkeleton />;
  }

  return (
    <div className="cf-root" data-theme={theme}>
      <CashFlowHeader
        role={role}
        theme={theme}
        activeTab={activeTab}
        cashIn={cashIn}
        cashOut={cashOut}
        netChange={netChange}
        kpiRangeLabel={kpiRangeLabel}
        peakCash={peakCash}
        lowCash={lowCash}
        cautionThreshold={CAUTION_THRESHOLD}
        approachingThreshold={APPROACHING_THRESHOLD}
        undoCount={undoStack.length}
        activityCount={activityLog.length}
        onRoleChange={handleRoleChange}
        onThemeToggle={toggleTheme}
        onTabChange={setActiveTab}
        onUndo={performUndo}
        onOpenActivityLog={handleOpenActivityLog}
        onConfigureScheduled={() => setScheduledModalOpen(true)}
        filters={(
      <div className="cf-filter-bar cf-filter-bar-inline">
        <CashFlowFiltersMenu
          groups={[
            { key: 'year', label: 'Year', options: availableYears.map(String), selected: filterYears, onChange: setFilterYears },
            { key: 'quarter', label: 'Quarter', options: ['Q1', 'Q2', 'Q3', 'Q4'], selected: filterQuarters, onChange: setFilterQuarters },
            { key: 'entity', label: 'Entity', options: availableEntities, selected: filterEntities, onChange: setFilterEntities, searchable: true },
            { key: 'category', label: 'Category', options: availableCategories, selected: filterCategories, onChange: setFilterCategories, searchable: true },
          ]}
          onClearAll={() => {
            setFilterYears([]);
            setFilterQuarters([]);
            setFilterEntities([]);
            setFilterCategories([]);
          }}
        />
        {activeTab === 'daily' && (
          <span className="cf-filter-summary">
            {`${filteredDaily.dates.length} days`}
            {isConfigureFilterActive && (
              <span style={{ marginLeft: 8, opacity: 0.75 }}>
                · Configure-only: {filteredScheduledItems.length} entr{filteredScheduledItems.length === 1 ? 'y' : 'ies'}
              </span>
            )}
          </span>
        )}
        {activeTab === 'weekly' && isConfigureFilterActive && (
          <span className="cf-filter-summary" style={{ opacity: 0.75 }}>
            Configure-only: {filteredScheduledItems.length} entr{filteredScheduledItems.length === 1 ? 'y' : 'ies'}
          </span>
        )}
      </div>
        )}
      />

      {role === 'viewer' && (
        <div className="cf-viewer-banner">
          <span>My View Mode — changes are local to you and won't affect the team's model</span>
          <button onClick={resetSandbox}>Reset to Master</button>
        </div>
      )}

      {/* Hidden file input for Excel import */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,.xls"
        style={{ display: 'none' }}
        onChange={handleFileChange}
      />

      {/* Main content — only active tab renders */}
      {activeTab === 'daily' ? (
        <DailySourceTab
          data={filteredDaily}
          rowStructure={rowStructure}
          recurringTags={recurringTags}
          isAdmin={role === 'admin'}
          onCellEdit={handleCellEdit}
          onRowRemove={handleRowRemove}
          onRowAdd={handleRowAdd}
          onRowRename={handleRowRename}
          onRecurringTag={handleRecurringTag}
          onImportExcel={handleImportExcel}
          isImportLoading={isImportLoading}
        />
      ) : (
        <>
        {(offTrackExcluded.length > 0 || offTrackError) && (
          <p
            role="status"
            data-testid="cashflow-off-track-note"
            style={{ margin: '0 0 8px', fontSize: 12, opacity: 0.75 }}
          >
            {offTrackError
              ? 'Off Track deals could not be checked, so their fees may still be included.'
              : offTrackNote(offTrackExcluded)}
          </p>
        )}
        <WeeklyReportTab
          weeklyData={filteredWeekly}
          weeklyOverrides={weeklyOverrides}
          onCashOverride={handleWeeklyCashOverride}
          sidebarData={rawSidebar}
          sidebarDbItems={sidebarDbItems}
          theme={theme}
          isAdmin={role === 'admin'}
          planSnapshots={planSnapshots}
          activePlanId={activePlanId}
          onActivePlanChange={setActivePlanId}
          onSavePlan={handleSavePlan}
          onExport={handleOpenExport}
          onConfigureScheduled={() => setScheduledModalOpen(true)}
          scheduledItems={filteredScheduledItems}
          onSidebarEditItem={handleSidebarEditItem}
          onSidebarRemoveItem={handleSidebarRemoveItem}
          onSidebarAddItem={handleSidebarAddItem}
          onSidebarRemoveDbItem={handleRemoveCashInDbItem}
          onNoteEdit={handleNoteEdit}
          onNoteRemove={handleNoteRemove}
          onNoteAdd={handleNoteAdd}
          notesDialogOpen={notesDialogOpen}
          onNotesDialogOpenChange={setNotesDialogOpen}
          cashInDialogOpen={cashInDialogOpen}
          onCashInDialogOpenChange={setCashInDialogOpen}
          onCellCommentCountChange={setCellCommentCount}
          toolbarActions={(
            <>
              <button
                type="button"
                className="cf-pill"
                style={{ position: 'relative' }}
                onClick={() => setNotesDialogOpen(true)}
                title="Notes & Cell Comments"
              >
                <MessageSquare size={12} />
                <span>Notes</span>
                {cellCommentCount > 0 && (
                  <span aria-label={`${cellCommentCount} cell comments`} className="cf-pill-count">
                    {cellCommentCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                className="cf-pill"
                onClick={() => setScheduledModalOpen(true)}
                title="Configure scheduled payments & revenue"
              >
                Configure
              </button>
              {!readOnly && (
                <button
                  type="button"
                  className="cf-pill"
                  onClick={() => setTransferRequest({})}
                  title="Plan a transfer between your accounts"
                >
                  <ArrowRightLeft size={12} />
                  <span>Transfer</span>
                </button>
              )}
            </>
          )}
          transferNet={transferNet}
          onTransferCellClick={(account, weekKey) => setAccountWeek({ rowKey: account, weekKey, transfersOnly: true })}
          belowGrid={(
            <AccountBreakdownSection
              breakdown={accountBreakdown}
              weekNumbers={weekNumbers}
              error={bankStore.error}
              transfersError={transferStore.error}
              isLoading={bankStore.isLoading}
              onTransfer={readOnly ? undefined : () => setTransferRequest({})}
              onOpenWeek={(row, index) =>
                setAccountWeek({ rowKey: row.key, weekKey: row.weeks[index].weekKey, transfersOnly: false })
              }
            />
          )}
          weeksFuture={weeksFuture}
          onWeeksFutureChange={n => setWeeksFuture(clampWeeksFuture(n))}
          weeksPast={weeksPast}
          onWeeksPastChange={setWeeksPast}
          peakCash={peakCash}
          lowCash={lowCash}
          cautionThreshold={CAUTION_THRESHOLD}
          customReceiptRows={customRows.receipts}
          customDisbursementRows={customRows.disbursements}
          onAddCustomRow={(section, name) => addCustomRow(section, name)}
          onRemoveCustomRow={(section, name) => removeCustomRow(section, name)}
          onAddOneTimeEntry={async ({
            rowKey,
            rowLabel,
            weekKey,
            weekEnding,
            flowType,
            amount,
            description,
            account,
          }) => {
            // Pick a date inside the week — prefer the week-ending date so it
            // visibly lands in that column; fall back to the week-start key.
            const occDate = weekEnding || weekKey;
            pushUndo(`Add one-time ${flowType === 'cash_in' ? 'cash-in' : 'cash-out'}: ${rowLabel}`);
            // Use the dedicated single-insert path so this add can never
            // accidentally drop other entries (the previous "saveAll(full list)"
            // pattern was vulnerable to stale closures captured before another
            // add/save completed). The viewport (Weeks Past/Future) is purely
            // a render concern and never deletes underlying entries.
            const ok = await addScheduledItem({
              account: account || defaultAccountForCategory(gridRowToCanonicalCategory(rowKey)),
              // Persist the canonical category so the Configure modal's
              // dropdown shows the correct value (e.g. "Payroll Expense"
              // instead of the grid label "Payroll - Salaries"). At render
              // time, resolveCategoryToGridRow maps it back to the right row.
              category: gridRowToCanonicalCategory(rowKey),
              amount,
              frequency_type: 'one_time',
              frequency_config: { one_time_date: occDate },
              flow_type: flowType,
              start_date: occDate,
              end_date: null,
              notes: description || null,
            });
            if (ok) {
              logAction(
                `Added ${flowType === 'cash_in' ? 'cash-in' : 'cash-out'} entry: "${rowLabel} ${formatAmountUsd(amount)}"${formatWeekOf(occDate)}`,
              );
            }
            return ok;
          }}
          onUpdateScheduledEntry={async (id, patch) => {
            // Deal-projected rows (id prefix `deal:`) aren't stored in
            // scheduled_cash_flows; their per-occurrence excludes / series
            // truncation are persisted as deal cashflow overrides.
            if (id.startsWith('deal:')) {
              const cfg = patch.frequency_config as any;
              const excluded: string[] = Array.isArray(cfg?.excluded_dates) ? cfg.excluded_dates : [];
              const end_date = (patch as any).end_date as string | null | undefined;
              if (end_date && excluded.length > 0) {
                // Truncate from the boundary date forward; the date itself is excluded too.
                // Pick the latest excluded date as the cutoff (delete future flow).
                const cutoff = excluded[excluded.length - 1];
                const ok = await truncateDealSeries(id, cutoff);
                if (ok) logAction(`Deleted deal projection and future entries: ${id}`);
                return ok;
              }
              if (excluded.length > 0) {
                let ok = true;
                for (const d of excluded) {
                  // eslint-disable-next-line no-await-in-loop
                  ok = (await excludeDealOccurrence(id, d)) && ok;
                }
                if (ok) logAction(`Excluded deal projection occurrence: ${id}`);
                return ok;
              }
              // Manual date / amount move from the drilldown edit row.
              const movePatch: { date?: string; amount?: number } = {};
              if (typeof patch.start_date === 'string') movePatch.date = patch.start_date;
              if (typeof patch.amount === 'number') movePatch.amount = patch.amount;
              if (movePatch.date !== undefined || movePatch.amount !== undefined) {
                const ok = await setDealDateAmount(id, movePatch);
                if (ok) {
                  logAction(`Moved deal projection ${id}${movePatch.amount !== undefined ? ` ${formatAmountUsd(movePatch.amount)}` : ''}${formatWeekOf(movePatch.date)}`);
                  broadcastRef.current('scheduled');
                }
                return ok;
              }
              return false;
            }
            // Cash-in DB rows (id prefix `cashin:`) live in the
            // `cashflow_cash_in_items` table (Add Cash In modal). Map the
            // ScheduledCashFlow-shaped patch back to that table's columns.
            if (id.startsWith('cashin:')) {
              const realId = id.slice('cashin:'.length);
              const cashPatch: Record<string, any> = {};
              if (typeof patch.amount === 'number') cashPatch.amount = patch.amount;
              if (typeof patch.start_date === 'string') cashPatch.target_date = patch.start_date;
              if (typeof patch.notes === 'string' && patch.notes) {
                const cleanName = stripCashInFeeSuffix(patch.notes);
                if (cleanName) cashPatch.deal_name = cleanName;
              }
              const ok = await updateCashInDbItem(realId, cashPatch);
              if (ok) {
                {
                  const lbl = (patch.notes as string) || 'Cash-in entry';
                  logAction(
                    `Edited "${lbl} ${formatAmountUsd(Number(cashPatch.amount ?? 0))}"${formatWeekOf(cashPatch.target_date)}`,
                  );
                }
                broadcastRef.current('scheduled');
              }
              return ok;
            }
            const existing = (scheduledItems || []).find((e) => e.id === id);
            if (!existing) return false;
            pushUndo(`Edit entry: ${existing.category}`);
            const updated: ScheduledCashFlow = { ...existing, ...patch };
            const ok = await saveScheduledItems([updated], []);
            if (ok) {
              if (updated.account !== existing.account) {
                logAction(`Changed account for "${updated.category} ${formatAmountUsd(Number(updated.amount))}" from ${existing.account} to ${updated.account}`);
              }
              logAction(
                `Edited "${updated.category} ${formatAmountUsd(Number(updated.amount))}"${formatWeekOf(updated.start_date)}`,
              );
              broadcastRef.current('scheduled');
            }
            return ok;
          }}
          onDeleteScheduledEntry={async (id) => {
            // Deal-projected rows can't be hard-deleted (they're derived).
            // The drilldown will route delete actions through onUpdateScheduledEntry
            // with excluded_dates / end_date so we never reach here for them.
            if (id.startsWith('deal:')) return false;
            if (id.startsWith('cashin:')) {
              const realId = id.slice('cashin:'.length);
              await removeCashInDbItem(realId);
              broadcastRef.current('scheduled');
              return true;
            }
            const existing = (scheduledItems || []).find((e) => e.id === id);
            pushUndo(`Delete entry: ${existing?.category || id}`);
            const ok = await saveScheduledItems([], [id]);
            if (ok) {
              if (existing) {
                logAction(
                  `Deleted "${existing.category} ${formatAmountUsd(Number(existing.amount))}"${formatWeekOf(existing.start_date)}`,
                );
              }
              broadcastRef.current('scheduled');
            }
            return ok;
          }}
        />
        </>
      )}


      {/* Modals — only mounted when open */}
      {exportOpen && (
        <ExportModal
          open={exportOpen}
          weeklyData={filteredWeekly}
          weeksPast={weeksPast}
          weeksFuture={weeksFuture}
          customReceiptRows={customRows.receipts}
          customDisbursementRows={customRows.disbursements}
          onClose={handleCloseExport}
          onArchive={handleArchive}
        />
      )}
      {activityLogOpen && (
        <ActivityLogDialog
          open={activityLogOpen}
          entries={activityLog}
          onClose={handleCloseActivityLog}
        />
      )}
      {scheduledModalOpen && (
        <ScheduledCashFlowsModal
          open={scheduledModalOpen}
          initialEntries={scheduledItems}
          onClose={() => setScheduledModalOpen(false)}
          cashInCategories={(() => {
            // Source: visible Line item rows under "Cash Receipts" in the
            // Cash Flow table. Excludes header/summary/system rows
            // (BEGINNING/ENDING CASH, NET CHANGE, TOTAL CASH ON HAND,
            // CASH RECEIPTS / CASH DISBURSEMENTS headers, Internal
            // Transfers, Add Row footers, parents, spacers, LOC sub-rows,
            // transfer accounts).
            const items = WEEKLY_ROW_ORDER
              .filter((r) =>
                r.section === 'receipts' &&
                !r.isHeader &&
                !r.isSpacer &&
                !r.isParent &&
                !r.isAddRowFooter &&
                !r.isTransferAccount &&
                !r.isLocFacility &&
                !r.isNetChange,
              )
              .map((r) => r.label || r.key)
              .filter((l) => !l.startsWith('__'));
            return [...items, ...customRows.receipts];
          })()}
          cashOutCategories={(() => {
            const items = WEEKLY_ROW_ORDER
              .filter((r) =>
                r.section === 'disbursements' &&
                !r.isHeader &&
                !r.isSpacer &&
                !r.isParent &&
                !r.isAddRowFooter &&
                !r.isTransferAccount &&
                !r.isLocFacility &&
                !r.isNetChange,
              )
              .map((r) => r.label || r.key)
              .filter((l) => !l.startsWith('__'));
            return [...items, ...customRows.disbursements];
          })()}
          creditFacilities={creditFacilities}
          onCreditFacilitiesChange={(next) => {
            pushUndo('Update credit facilities');
            setCreditFacilities(next);
            logAction(`Updated credit facilities (${next.length} configured)`);
          }}
          onSave={async (entries, deleteIds) => {
            pushUndo(`Update scheduled cash flows`);
            const previous = new Map((scheduledItems || []).map((e) => [e.id, e]));
            const ok = await saveScheduledItems(entries, deleteIds);
            if (ok) {
              for (const entry of entries) {
                const before = previous.get(entry.id);
                if (before && before.account !== entry.account) {
                  logAction(`Changed account for "${entry.category} ${formatAmountUsd(Number(entry.amount))}" from ${before.account} to ${entry.account}`);
                }
              }
              logAction(
                `Updated scheduled cash flows (${entries.length} kept, ${deleteIds.length} removed)`,
              );
              broadcastRef.current('scheduled');
            }
            return ok;
          }}
          transfersSection={(
            <TransfersList transfers={transferStore.items} error={transferStore.error} onOpen={setTransferRequest} />
          )}
          onOpenCashInPanel={() => setCashInDialogOpen(true)}
          cashInNext8WTotal={computeCashInTotal(rawSidebar, sidebarDbItems)}
        />
      )}
      {accountWeek && accountWeekView && (
        <AccountWeekDialog
          view={accountWeekView}
          readOnly={readOnly}
          onClose={() => setAccountWeek(null)}
          onTransfer={(direction) => {
            const account = accountWeekView.account!;
            const date = accountWeekView.weekEnding;
            setAccountWeek(null);
            setTransferRequest({
              initial: direction === 'in' ? { to_account: account, date } : { from_account: account, date },
            });
          }}
          onEditTransfer={(id, date) => {
            const transfer = transferStore.items.find((t) => t.id === id);
            if (!transfer) return;
            setAccountWeek(null);
            setTransferRequest({ transfer, occurrenceDate: date });
          }}
        />
      )}
      {transferRequest && (
        <TransferFormDialog
          request={transferRequest}
          onClose={() => setTransferRequest(null)}
          bankAccounts={bankStore.accounts}
          bankError={bankStore.error}
          items={combinedScheduledItems}
          transfers={transferStore.items}
          todayISO={todayISO}
          onCreate={createTransfer}
          onUpdate={changeTransfer}
          onDelete={deleteTransfer}
        />
      )}
      {addCashInOpen && (
        <AddCashInModal
          open={addCashInOpen}
          onClose={() => setAddCashInOpen(false)}
          onItemsAdded={handleCashInItemsAdded}
        />
      )}
    </div>
  );
}
