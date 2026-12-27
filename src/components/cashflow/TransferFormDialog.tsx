import { useMemo, useState } from 'react';
import { ArrowUpDown, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ACCOUNT_OPTIONS, DAY_OF_WEEK_LABELS, type ScheduledCashFlow } from './scheduledCashFlows';
import {
  addDays,
  formatAccountMoney,
  formatDayLabel,
  matchBankAccounts,
  projectedBalanceAt,
  transferOccurrences,
  transferSchedule,
  validateTransfer,
  weekOf,
  withOccurrenceChange,
  withOccurrenceDeleted,
  type AccountTransfer,
  type BankAccountRecord,
  type TransferDraft,
  type TransferOccurrence,
  type TransferRepeat,
} from './accountBreakdown';

export interface TransferRequest {
  /** Set when editing an existing transfer. */
  transfer?: AccountTransfer;
  /** The occurrence the user clicked, for a recurring transfer. */
  occurrenceDate?: string;
  initial?: { from_account?: string; to_account?: string; date?: string };
  confirmDelete?: boolean;
}

export type TransferChangeKind = 'series' | 'occurrence' | 'occurrence_deleted';

interface Props {
  request: TransferRequest;
  onClose: () => void;
  bankAccounts: BankAccountRecord[];
  bankError: string | null;
  items: ScheduledCashFlow[];
  transfers: AccountTransfer[];
  todayISO: string;
  onCreate: (draft: TransferDraft) => Promise<boolean>;
  onUpdate: (before: AccountTransfer, draft: TransferDraft, kind: TransferChangeKind, date: string) => Promise<boolean>;
  onDelete: (before: AccountTransfer) => Promise<boolean>;
}

const REPEAT_LABELS: Record<TransferRepeat, string> = {
  one_time: 'Does not repeat',
  weekly: 'Weekly',
  monthly_day: 'Monthly on the same day',
  monthly_first: 'Monthly, first weekday',
  monthly_last: 'Monthly, last weekday',
};

const weekdayOf = (iso: string) => new Date(`${iso}T00:00:00`).getDay();

