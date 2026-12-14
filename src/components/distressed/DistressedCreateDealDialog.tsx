import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { FIFTH_LINE_COMPANY_ID } from '@/hooks/useNaitivePipelineAccess';
import { parseAmountToNumber, formatAmountWithCommas } from '@/utils/currencyFormat';
import { CurrentLenderPicker } from './CurrentLenderPicker';
import { SaleAgentContactField } from './SaleAgentContactField';
import { cn } from '@/lib/utils';
import { DISTRESSED_DEAL_CLASS, DISTRESSED_DEFAULT_STAGE_ID } from '@/lib/distressedDebtPipeline';
import { applyDistressedDebtOpenItemsWith } from '@/lib/distressedDebtOpenItems';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  DISTRESSED_DEAL_SIZE_LABEL, DISTRESSED_DEFAULT_FEE_PERCENT, DISTRESSED_FEE_LABEL, DISTRESSED_FIELDS, normalizeSaleTypes, type DistressedFieldDef, type DistressedFieldValue,
} from '@/config/pipelineFieldSchemas';

/** Turns what was typed or picked into the value saved for a Distressed Debt field; blank or unreadable = not set. */
export function parseDistressedFieldInput(field: DistressedFieldDef, raw: string | string[]): DistressedFieldValue {
  if (field.type === 'multi-select') return normalizeSaleTypes(raw);
  const t = (Array.isArray(raw) ? raw[0] ?? '' : raw).trim();
  if (!t) return null;
  if (field.type === 'select' || field.type === 'text' || field.type === 'contact') return t;
  if (field.type === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : null;
  const n = Number(t.replace(/[$,%\s]/g, ''));
  if (!Number.isFinite(n)) return null;
  if (n < 0 && !field.allowNegative) return null;
  return n;
}

interface Props { pipelineId: string | null; onCreated: () => void; trigger: React.ReactNode }

export function DistressedCreateDealDialog({ pipelineId, onCreated, trigger }: Props) {
  const [open, setOpen] = useState(false);
  const [company, setCompany] = useState('');
  const [amount, setAmount] = useState('');
  const [owner, setOwner] = useState('');
  const [narrative, setNarrative] = useState('');
  const [lender, setLender] = useState<{ id: string; name: string } | null>(null);
  const [fee, setFee] = useState(String(DISTRESSED_DEFAULT_FEE_PERCENT));
  const [extra, setExtra] = useState<Record<string, string | string[]>>({});
  const [saving, setSaving] = useState(false);

  const reset = () => { setCompany(''); setAmount(''); setOwner(''); setNarrative(''); setLender(null); setFee(String(DISTRESSED_DEFAULT_FEE_PERCENT)); setExtra({}); };

  const submit = async () => {
    if (!company.trim()) { toast.error('Company name is required'); return; }
    if (!pipelineId) { toast.error('Pipeline is still loading'); return; }
    const feeNumber = fee.trim() === '' ? DISTRESSED_DEFAULT_FEE_PERCENT : Number(fee);
    if (!Number.isFinite(feeNumber) || feeNumber < 0 || feeNumber > 100) { toast.error('Our Fee must be between 0 and 100%'); return; }
    const extraColumns: Record<string, DistressedFieldValue> = {};
    for (const f of DISTRESSED_FIELDS) extraColumns[f.dbColumn] = parseDistressedFieldInput(f, extra[f.key] ?? '');
    setSaving(true);
    const { data: { user } } = await supabase.auth.getUser();
    const { data: created, error } = await supabase.from('deals').insert({
      company: company.trim(),
      value: parseAmountToNumber(amount) || 0,
      deal_owner: owner.trim() || null,
      manager: owner.trim() || '',
      narrative: narrative.trim() || null,
      stage: DISTRESSED_DEFAULT_STAGE_ID,
      pipeline_id: pipelineId,
      company_id: FIFTH_LINE_COMPANY_ID,
      deal_class: DISTRESSED_DEAL_CLASS,
      current_lender_id: lender?.id ?? null,
      current_lender_name: lender?.name ?? null,
      success_fee_percent: feeNumber,
      ...extraColumns,
      user_id: user?.id,
    } as any).select('id, created_at').single();
    if (error) { setSaving(false); toast.error(error.message); return; }
    // Starting Open Items for this pipeline: Needs List + Q&A.
    let itemsError: string | null = null;
    if (created?.id && user?.id) {
      const r = await applyDistressedDebtOpenItemsWith(supabase, created.id, user.id, created.created_at ? new Date(created.created_at) : new Date());
      itemsError = r.error;
    }
    setSaving(false);
    if (itemsError) toast.warning('Deal created, but the starting open items could not be added. Use Apply Checklist on the deal to add them.');
    else toast.success('Deal created');
    reset();
    setOpen(false);
    onCreated();
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>New Distressed Debt Deal</DialogTitle></DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2 space-y-1"><Label>Company *</Label><Input value={company} onChange={(e) => setCompany(e.target.value)} /></div>
          <div className="space-y-1"><Label>{DISTRESSED_DEAL_SIZE_LABEL}</Label><Input value={amount} inputMode="decimal" placeholder="$0" onChange={(e) => setAmount(formatAmountWithCommas(e.target.value))} /></div>
          <div className="space-y-1"><Label>Deal Owner</Label><Input value={owner} onChange={(e) => setOwner(e.target.value)} /></div>
          <div className="sm:col-span-2 space-y-1"><Label>Current Lender</Label><CurrentLenderPicker lenderId={lender?.id} lenderName={lender?.name} onChange={setLender} /></div>
          <div className="space-y-1">
            <Label htmlFor="dd-fee">{DISTRESSED_FEE_LABEL} (%)</Label>
            <Input id="dd-fee" value={fee} inputMode="decimal" onChange={(e) => setFee(e.target.value.replace(/[^0-9.]/g, ''))} />
          </div>
          {DISTRESSED_FIELDS.map((f) => (
            <div key={f.key} className="space-y-1">
              <Label htmlFor={`dd-${f.key}`}>{f.label}{f.type === 'percent' ? ' (%)' : ''}</Label>
              {f.type === 'select' ? (
                <Select value={(extra[f.key] as string) ?? ''} onValueChange={(v) => setExtra((prev) => ({ ...prev, [f.key]: v }))}>
                  <SelectTrigger id={`dd-${f.key}`}><SelectValue placeholder="Select..." /></SelectTrigger>
                  <SelectContent>
                    {(f.options ?? []).map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
                  </SelectContent>
                </Select>
              ) : f.type === 'multi-select' ? (
                <div id={`dd-${f.key}`} role="group" aria-label={f.label} className="flex flex-wrap gap-1.5">
                  {(f.options ?? []).map((o) => {
                    const selected = Array.isArray(extra[f.key]) ? (extra[f.key] as string[]) : [];
                    const checked = selected.includes(o);
                    return (
                      <button
                        key={o}
                        type="button"
                        aria-pressed={checked}
                        onClick={() => setExtra((prev) => ({ ...prev, [f.key]: checked ? selected.filter((x) => x !== o) : [...selected, o] }))}
                        className={cn(
                          'min-h-7 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
                          checked ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-background text-foreground hover:bg-muted',
                        )}
                      >
                        {o}
                      </button>
                    );
                  })}
                </div>
              ) : f.type === 'contact' ? (
                <SaleAgentContactField
                  id={`dd-${f.key}`}
                  contactId={(extra[f.key] as string) || null}
                  onChange={(contactId) => setExtra((prev) => ({ ...prev, [f.key]: contactId ?? '' }))}
                />
              ) : f.type === 'date' || f.type === 'text' ? (
                <Input
                  id={`dd-${f.key}`}
                  type={f.type === 'date' ? 'date' : 'text'}
                  value={(extra[f.key] as string) ?? ''}
                  onChange={(e) => setExtra((prev) => ({ ...prev, [f.key]: e.target.value }))}
                />
              ) : (
                <Input
                  id={`dd-${f.key}`}
                  value={(extra[f.key] as string) ?? ''}
                  inputMode="decimal"
                  placeholder={f.type === 'currency' ? '$0' : '0'}
                  onChange={(e) => {
                    const raw = e.target.value.replace(f.allowNegative ? /[^0-9.,\-]/g : /[^0-9.,]/g, '');
                    setExtra((prev) => ({ ...prev, [f.key]: raw }));
                  }}
                />
              )}
              {f.helperText && <p className="text-[11px] text-muted-foreground">{f.helperText}</p>}
            </div>
          ))}
          <div className="sm:col-span-2 space-y-1"><Label>Narrative</Label><Textarea rows={3} value={narrative} onChange={(e) => setNarrative(e.target.value)} placeholder="What is this deal?" /></div>
        </div>
        <p className="text-[11px] text-muted-foreground">Related parties can be added from the deal once it's created.</p>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={submit} disabled={saving}>{saving ? 'Creating…' : 'Create Deal'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
