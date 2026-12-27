import { ArrowRightLeft, Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { describeSchedule, formatAccountMoney, type AccountTransfer } from './accountBreakdown';
import type { TransferRequest } from './TransferFormDialog';

interface Props {
  transfers: AccountTransfer[];
  error: string | null;
  onOpen: (request: TransferRequest) => void;
}

/** The Transfers block inside the Configure pop-up. Its changes save right away. */
export function TransfersList({ transfers, error, onOpen }: Props) {
  return (
    <section className="mb-6 rounded-xl border border-border bg-muted/20 p-4" aria-label="Transfers">
      <div className="flex items-center justify-between gap-3 mb-2">
        <div>
          <h3 className="text-sm font-semibold flex items-center gap-1.5">
            <ArrowRightLeft className="h-3.5 w-3.5" />
            Transfers
          </h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Planned moves between your accounts. They save right away and move no real money.
          </p>
        </div>
        <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => onOpen({})}>
          <Plus className="h-4 w-4" />
          Add Transfer
        </Button>
      </div>
      {error ? (
        <p className="text-xs text-red-500">{error}</p>
      ) : transfers.length === 0 ? (
        <p className="text-xs text-muted-foreground italic">No transfers planned.</p>
      ) : (
        <ul className="divide-y divide-border">
          {transfers.map((t) => (
            <li key={t.id} className="flex items-center gap-3 py-2 text-sm">
              <span className="min-w-0 flex-1">
                <span className="font-medium">{t.from_account} → {t.to_account}</span>
                <span className="block text-xs text-muted-foreground truncate">
                  {describeSchedule(t)}
                  {t.notes ? ` · ${t.notes}` : ''}
                </span>
              </span>
              <span className="tabular-nums">{formatAccountMoney(Number(t.amount))}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                aria-label={`Edit transfer from ${t.from_account} to ${t.to_account}`}
                onClick={() => onOpen({ transfer: t })}
              >
                <Pencil className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-red-500"
                aria-label={`Delete transfer from ${t.from_account} to ${t.to_account}`}
                onClick={() => onOpen({ transfer: t, confirmDelete: true })}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
