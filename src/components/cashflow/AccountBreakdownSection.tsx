import { useEffect, useState } from 'react';
import { ArrowRightLeft, ChevronDown, ChevronRight, Info } from 'lucide-react';
import {
  formatAccountMoney,
  formatDayLabel,
  type AccountBalanceRow,
  type AccountBreakdown,
  type AccountWeek,
} from './accountBreakdown';

const COLLAPSE_KEY = 'cf:byAccountCollapsed';
export const DIFFERENCE_NOTE =
  'The combined forecast rolls forward from a typed-in balance. This table starts from QuickBooks.';

interface Props {
  breakdown: AccountBreakdown;
  weekNumbers: Record<string, number | undefined>;
  error: string | null;
  transfersError: string | null;
  isLoading: boolean;
  /** Omitted in read-only views. */
  onTransfer?: () => void;
  onOpenWeek: (row: AccountBalanceRow, weekIndex: number) => void;
}

const tone = (value: number | null) => (value !== null && value < 0 ? 'cf-val-neg' : undefined);
const money = (value: number | null) => (value === null ? '—' : formatAccountMoney(value));

function syncedLabel(iso: string | null): string {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return 'Balances from QuickBooks';
  const when = d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  return `Balances from QuickBooks, last synced ${when}`;
}

/** Collapsible "By bank account" table below the weekly grid. */
export function AccountBreakdownSection({
  breakdown,
  weekNumbers,
  error,
  transfersError,
  isLoading,
  onTransfer,
  onOpenWeek,
}: Props) {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem(COLLAPSE_KEY) === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem(COLLAPSE_KEY, collapsed ? '1' : '0');
    } catch {
      /* ignore */
    }
  }, [collapsed]);

  const { weeks, rows, total, combinedEndingCash, difference } = breakdown;
  const offBooks = rows.filter((r) => r.balanceNow === null && r.weeks.some((w) => w.movements.length > 0));

  const weekCell = (row: AccountBalanceRow, week: AccountWeek, index: number) => (
    <td key={week.weekKey} className={tone(week.endingBalance)}>
      <button
        type="button"
        className="w-full cursor-pointer bg-transparent"
        aria-label={`${row.label}, week ending ${formatDayLabel(week.weekEnding, true)}: ${money(week.endingBalance)}`}
        onClick={() => onOpenWeek(row, index)}
      >
        {money(week.endingBalance)}
      </button>
    </td>
  );

  return (
    <section className="cf-table-card" style={{ marginTop: 12 }} aria-label="By bank account">
      <div className="flex flex-wrap items-center justify-between gap-2" style={{ marginBottom: collapsed ? 0 : 8 }}>
        <button
          type="button"
          className="flex items-center gap-1.5 text-sm font-semibold"
          style={{ color: 'var(--color-text)' }}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((c) => !c)}
        >
          {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
          By bank account
        </button>
        {onTransfer && (
          <button type="button" className="cf-pill" onClick={onTransfer}>
            <ArrowRightLeft size={12} />
            <span>Transfer</span>
          </button>
        )}
      </div>

      {!collapsed && (
        error ? (
          <p role="alert" style={{ color: 'var(--color-negative)', fontSize: 'var(--text-xs)' }}>{error}</p>
        ) : isLoading ? (
          <p style={{ color: 'var(--color-text-muted)', fontSize: 'var(--text-xs)' }}>Loading bank balances…</p>
        ) : (
          <>
            <p style={{ color: 'var(--color-text-faint)', fontSize: 'var(--text-xs)', marginBottom: 8 }}>
              {syncedLabel(breakdown.lastSyncedAt)}
            </p>
            {transfersError && (
              <p role="alert" style={{ color: 'var(--color-negative)', fontSize: 'var(--text-xs)', marginBottom: 8 }}>
                {transfersError} Balances below leave them out.
              </p>
            )}
            <div className="cf-grid-wrap" style={{ maxHeight: 'none' }}>
              <table className="cf-grid cf-account-grid">
                <thead>
                  <tr>
                    <th className="cf-label-col">Account</th>
                    <th>Balance now</th>
                    {weeks.map((w) => (
                      <th key={w.weekKey}>
                        <div>{weekNumbers[w.weekKey] ? `Wk ${weekNumbers[w.weekKey]}` : 'Week ending'}</div>
                        <div style={{ fontSize: 9 }}>{formatDayLabel(w.weekEnding)}</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.key}>
                      <td className="cf-label-col" title={row.quickbooksName ?? undefined}>{row.label}</td>
                      <td className={tone(row.balanceNow)}>
                        {row.balanceNow === null ? (
                          <span style={{ color: 'var(--color-text-faint)' }}>Not in QuickBooks</span>
                        ) : (
                          formatAccountMoney(row.balanceNow)
                        )}
                      </td>
                      {row.weeks.map((week, i) => weekCell(row, week, i))}
                    </tr>
                  ))}
                  <tr className="cf-total-row">
                    <td className="cf-label-col">Total</td>
                    <td className={tone(total.balanceNow)}>{formatAccountMoney(total.balanceNow)}</td>
                    {total.endingBalances.map((v, i) => (
                      <td key={weeks[i].weekKey} className={tone(v)}>{formatAccountMoney(v)}</td>
                    ))}
                  </tr>
                  <tr>
                    <td className="cf-label-col">Combined forecast</td>
                    <td>—</td>
                    {combinedEndingCash.map((v, i) => (
                      <td key={weeks[i].weekKey} className={tone(v)}>{money(v)}</td>
                    ))}
                  </tr>
                  <tr>
                    <td className="cf-label-col">
                      <span className="inline-flex items-center gap-1" title={DIFFERENCE_NOTE}>
                        Difference
                        <span tabIndex={0} role="img" aria-label={DIFFERENCE_NOTE}>
                          <Info size={12} />
                        </span>
                      </span>
                    </td>
                    <td>—</td>
                    {difference.map((v, i) => (
                      <td key={weeks[i].weekKey} className={tone(v)}>{money(v)}</td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>

            {offBooks.length > 0 && (
              <div style={{ marginTop: 12, fontSize: 'var(--text-xs)' }}>
                <div className="font-semibold">Scheduled on accounts not in QuickBooks (not in the total)</div>
                <ul>
                  {offBooks.flatMap((row) =>
                    row.weeks.flatMap((w) =>
                      w.movements.map((m, i) => (
                        <li key={`${row.key}-${m.sourceId}-${m.date}-${i}`} className="flex flex-wrap gap-x-3 py-0.5">
                          <span>{row.label}</span>
                          <span>{formatDayLabel(m.date, true)}</span>
                          <span>{m.description}</span>
                          <span className={m.amount < 0 ? 'text-red-500' : ''}>{formatAccountMoney(m.amount)}</span>
                        </li>
                      )),
                    ),
                  )}
                </ul>
              </div>
            )}
          </>
        )
      )}
    </section>
  );
}