export function TransferFormDialog({
  request,
  onClose,
  bankAccounts,
  bankError,
  items,
  transfers,
  todayISO,
  onCreate,
  onUpdate,
  onDelete,
}: Props) {
  const existing = request.transfer;
  const recurring = !!existing && existing.frequency_type !== 'one_time';

  const occurrences = useMemo<TransferOccurrence[]>(() => {
    if (!existing || existing.frequency_type === 'one_time') return [];
    const around = request.occurrenceDate ?? todayISO;
    const from = addDays(around < todayISO ? around : todayISO, -90);
    const to = addDays(around > todayISO ? around : todayISO, 400);
    return transferOccurrences(existing, from, to);
  }, [existing, request.occurrenceDate, todayISO]);

  const initialOccurrence =
    occurrences.find((o) => o.date === request.occurrenceDate) ??
    occurrences.find((o) => o.date > todayISO) ??
    occurrences[occurrences.length - 1];

  const [scope, setScope] = useState<'occurrence' | 'series'>(
    recurring && request.occurrenceDate && initialOccurrence ? 'occurrence' : 'series',
  );
  const [occurrenceDate, setOccurrenceDate] = useState(initialOccurrence?.date ?? '');
  const occurrence = occurrences.find((o) => o.date === occurrenceDate);
  const oneOccurrence = scope === 'occurrence' && !!occurrence;

  const seriesDate =
    (existing?.frequency_type === 'one_time' ? existing.frequency_config.one_time_date : existing?.start_date) ??
    request.initial?.date ??
    addDays(todayISO, 1);

  const [from, setFrom] = useState(existing?.from_account ?? request.initial?.from_account ?? '');
  const [to, setTo] = useState(existing?.to_account ?? request.initial?.to_account ?? '');
  const [amount, setAmount] = useState(
    existing ? String(oneOccurrence ? occurrence!.amount : existing.amount) : '',
  );
  const [date, setDate] = useState(oneOccurrence ? occurrence!.date : seriesDate);
  const [repeats, setRepeats] = useState<TransferRepeat>((existing?.frequency_type as TransferRepeat) ?? 'one_time');
  const [weekday, setWeekday] = useState<number>(
    existing?.frequency_config.day_of_week ??
      existing?.frequency_config.ordinal_day_of_week ??
      weekdayOf(seriesDate),
  );
  const [endDate, setEndDate] = useState(existing?.end_date ?? '');
  const [note, setNote] = useState(existing?.notes ?? '');
  const [deleting, setDeleting] = useState(!!request.confirmDelete);
  const [saving, setSaving] = useState(false);

  const chooseScope = (next: 'occurrence' | 'series', pick = occurrenceDate) => {
    if (!existing) return;
    const chosen = occurrences.find((o) => o.date === pick);
    setScope(next);
    setOccurrenceDate(pick);
    const single = next === 'occurrence' && !!chosen;
    setAmount(String(single ? chosen!.amount : existing.amount));
    setDate(single ? chosen!.date : seriesDate);
  };

  const changeDate = (next: string) => {
    // The weekday follows the date until the user picks a different one.
    if (next && date && weekday === weekdayOf(date)) setWeekday(weekdayOf(next));
    setDate(next);
  };

  const numericAmount = Number(amount);

  const draft = useMemo<TransferDraft>(() => {
    const base = { from_account: from, to_account: to, notes: note.trim() || null };
    if (oneOccurrence && existing) {
      return {
        ...base,
        from_account: existing.from_account,
        to_account: existing.to_account,
        notes: existing.notes,
        amount: Number(existing.amount),
        frequency_type: existing.frequency_type,
        frequency_config: date
          ? withOccurrenceChange(existing, occurrence!, { date, amount: numericAmount })
          : existing.frequency_config,
        start_date: existing.start_date,
        end_date: existing.end_date,
      };
    }
    const schedule = transferSchedule(repeats, date, weekday, endDate || null);
    // Keep one-off changes only while the series still produces the same dates.
    const sameDates =
      !!existing &&
      existing.frequency_type === repeats &&
      existing.start_date === schedule.start_date &&
      existing.frequency_config.day_of_week === schedule.frequency_config.day_of_week &&
      existing.frequency_config.ordinal_day_of_week === schedule.frequency_config.ordinal_day_of_week;
    if (sameDates && repeats !== 'one_time') {
      const { excluded_dates, date_overrides, amount_overrides } = existing.frequency_config;
      schedule.frequency_config = {
        ...schedule.frequency_config,
        ...(excluded_dates ? { excluded_dates } : {}),
        ...(date_overrides ? { date_overrides } : {}),
        ...(amount_overrides ? { amount_overrides } : {}),
      };
    }
    return { ...base, amount: numericAmount, ...schedule };
  }, [from, to, note, oneOccurrence, existing, occurrence, date, numericAmount, repeats, weekday, endDate]);

  /** Projected balances at the end of the transfer's week, without and with it. */
  const preview = useMemo(() => {
    if (!date || !(numericAmount > 0)) return null;
    const record: AccountTransfer = { ...draft, id: existing?.id ?? 'draft', company_id: existing?.company_id ?? '' };
    const firstDate = oneOccurrence
      ? date
      : transferOccurrences(record, addDays(todayISO, 1), addDays(date > todayISO ? date : todayISO, 400))[0]?.date ?? date;
    const others = transfers.filter((t) => t.id !== existing?.id);
    const input = { bankAccounts, items, todayISO };
    const known = new Set(matchBankAccounts(bankAccounts).filter((r) => r.balanceNow !== null).map((r) => r.account));
    const side = (account: string) =>
      !account || !known.has(account as never)
        ? { account, inQuickbooks: false, before: null, after: null }
        : {
            account,
            inQuickbooks: true,
            before: projectedBalanceAt(account, firstDate, { ...input, transfers: others }),
            after: projectedBalanceAt(account, firstDate, { ...input, transfers: from === to ? others : [...others, record] }),
          };
    return { week: weekOf(firstDate), past: firstDate <= todayISO, sides: [side(from), side(to)] };
  }, [draft, date, numericAmount, existing, oneOccurrence, todayISO, transfers, bankAccounts, items, from, to]);

  const fromSide = preview?.sides[0];
  const goesNegative = !!fromSide && fromSide.after !== null && fromSide.after < 0;

  const save = async () => {
    const problem = validateTransfer(draft) ?? (oneOccurrence && !(numericAmount > 0 && date) ? 'Enter a date and an amount' : null);
    if (problem) {
      toast.error(problem);
      return;
    }
    setSaving(true);
    const ok = existing
      ? await onUpdate(existing, draft, oneOccurrence ? 'occurrence' : 'series', oneOccurrence ? date : '')
      : await onCreate(draft);
    setSaving(false);
    if (ok) {
      toast.success('Transfer saved');
      onClose();
    } else toast.error('Could not save the transfer');
  };

  const removeOne = async () => {
    if (!existing || !occurrence) return;
    setSaving(true);
    const ok = await onUpdate(
      existing,
      { ...existing, frequency_config: withOccurrenceDeleted(existing, occurrence.originalDate) },
      'occurrence_deleted',
      occurrence.date,
    );
    setSaving(false);
    if (ok) {
      toast.success('Occurrence deleted');
      onClose();
    } else toast.error('Could not delete the occurrence');
  };

  const removeAll = async () => {
    if (!existing) return;
    setSaving(true);
    const ok = await onDelete(existing);
    setSaving(false);
    if (ok) {
      toast.success('Transfer deleted');
      onClose();
    } else toast.error('Could not delete the transfer');
  };

  const accountSelect = (label: string, value: string, onChange: (v: string) => void) => (
    <div className="space-y-1">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <Select value={value} onValueChange={onChange} disabled={oneOccurrence}>
        <SelectTrigger className="h-9" aria-label={label}>
          <SelectValue placeholder="Choose account" />
        </SelectTrigger>
        <SelectContent>
          {ACCOUNT_OPTIONS.map((a) => (
            <SelectItem key={a} value={a}>{a}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );

  const occurrencePicker = (
    <Select value={occurrenceDate} onValueChange={(v) => chooseScope(scope, v)}>
      <SelectTrigger className="h-9" aria-label="Occurrence">
        <SelectValue placeholder="Choose date" />
      </SelectTrigger>
      <SelectContent>
        {occurrences.map((o) => (
          <SelectItem key={o.date} value={o.date}>
            {formatDayLabel(o.date, true)} · {formatAccountMoney(o.amount)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-w-md max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{deleting ? 'Delete transfer' : existing ? 'Edit transfer' : 'Transfer between accounts'}</DialogTitle>
          <DialogDescription>Planning entry only. It moves no real money.</DialogDescription>
        </DialogHeader>

        {deleting && existing ? (
          <div className="space-y-3">
            <p className="text-sm">
              {formatAccountMoney(Number(existing.amount))} from {existing.from_account} to {existing.to_account}
            </p>
            {recurring && occurrences.length > 0 && occurrencePicker}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
              {recurring && occurrence && (
                <Button variant="outline" onClick={removeOne} disabled={saving}>Delete only this occurrence</Button>
              )}
              <Button variant="destructive" onClick={removeAll} disabled={saving}>
                {recurring ? 'Delete whole series' : 'Delete transfer'}
              </Button>
            </div>
          </div>
        ) : (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            {recurring && occurrences.length > 0 && (
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">Change</Label>
                  <Select value={scope} onValueChange={(v) => chooseScope(v as 'occurrence' | 'series')}>
                    <SelectTrigger className="h-9" aria-label="Change"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="occurrence">One occurrence</SelectItem>
                      <SelectItem value="series">Whole series</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {oneOccurrence && (
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">Occurrence</Label>
                    {occurrencePicker}
                  </div>
                )}
              </div>
            )}

            {accountSelect('From', from, setFrom)}
            <div className="flex justify-center">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 gap-1 text-xs"
                disabled={oneOccurrence}
                onClick={() => {
                  setFrom(to);
                  setTo(from);
                }}
              >
                <ArrowUpDown className="h-3.5 w-3.5" /> Swap
              </Button>
            </div>
            {accountSelect('To', to, setTo)}

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label htmlFor="transfer-amount" className="text-xs text-muted-foreground">Amount</Label>
                <Input
                  id="transfer-amount"
                  type="number"
                  min={0}
                  step="0.01"
                  autoFocus={!existing}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="h-9 text-right tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="transfer-date" className="text-xs text-muted-foreground">
                  {!oneOccurrence && repeats !== 'one_time' ? 'Start date' : 'Date'}
                </Label>
                <Input id="transfer-date" type="date" value={date} onChange={(e) => changeDate(e.target.value)} className="h-9" />
              </div>
            </div>

            {!oneOccurrence && (
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">Repeats</Label>
                  <Select value={repeats} onValueChange={(v) => setRepeats(v as TransferRepeat)}>
                    <SelectTrigger className="h-9" aria-label="Repeats"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {(Object.keys(REPEAT_LABELS) as TransferRepeat[]).map((key) => (
                        <SelectItem key={key} value={key}>{REPEAT_LABELS[key]}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {(repeats === 'weekly' || repeats === 'monthly_first' || repeats === 'monthly_last') && (
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">Weekday</Label>
                    <Select value={String(weekday)} onValueChange={(v) => setWeekday(Number(v))}>
                      <SelectTrigger className="h-9" aria-label="Weekday"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {DAY_OF_WEEK_LABELS.map((label, index) => (
                          <SelectItem key={label} value={String(index)}>{label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                {repeats !== 'one_time' && (
                  <div className="space-y-1">
                    <Label htmlFor="transfer-end" className="text-xs text-muted-foreground">Ends (optional)</Label>
                    <Input id="transfer-end" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="h-9" />
                  </div>
                )}
              </div>
            )}

            {!oneOccurrence && (
              <div className="space-y-1">
                <Label htmlFor="transfer-note" className="text-xs text-muted-foreground">Note</Label>
                <Input id="transfer-note" value={note} onChange={(e) => setNote(e.target.value)} className="h-9" />
              </div>
            )}

            {bankError && <p className="text-xs text-red-500">{bankError} Projected balances are unavailable.</p>}
            {!bankError && preview && (
              <div className="rounded-md border border-border p-2 text-xs" data-testid="transfer-preview">
                <div className="mb-1 text-muted-foreground">
                  Projected balance, week ending {formatDayLabel(preview.week.weekEnding, true)}
                </div>
                {preview.sides.filter((s) => s.account).map((s, index) => (
                  <div key={`${s.account}-${index}`} className="flex justify-between gap-2 py-0.5">
                    <span>{s.account}</span>
                    {s.inQuickbooks ? (
                      <span className="tabular-nums">
                        <span className={s.before! < 0 ? 'text-red-500' : ''}>{formatAccountMoney(s.before!)}</span>
                        {' → '}
                        <span className={s.after! < 0 ? 'text-red-500' : ''}>{formatAccountMoney(s.after!)}</span>
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Not in QuickBooks</span>
                    )}
                  </div>
                ))}
                {preview.past && (
                  <div className="mt-1 text-muted-foreground">
                    Dated today or earlier, so projected balances don't change.
                  </div>
                )}
              </div>
            )}
            {goesNegative && (
              <p role="alert" className="text-xs text-amber-500">
                This would take {from} below zero. You can still save.
              </p>
            )}
            {oneOccurrence && (
              <p className="text-xs text-muted-foreground">
                Only the date and amount of this occurrence change. Choose Whole series to change accounts or the note.
              </p>
            )}

            <div className="flex items-center gap-2 pt-1">
              {existing && (
                <Button type="button" variant="ghost" className="gap-1 text-red-500" onClick={() => setDeleting(true)} disabled={saving}>
                  <Trash2 className="h-3.5 w-3.5" /> Delete
                </Button>
              )}
              <div className="ml-auto flex gap-2">
                <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
                <Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save transfer'}</Button>
              </div>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
