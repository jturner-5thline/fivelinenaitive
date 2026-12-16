import { CASH_ENTITIES, cashLocalDate, cashMonthEnd, pickCashSources, type BalanceSheetMeta } from './cashBalanceByEntity';
import type { AnySupabase } from './stageQueries';

interface ReportRow {
  group?: string;
  type?: string;
  Header?: { ColData?: { value?: string }[] };
  ColData?: { value?: string }[];
  Rows?: { Row?: ReportRow[] };
}
interface StoredSheet extends BalanceSheetMeta { report_data: unknown }

export function lastCompletedCashMonthEnd(now: Date = new Date()): string {
  const today = cashLocalDate(now);
  const previous = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, 0));
  return cashMonthEnd(previous.toISOString().slice(0, 7));
}

/** Only the existing Chase/M&T bank-account cohort, using stored month-end figures. */
export function extractFirmBankAccounts(report: unknown): { accountName: string; balance: number | null }[] {
  const result: { accountName: string; balance: number | null }[] = [];
  const visit = (rows: ReportRow[] | undefined, inBank = false) => {
    for (const row of rows ?? []) {
      const bank = inBank || row.group === 'BankAccounts' || row.Header?.ColData?.[0]?.value?.toLowerCase() === 'bank accounts';
      const name = row.ColData?.[0]?.value ?? '';
      if (bank && row.type === 'Data' && /chase|m\s*&\s*t/i.test(name)) {
        const raw = row.ColData?.[1]?.value;
        const value = raw?.trim() ? Number(raw.replace(/,/g, '')) : NaN;
        result.push({ accountName: name, balance: Number.isFinite(value) ? value : null });
      }
      visit(row.Rows?.Row, bank);
    }
  };
  visit((report as { Rows?: { Row?: ReportRow[] } } | null)?.Rows?.Row);
  return result;
}

export async function fetchFirmLiquiditySnapshot(sb: AnySupabase, now: Date = new Date()) {
  const periodEnd = lastCompletedCashMonthEnd(now);
  const reports: StoredSheet[] = [];
  for (let offset = 0; ; ) {
    const { data, error } = await sb.from('quickbooks_reports')
      .select('id, realm_id, period_end, synced_at, report_data')
      .eq('report_type', 'balance_sheet').eq('period_end', periodEnd)
      .in('realm_id', CASH_ENTITIES.map(entity => entity.realmId))
      .order('id').range(offset, offset + 99);
    if (error) throw new Error(error.message);
    if (!data?.length) break;
    reports.push(...data);
    offset += data.length;
  }
  const sources = pickCashSources(reports, now);
  return CASH_ENTITIES.flatMap(entity => {
    const source = sources.get(`${entity.realmId}:${periodEnd.slice(0, 7)}`);
    const report = reports.find(row => row.id === source?.id);
    const accounts = extractFirmBankAccounts(report?.report_data);
    const rows = accounts.length ? accounts : [{ accountName: '—', balance: null }];
    return rows.map(account => ({
      ...account,
      name: `${entity.name}${/m\s*&\s*t/i.test(account.accountName) ? ' (M&T)' : ''}`,
      realm_id: entity.realmId,
      updated_at: source?.synced_at ?? null,
      period_end: periodEnd,
      note: !source ? 'No QBO balance sheet for this month-end' : account.balance === null ? 'No QBO bank-account balance for this month-end' : null,
    }));
  }).sort((a, b) => (b.balance ?? -Infinity) - (a.balance ?? -Infinity));
}