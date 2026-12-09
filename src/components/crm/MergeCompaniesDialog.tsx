import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, Loader2, Merge, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { supabase } from '@/integrations/supabase/client';
import { useCompanyLinkSearch } from '@/hooks/useCompanyLinkSearch';
import { cn } from '@/lib/utils';
import { CompanyMergeResult, describeMoves, displayValue, fieldLabel, mergeableIds } from '@/lib/companyMerge';

interface MergeCompaniesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  company: { id: string; name: string; domain?: string | null };
}

interface Picked { id: string; name: string; domain: string | null }

async function callMerge(keepId: string, ids: string[], run: boolean): Promise<CompanyMergeResult> {
  const { data, error } = await supabase.rpc('merge_companies', {
    p_keep_company_id: keepId,
    p_merge_company_ids: ids,
    p_dry_run: !run,
    p_confirm: run,
    p_source: 'app:company-page',
  });
  if (error) throw error;
  return data as unknown as CompanyMergeResult;
}

/** Merge duplicate companies INTO the company being viewed: pick, review what moves, then confirm. */
export function MergeCompaniesDialog({ open, onOpenChange, company }: MergeCompaniesDialogProps) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [page, setPage] = useState(0);
  const [picked, setPicked] = useState<Picked[]>([]);
  const [preview, setPreview] = useState<CompanyMergeResult | null>(null);

  useEffect(() => {
    if (!open) return;
    setSearch(company.name);
    setDebounced(company.name);
    setPage(0);
    setPicked([]);
    setPreview(null);
  }, [open, company.id, company.name]);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search), 250);
    return () => clearTimeout(timer);
  }, [search]);

  const results = useCompanyLinkSearch(debounced, page, open && !preview);
  const options = (results.data?.data ?? []).filter((c) => c.id !== company.id);
  const totalPages = results.data?.totalPages ?? 0;
  const ids = mergeableIds(company.id, picked.map((p) => p.id));

  const toggle = (c: Picked) =>
    setPicked((prev) => (prev.some((p) => p.id === c.id) ? prev.filter((p) => p.id !== c.id) : [...prev, c]));

  const previewMutation = useMutation({
    mutationFn: () => callMerge(company.id, ids, false),
    onSuccess: setPreview,
    onError: (e: Error) => toast.error('Could not check this merge', { description: e.message }),
  });
  const mergeMutation = useMutation({
    mutationFn: () => callMerge(company.id, ids, true),
    onSuccess: (res) => {
      const n = res.merged_count ?? ids.length;
      toast.success(`Merged ${n} compan${n === 1 ? 'y' : 'ies'} into ${company.name}`);
      void queryClient.invalidateQueries({
        predicate: (q) => {
          const key = String(q.queryKey[0] ?? '');
          return key.startsWith('crm-') || key.startsWith('contact') || key.startsWith('company-') || key.includes('engagement');
        },
      });
      onOpenChange(false);
    },
    onError: (e: Error) => toast.error('Merge failed. Nothing was changed.', { description: e.message }),
  });
  const busy = previewMutation.isPending || mergeMutation.isPending;

  const moves = preview ? describeMoves(preview.will_move) : [];
  const dropped = preview ? Object.entries(preview.duplicates_dropped ?? {}) : [];
  const filled = preview ? Object.entries(preview.fields_filled ?? {}) : [];

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!busy) onOpenChange(o); }}>
      <DialogContent className="sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>{preview ? 'Review merge' : `Merge duplicates into ${company.name}`}</DialogTitle>
          <DialogDescription>
            {preview
              ? `Everything below moves to ${company.name}. The merged compan${ids.length === 1 ? 'y is' : 'ies are'} then removed. This can't be undone.`
              : `Pick the duplicate companies to merge into ${company.name}. This company is kept; the ones you pick are removed after their records move over.`}
          </DialogDescription>
        </DialogHeader>

        {!preview ? (
          <div className="space-y-3">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                aria-label="Search companies"
                placeholder="Search companies by name or domain..."
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(0); }}
                className="pl-8"
              />
            </div>
            {picked.length > 0 && (
              <div className="flex flex-wrap gap-1.5" aria-label="Companies to merge">
                {picked.map((p) => (
                  <Badge key={p.id} variant="secondary" className="gap-1 pr-1">
                    {p.name}
                    <button type="button" aria-label={`Remove ${p.name}`} onClick={() => toggle(p)} className="rounded-sm hover:bg-muted p-0.5">
                      <X className="h-3 w-3" />
                    </button>
                  </Badge>
                ))}
              </div>
            )}
            <ScrollArea className="h-[280px] -mx-1">
              {results.isFetching || search !== debounced ? (
                <p className="text-sm text-muted-foreground text-center py-8">Loading...</p>
              ) : results.isError ? (
                <div className="text-center py-8 space-y-2">
                  <p className="text-sm text-destructive" role="alert">Unable to load companies</p>
                  <Button variant="outline" onClick={() => { void results.refetch(); }}>Retry</Button>
                </div>
              ) : options.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-8">No other companies match</p>
              ) : (
                <div className="space-y-1 px-1">
                  {options.map((c) => {
                    const isPicked = picked.some((p) => p.id === c.id);
                    const sub = [c.domain, ...(c.additional_domains ?? [])].filter(Boolean).join(' · ');
                    return (
                      <Button
                        key={c.id}
                        variant="ghost"
                        aria-pressed={isPicked}
                        onClick={() => toggle({ id: c.id, name: c.name, domain: c.domain })}
                        className={cn(
                          'w-full h-auto justify-start flex items-center gap-3 p-2.5 rounded-md text-left',
                          isPicked ? 'bg-primary/10 border border-primary/30' : 'hover:bg-muted/50 border border-transparent',
                        )}
                      >
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium truncate">{c.name}</p>
                          {sub && <p className="text-xs text-muted-foreground truncate">{sub}</p>}
                        </div>
                        {isPicked && <Check className="h-4 w-4 text-primary flex-shrink-0" />}
                      </Button>
                    );
                  })}
                </div>
              )}
            </ScrollArea>
            {totalPages > 1 && (
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <Button variant="ghost" size="sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</Button>
                <span>Page {page + 1} of {totalPages}</span>
                <Button variant="ghost" size="sm" disabled={page + 1 >= totalPages} onClick={() => setPage((p) => p + 1)}>Next</Button>
              </div>
            )}
          </div>
        ) : (
          <ScrollArea className="max-h-[420px] -mx-1">
            <div className="space-y-4 px-1 text-sm">
              <section>
                <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground mb-1.5">Merging into {preview.keep_company.name}</h3>
                <ul className="space-y-1">
                  {preview.merge_companies.map((m) => (
                    <li key={m.id} className="flex items-center justify-between gap-3 rounded-md border px-2.5 py-1.5">
                      <span className="truncate">{m.name}</span>
                      <span className="text-xs text-muted-foreground truncate">{m.domain ?? 'No domain'}</span>
                    </li>
                  ))}
                </ul>
              </section>

              <section>
                <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground mb-1.5">What moves</h3>
                {moves.length ? (
                  <div className="flex flex-wrap gap-1.5">{moves.map((m) => <Badge key={m} variant="secondary">{m}</Badge>)}</div>
                ) : (
                  <p className="text-muted-foreground">Nothing is linked to the merged compan{ids.length === 1 ? 'y' : 'ies'}.</p>
                )}
              </section>

              {(filled.length > 0 || preview.domains_added.length > 0 || preview.notes_appended_from.length > 0 || preview.tags_added.length > 0) && (
                <section>
                  <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground mb-1.5">Added to {preview.keep_company.name}</h3>
                  <ul className="space-y-1">
                    {filled.map(([field, value]) => (
                      <li key={field} className="flex justify-between gap-3">
                        <span className="text-muted-foreground">{fieldLabel(field)}</span>
                        <span className="truncate text-right">{displayValue(value)}</span>
                      </li>
                    ))}
                    {preview.domains_added.length > 0 && (
                      <li className="flex justify-between gap-3">
                        <span className="text-muted-foreground">Additional domains</span>
                        <span className="truncate text-right">{preview.domains_added.join(', ')}</span>
                      </li>
                    )}
                    {preview.tags_added.length > 0 && (
                      <li className="flex justify-between gap-3">
                        <span className="text-muted-foreground">Tags</span>
                        <span className="truncate text-right">{preview.tags_added.join(', ')}</span>
                      </li>
                    )}
                    {preview.notes_appended_from.length > 0 && (
                      <li className="flex justify-between gap-3">
                        <span className="text-muted-foreground">Notes</span>
                        <span className="truncate text-right">Appended from {preview.notes_appended_from.join(', ')}</span>
                      </li>
                    )}
                  </ul>
                </section>
              )}

              {(preview.warnings.length > 0 || dropped.length > 0 || preview.field_conflicts.length > 0) && (
                <section className="rounded-md border border-warning/40 bg-warning/10 p-3 space-y-2" aria-label="Conflicts">
                  <h3 className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide">
                    <AlertTriangle className="h-3.5 w-3.5 text-warning" /> Conflicts to know about
                  </h3>
                  {preview.warnings.map((w) => <p key={w}>{w}</p>)}
                  {dropped.map(([label, n]) => <p key={label}>{n} duplicate {label} will not be copied.</p>)}
                  {preview.field_conflicts.length > 0 && (
                    <ul className="space-y-1 text-xs">
                      {preview.field_conflicts.map((c, i) => (
                        <li key={`${c.field}-${i}`}>
                          <span className="font-medium">{fieldLabel(c.field)}:</span> keeping “{displayValue(c.kept_value)}”, not “{displayValue(c.merged_value)}” from {c.merged_company}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}
            </div>
          </ScrollArea>
        )}

        <DialogFooter>
          {!preview ? (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button disabled={ids.length === 0 || busy} onClick={() => previewMutation.mutate()} className="gap-1.5">
                {previewMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                Review merge{ids.length ? ` (${ids.length})` : ''}
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" disabled={busy} onClick={() => setPreview(null)}>Back</Button>
              <Button variant="destructive" disabled={busy} onClick={() => mergeMutation.mutate()} className="gap-1.5">
                {mergeMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Merge className="h-4 w-4" />}
                Merge {ids.length} into {company.name}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
