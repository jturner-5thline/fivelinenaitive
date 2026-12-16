import { describe, it, expect, vi } from 'vitest';
import { extractFirmBankAccounts, fetchFirmLiquiditySnapshot, lastCompletedCashMonthEnd } from './firmLiquiditySnapshot';
import type { AnySupabase } from './stageQueries';
import { CASH_ENTITIES } from './cashBalanceByEntity';

describe('Firm Liquidity month-end source', () => {
  it('uses November, not today or the reporting selector, during December', () => {
    expect(lastCompletedCashMonthEnd(new Date('2026-12-16T23:12:00Z'))).toBe('2026-11-30');
  });
  it('handles January rollover and the business timezone at month boundaries', () => {
    expect(lastCompletedCashMonthEnd(new Date('2027-01-15T12:00:00Z'))).toBe('2026-12-31');
    expect(lastCompletedCashMonthEnd(new Date('2026-12-01T02:00:00Z'))).toBe('2026-10-31');
  });
  it('reads individual stored bank balances and excludes other accounts', () => {
    const account = (name: string, value: string) => ({ type: 'Data', ColData: [{ value: name }, { value }] });
    const report = { Rows: { Row: [{ Rows: { Row: [
      account('Chase outside bank section', '999'),
      { group: 'BankAccounts', Rows: { Row: [account('Chase Checking #8630', '-2971.34'), account('M&T Checking', '1048.42'), account('Tax Reserve', '99')] } },
    ] } }] } };
    expect(extractFirmBankAccounts(report)).toEqual([{ accountName: 'Chase Checking #8630', balance: -2971.34 }, { accountName: 'M&T Checking', balance: 1048.42 }]);
  });
  it('never substitutes zero for a missing or unparseable balance', () => {
    expect(extractFirmBankAccounts(null)).toEqual([]);
    expect(extractFirmBankAccounts({ Rows: { Row: [{ group: 'BankAccounts', Rows: { Row: [{ type: 'Data', ColData: [{ value: 'Chase' }, { value: '' }] }] } }] } })).toEqual([{ accountName: 'Chase', balance: null }]);
  });
  it('reads only the completed month, rejects pre-close copies, and leaves missing entities unavailable', async () => {
    const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), range: vi.fn() };
    const report = (value: string) => ({ Rows: { Row: [{ group: 'BankAccounts', Rows: { Row: [{ type: 'Data', ColData: [{ value: 'Chase Checking #8630' }, { value }] }] } }] } });
    query.range.mockResolvedValueOnce({ data: [
      { id: 'early', realm_id: CASH_ENTITIES[0].realmId, period_end: '2026-11-30', synced_at: '2026-11-29T12:00:00Z', report_data: report('999') },
      { id: 'closed', realm_id: CASH_ENTITIES[0].realmId, period_end: '2026-11-30', synced_at: '2026-12-10T12:00:00Z', report_data: report('-2971.34') },
    ], error: null }).mockResolvedValueOnce({ data: [], error: null });
    const from = vi.fn().mockReturnValue(query);
    const rows = await fetchFirmLiquiditySnapshot({ from } as unknown as AnySupabase, new Date('2026-12-16T23:12:00Z'));
    expect(from).toHaveBeenCalledWith('quickbooks_reports');
    expect(query.eq).toHaveBeenCalledWith('period_end', '2026-11-30');
    expect(rows.find(row => row.realm_id === CASH_ENTITIES[0].realmId)?.balance).toBe(-2971.34);
    expect(rows.filter(row => row.balance === null)).toHaveLength(3);
    expect(rows.filter(row => row.balance === null).every(row => row.note === 'No QBO balance sheet for this month-end')).toBe(true);
    expect(query.range).toHaveBeenNthCalledWith(2, 2, 101);
  });
  it('surfaces a denied caller read rather than bypassing access or inventing balances', async () => {
    const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), range: vi.fn().mockResolvedValue({ data: null, error: { message: 'permission denied' } }) };
    await expect(fetchFirmLiquiditySnapshot({ from: () => query } as unknown as AnySupabase)).rejects.toThrow('permission denied');
  });
});