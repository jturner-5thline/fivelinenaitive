import { Pencil } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { formatAccountMoney, formatDayLabel, type AccountMovement } from './accountBreakdown';

export interface AccountWeekView {
  accountLabel: string;
  /** Set only for the six planning accounts, which can take transfers. */
  account: string | null;
  weekEnding: string;
  movements: AccountMovement[];
  /** Omitted for accounts without a QuickBooks balance. */
  startBalance?: number | null;
  endBalance?: number | null;
  /** The weekly grid's transfer rows list transfers only. */
  transfersOnly?: boolean;
}

interface Props {
  view: AccountWeekView;
  readOnly?: boolean;
  onClose: () => void;
  onTransfer: (direction: 'in' | 'out') => void;
  onEditTransfer: (transferId: string, date: string) => void;
}

const money = (value: number) => (
  <span className={`tabular-nums ${value < 0 ? 'text-red-500' : ''}`}>{formatAccountMoney(value)}</span>
);

/** The lines behind one account and week. */
export function AccountWeekDialog({ view, readOnly, onClose, onTransfer, onEditTransfer }: Props) {
  const hasBalances = view.startBalance !== null && view.startBalance !== undefined;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{view.accountLabel}</DialogTitle>
          <DialogDescription>
            Week ending {formatDayLabel(view.weekEnding, true)}
            {view.transfersOnly ? ' · transfers' : ''}
          </DialogDescription>
        </DialogHeader>

        {hasBalances && (
          <div className="flex justify-between text-sm">
            <span className="text-muted-foreground">Balance going in</span>
            {money(view.startBalance as number)}
          </div>
        )}

        {view.movements.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">
            Nothing scheduled for this account in this week.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted/60">
                <tr className="text-left">
                  <th className="px-3 py-2 font-medium">Date</th>
                  <th className="px-3 py-2 font-medium">Description</th>
                  <th className="px-3 py-2 font-medium">Category</th>
                  <th className="px-3 py-2 font-medium text-right">Amount</th>
                  <th className="w-10"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {view.movements.map((m, index) => (
                  <tr key={`${m.sourceId}-${m.date}-${index}`} className="border-t border-border">
                    <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">{formatDayLabel(m.date, true)}</td>
                    <td className="px-3 py-2">{m.description}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{m.category}</td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">{money(m.amount)}</td>
                    <td className="px-1">
                      {!readOnly && (m.kind === 'transfer_in' || m.kind === 'transfer_out') && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          aria-label={`Edit transfer on ${formatDayLabel(m.date, true)}`}
                          onClick={() => onEditTransfer(m.sourceId, m.date)}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {hasBalances && view.endBalance !== null && view.endBalance !== undefined && (
          <div className="flex justify-between text-sm font-semibold">
            <span>Ending balance</span>
            {money(view.endBalance)}
          </div>
        )}

        {view.account && !readOnly && (
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => onTransfer('in')}>Transfer in</Button>
            <Button variant="outline" onClick={() => onTransfer('out')}>Transfer out</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
