import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import { ReferralsPartnersTab } from "@/components/partners/referrals/ReferralsPartnersTab";
import { InvoiceDealLinksReview } from "@/components/partners/referrals/InvoiceDealLinksReview";
import { Settings as SettingsIcon, Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { ReferralSourceDeals } from "@/components/partners/ReferralSourceDeals";
import { PartnerDetailPanel } from "@/components/partners/PartnerDetailPanel";
import { usePartners } from "@/hooks/usePartnersPipeline";
import { ReferralSourceMetricWidgets } from "@/components/channels/ReferralSourceMetricWidgets";
import { ReferralConversionWidget } from "@/components/channels/ReferralConversionWidget";
import { ReferralSourcePipelineWidget } from "@/components/partners/ReferralSourcePipelineWidget";
import { BdRevenuePerHourWidget } from "@/components/channels/BdRevenuePerHourWidget";
import { ChannelPartnerPipelineBoard } from "@/components/partners/ChannelPartnerPipelineBoard";
import { ChannelEntityDetailModal } from "@/components/channels/ChannelEntityDetailModal";
import type { ChannelEntry } from "@/hooks/useChannelEntries";
import { CrmUpdateQueueButton } from "@/components/crm/CrmUpdateQueueButton";
import { Button } from "@/components/ui/button";
import { useCanEditPartnerRules } from "@/hooks/usePartnerRules";
import { SalesBdDateRangeProvider } from "@/contexts/SalesBdDateRangeContext";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { PartnerRulesSettings } from "@/components/settings/PartnerRulesSettings";

/**
 * Sales & BD — now rendered as a dashboard inside the Insights page
 * (previously the standalone `/sales-bd` route). Same widgets, same data;
 * only the page chrome was dropped in favour of the Insights shell.
 */
type BdView = 'overview' | 'referrals' | 'invoices';
const BD_VIEWS: Array<{ key: BdView; label: string }> = [
  { key: 'overview', label: 'Overview' },
  { key: 'referrals', label: 'Referrals & Partners' },
  { key: 'invoices', label: 'Invoice links' },
];

function SalesBdDashboardInner() {
  const [viewPartnerId, setViewPartnerId] = useState<string | null>(null);
  const [viewChannelEntry, setViewChannelEntry] = useState<ChannelEntry | null>(null);
  const [search, setSearch] = useState<string>('');
  const [pipelineView, setPipelineView] = useState<'referral' | 'channel'>('referral');
  const [rulesOpen, setRulesOpen] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const viewParam = searchParams.get('bd_view');
  const view: BdView = viewParam === 'referrals' || viewParam === 'invoices' ? viewParam : 'overview';
  const setView = (next: BdView) => setSearchParams(prev => {
    const p = new URLSearchParams(prev);
    if (next === 'overview') p.delete('bd_view'); else p.set('bd_view', next);
    return p;
  }, { replace: true });
  const { data: partners = [] } = usePartners();
  const viewPartner = viewPartnerId ? partners.find(p => p.id === viewPartnerId) || null : null;
  const canEditPartnerRules = useCanEditPartnerRules();
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setHeaderSlot(document.getElementById('qir-header-actions-slot'));
  }, []);

  return (
    <div className="sales-bd-page bg-transparent">
      <div>
        {headerSlot && createPortal(
          <div className="flex items-center gap-2">
            <CrmUpdateQueueButton className="h-9 rounded-md" />
            {canEditPartnerRules && (
              <Button
                variant="outline"
                size="icon"
                className="h-9 w-9 rounded-md"
                title="Rules & Definitions"
                aria-label="Rules & Definitions"
                onClick={() => setRulesOpen(true)}
              >
                <SettingsIcon className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>,
          headerSlot,
        )}
      </div>

      <div className="mx-auto max-w-[1400px] space-y-6">
        <div role="tablist" aria-label="Sales & BD sections" className="inline-flex h-8 max-w-full items-center overflow-x-auto rounded-md border border-border bg-muted/30 p-0.5">
          {BD_VIEWS.map(v => (
            <button
              key={v.key}
              type="button"
              role="tab"
              aria-selected={view === v.key}
              onClick={() => setView(v.key)}
              className={`h-7 whitespace-nowrap rounded px-3 text-xs font-medium transition-colors ${view === v.key ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}
            >
              {v.label}
            </button>
          ))}
        </div>
        {view === 'referrals' && <ReferralsPartnersTab />}
        {view === 'invoices' && <InvoiceDealLinksReview />}
        {view === 'overview' && (<>
        <ReferralSourceMetricWidgets
          belowSourcesSlot={
            <ReferralSourceDeals
              kpisOnly
              kpiKeys={['board', 'referred']}
              kpiGridClassName="grid grid-cols-2 gap-3"
            />
          }
          sideSlot={
            <ReferralSourceDeals
              kpisOnly
              kpiKeys={['conversion']}
              kpiGridClassName="grid grid-cols-1 gap-3 h-full"
            />
          }
          conversionSlot={<ReferralConversionWidget />}
        />
        {/* Referral Insights (Activity / Needs Attention) hidden — see mem://features/sales-bd/partner-insights-tabs-hidden */}

        {(() => {
          const searchSlot = (
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search sources, companies, channels…"
                aria-label="Search referral sources"
                className="h-7 w-64 pl-7 pr-7 text-xs"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          );
          const toggleSlot = (
            <div role="tablist" aria-label="Pipeline view" className="inline-flex h-7 items-center rounded-md border border-border bg-muted/30 p-0.5">
              {([['referral', 'Referral Sources'], ['channel', 'Channel Partners']] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={pipelineView === key}
                  onClick={() => setPipelineView(key)}
                  className={`h-6 rounded px-2.5 text-[11px] font-medium transition-colors ${pipelineView === key ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          );
          return pipelineView === 'referral' ? (
            <ReferralSourcePipelineWidget search={search} onOpenPartner={setViewPartnerId} searchSlot={searchSlot} toggleSlot={toggleSlot} />
          ) : (
            <ChannelPartnerPipelineBoard search={search} searchSlot={searchSlot} toggleSlot={toggleSlot} />
          );
        })()}
        <BdRevenuePerHourWidget />
        </>)}
      </div>

      <PartnerDetailPanel partner={viewPartner} onClose={() => setViewPartnerId(null)} />
      {viewChannelEntry && (
        <ChannelEntityDetailModal entry={viewChannelEntry} onClose={() => setViewChannelEntry(null)} />
      )}
      <Dialog open={rulesOpen} onOpenChange={setRulesOpen}>
        <DialogContent className="max-w-4xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Sales & BD Rules & Definitions</DialogTitle>
            <DialogDescription>
              Contact tier rules and partner attribution settings configured for the Sales & BD dashboard.
            </DialogDescription>
          </DialogHeader>
          <div className="pt-2">
            <PartnerRulesSettings />
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function SalesBdDashboard() {
  return (
    <SalesBdDateRangeProvider>
      <SalesBdDashboardInner />
    </SalesBdDateRangeProvider>
  );
}
