import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { InlineEditField } from '@/components/ui/inline-edit-field';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { formatUSDFromDollars } from '@/lib/formatters/currency';
import { useDealLenderTerms, useUpdateDealLenderTerms } from '@/hooks/useDealLenderTerms';
import {
  FACILITY_TYPES,
  formatPercentNumber,
  formatTermSummary,
  hasAnyTerm,
  parseAmountInput,
  parseNumberInput,
  type LenderTerms,
  type TermColumn,
} from '@/lib/deals/termSheet';

const NONE = '__none__';
const labelClass = 'text-[10px] font-semibold uppercase tracking-wider text-muted-foreground';
const fieldBox = 'mt-1 fs-field rounded-md border px-1.5 py-1 text-sm';

type Changes = Partial<Pick<LenderTerms, TermColumn>>;

function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn('min-w-0', className)}>
      <Label className={labelClass}>{label}</Label>
      {children}
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <p className="mb-2 text-[11px] font-medium text-foreground/80">{title}</p>
      <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">{children}</div>
    </div>
  );
}

interface Props {
  dealId: string;
  dealLenderId: string;
  /** True when the funding source is at the Term Sheets stage — the section then starts expanded. */
  isTermSheetStage: boolean;
}

/**
 * Structured term-sheet fields for one funding source on a deal. Each field
 * saves on its own; untouched fields are never rewritten.
 */
export function LenderTermSheetSection({ dealId, dealLenderId, isTermSheetStage }: Props) {
  const { data, isLoading, isError } = useDealLenderTerms(dealId);
  const update = useUpdateDealLenderTerms(dealId);
  const [userOpen, setUserOpen] = useState<boolean | null>(null);

  const terms = data?.[dealLenderId];
  const open = userOpen ?? (isTermSheetStage || hasAnyTerm(terms));
  const summary = formatTermSummary(terms);

  const save = (changes: Changes) => update.mutateAsync({ dealLenderId, changes });
  const saveQuietly = (changes: Changes) => {
    save(changes).catch((err: unknown) =>
      toast.error('Failed to save', { description: err instanceof Error ? err.message : 'Could not save change' }),
    );
  };

  const textField = (label: string, column: TermColumn, placeholder: string, className?: string) => (
    <Field label={label} className={className}>
      <div className={fieldBox}>
        <InlineEditField
          value={(terms?.[column] as string | null) ?? ''}
          fieldName={label}
          placeholder={placeholder}
          onSave={async (value) => { await save({ [column]: value.trim() === '' ? null : value.trim() } as Changes); }}
        />
      </div>
    </Field>
  );

  const numberField = (label: string, column: TermColumn, opts: { suffix: string; placeholder: string; integer?: boolean }) => {
    const raw = formatPercentNumber(terms?.[column] as number | null);
    return (
      <Field label={label}>
        <div className={fieldBox}>
          <InlineEditField
            value={raw ? `${raw}${opts.suffix}` : ''}
            editValue={raw}
            fieldName={label}
            placeholder={opts.placeholder}
            sanitizeInput={(next) => next.replace(opts.integer ? /[^\d]/g : /[^\d.]/g, '')}
            onSave={async (value) => {
              const parsed = parseNumberInput(value);
              if (parsed === undefined) throw new Error(`${label} must be a number.`);
              await save({ [column]: parsed } as Changes);
            }}
          />
        </div>
      </Field>
    );
  };

  const yesNoField = (label: string, column: 'personal_guarantee' | 'warrants') => {
    const current = terms?.[column];
    return (
      <Field label={label}>
        <Select
          value={current === true ? 'yes' : current === false ? 'no' : NONE}
          onValueChange={(v) => saveQuietly({ [column]: v === NONE ? null : v === 'yes' } as Changes)}
        >
          <SelectTrigger aria-label={label} className="mt-1 h-8 w-full min-w-0 fs-field text-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>Not set</SelectItem>
            <SelectItem value="yes">Yes</SelectItem>
            <SelectItem value="no">No</SelectItem>
          </SelectContent>
        </Select>
      </Field>
    );
  };

  const facilityOptions: string[] = [...FACILITY_TYPES];
  if (terms?.facility_type && !facilityOptions.includes(terms.facility_type)) facilityOptions.push(terms.facility_type);
  const rateType = terms?.rate_type ?? null;

  return (
    <Collapsible open={open} onOpenChange={setUserOpen} className="fs-panel rounded-lg border" data-testid="lender-term-sheet">
      <CollapsibleTrigger className="flex w-full items-center justify-between gap-2 p-3.5 text-left">
        <div className="min-w-0">
          <span className={labelClass}>Term Sheet</span>
          {!open && summary && <p className="mt-1 truncate text-xs text-foreground/80">{summary}</p>}
          {!open && !summary && !isLoading && <p className="mt-1 text-xs italic text-muted-foreground">No terms recorded</p>}
        </div>
        <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="space-y-4 px-3.5 pb-3.5">
          {isError ? (
            <p className="text-xs text-warning">Term sheet details could not be loaded. Close and reopen this funding source to retry.</p>
          ) : isLoading || !terms ? (
            <p className="text-xs italic text-muted-foreground">Loading terms…</p>
          ) : (
            <>
              <Group title="Structure">
                <Field label="Facility type">
                  <Select
                    value={terms.facility_type ?? NONE}
                    onValueChange={(v) => saveQuietly({ facility_type: v === NONE ? null : v })}
                  >
                    <SelectTrigger aria-label="Facility type" className="mt-1 h-8 w-full min-w-0 fs-field text-sm [&>span]:truncate">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Not set</SelectItem>
                      {facilityOptions.map((option) => (
                        <SelectItem key={option} value={option}>{option}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="Amount">
                  <div className={fieldBox}>
                    <InlineEditField
                      value={terms.quote_amount != null ? formatUSDFromDollars(Number(terms.quote_amount)) : ''}
                      editValue={terms.quote_amount != null ? String(Number(terms.quote_amount)) : ''}
                      fieldName="Amount"
                      placeholder="e.g. 2,000,000"
                      onSave={async (value) => {
                        const parsed = parseAmountInput(value);
                        if (parsed === undefined) throw new Error('Amount must be a dollar figure, e.g. 2,000,000 or 2MM.');
                        await save({ quote_amount: parsed });
                      }}
                    />
                  </div>
                </Field>
                {textField('Tranches', 'tranches', 'e.g. $1.5MM at close + $1MM delayed draw', 'col-span-2')}
                {textField('Maturity', 'quote_term', 'e.g. 36 months')}
                {numberField('Interest-only', 'interest_only_months', { suffix: ' mo', placeholder: 'Months', integer: true })}
              </Group>

              <Group title="Pricing">
                <Field label="Rate type" className="col-span-2">
                  <Select
                    value={rateType ?? NONE}
                    onValueChange={(v) => saveQuietly({ rate_type: v === NONE ? null : v })}
                  >
                    <SelectTrigger aria-label="Rate type" className="mt-1 h-8 w-full min-w-0 fs-field text-sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Not set</SelectItem>
                      <SelectItem value="fixed">Fixed</SelectItem>
                      <SelectItem value="floating">Floating</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                {rateType === 'floating' ? (
                  <>
                    {textField('Index', 'rate_index', 'e.g. SOFR, Prime')}
                    {numberField('Spread', 'rate_spread', { suffix: '%', placeholder: '%' })}
                    {numberField('All-in rate (if known)', 'quote_rate', { suffix: '%', placeholder: '%' })}
                  </>
                ) : (
                  numberField(rateType === 'fixed' ? 'Fixed rate' : 'Rate', 'quote_rate', { suffix: '%', placeholder: '%' })
                )}
                {numberField('Origination fee', 'origination_fee', { suffix: '%', placeholder: '%' })}
                {numberField('Unused line fee', 'unused_line_fee', { suffix: '%', placeholder: '%' })}
                {numberField('Exit fee', 'exit_fee', { suffix: '%', placeholder: '%' })}
                {textField('Prepayment', 'prepayment_terms', 'e.g. 3/2/1%', 'col-span-2')}
              </Group>

              <Group title="Structure & protections">
                {numberField('Advance rate', 'advance_rate', { suffix: '%', placeholder: '%' })}
                {yesNoField('Personal guarantee', 'personal_guarantee')}
                {textField('Covenants', 'covenants', 'e.g. 1.25x FCCR, $500K min liquidity', 'col-span-2')}
                {yesNoField('Warrants', 'warrants')}
                {textField('Warrant coverage', 'warrant_coverage', 'e.g. 2% of loan amount')}
              </Group>
            </>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** One-line term summary under a funding source's name on the deal's lender list. */
export function LenderTermSummary({ dealId, dealLenderId, className }: { dealId: string; dealLenderId: string; className?: string }) {
  const { data } = useDealLenderTerms(dealId);
  const summary = formatTermSummary(data?.[dealLenderId]);
  if (!summary) return null;
  return (
    <span data-testid="lender-term-summary" title={summary} className={cn('block truncate text-[11px] text-muted-foreground', className)}>
      {summary}
    </span>
  );
}
