import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import type { Json } from '@/integrations/supabase/types';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from 'sonner';
import { genId, parseChecklistConfig as parseConfig, type DefaultChecklistConfigV2 } from '@/lib/deals/checklistConfig';
import { populateDefaultChecklistWith } from '@/lib/deals/dealCreationDefaults';

export * from '@/lib/deals/checklistConfig';

// ── Seed data ───────────────────────────────────────────────

export function getDefaultSeedConfig(): DefaultChecklistConfigV2 {
  return {
    version: 2,
    configs: [
      {
        id: genId(),
        dealTypeMatchString: 'Growth Capital',
        rounds: [
          {
            id: genId(),
            title: 'Initial Items',
            order: 0,
            items: [
              { id: genId(), label: 'Pitch Deck', order: 0, required: true },
              { id: genId(), label: 'Financial Projections/Model - P&L, BS and/or CashFlow', order: 1, required: true },
              { id: genId(), label: 'Monthly YTD P&L, BS & Cash Flow', order: 2, required: true },
              { id: genId(), label: '2024 and 2025 Monthly P&L and BS', order: 3, required: true },
            ],
          },
          {
            id: genId(),
            title: 'Kick Off',
            order: 1,
            items: [
              { id: genId(), label: 'Detailed Cap Table', order: 0, required: false },
              { id: genId(), label: 'KPI Dashboard', order: 1, required: false },
              { id: genId(), label: 'Sample Customer Contract', order: 2, required: false },
              { id: genId(), label: 'Debt Schedule and Terms', order: 3, required: false },
              { id: genId(), label: 'Latest Sales Pipeline', order: 4, required: false },
              { id: genId(), label: 'Revenue by Customer by Month', order: 5, required: false },
              { id: genId(), label: 'Key Metrics & KPIs', order: 6, required: false },
              { id: genId(), label: 'Audits, if available', order: 7, required: false },
            ],
          },
        ],
      },
      {
        id: genId(),
        dealTypeMatchString: 'ABL',
        rounds: [
          {
            id: genId(),
            title: 'Initial Items',
            order: 0,
            items: [
              { id: genId(), label: 'Pitch Deck', order: 0, required: true },
              { id: genId(), label: 'Financial Projections/Model - P&L, BS and/or CashFlow', order: 1, required: true },
              { id: genId(), label: 'Monthly YTD P&L, BS & Cash Flow', order: 2, required: true },
              { id: genId(), label: '2024 and 2025 Monthly P&L and BS', order: 3, required: true },
            ],
          },
          {
            id: genId(),
            title: 'Kick Off',
            order: 1,
            items: [
              { id: genId(), label: 'Detailed Cap Table', order: 0, required: false },
              { id: genId(), label: 'A/P and A/R Aging', order: 1, required: false },
              { id: genId(), label: 'Inventory Report', order: 2, required: false },
              { id: genId(), label: 'Tax Returns', order: 3, required: false },
              { id: genId(), label: 'Customer List', order: 4, required: false },
              { id: genId(), label: 'Any Lease Agreements', order: 5, required: false },
              { id: genId(), label: 'Past 3 Months Bank Statements', order: 6, required: false },
              { id: genId(), label: 'Sample Customer Contract', order: 7, required: false },
              { id: genId(), label: 'Sample PO / Invoice', order: 8, required: false },
              { id: genId(), label: 'Debt Schedule & Terms', order: 9, required: false },
            ],
          },
        ],
      },
      {
        id: genId(),
        dealTypeMatchString: 'CapEx',
        rounds: [
          {
            id: genId(),
            title: 'Initial Items',
            order: 0,
            items: [
              { id: genId(), label: 'Pitch Deck', order: 0, required: true },
              { id: genId(), label: 'Financial Projections/Model - P&L, BS and/or CashFlow', order: 1, required: true },
              { id: genId(), label: 'Monthly YTD P&L, BS & Cash Flow', order: 2, required: true },
              { id: genId(), label: '2024 and 2025 Monthly P&L and BS', order: 3, required: true },
            ],
          },
          {
            id: genId(),
            title: 'Kick Off',
            order: 1,
            items: [
              { id: genId(), label: 'Detailed Cap Table', order: 0, required: false },
              { id: genId(), label: 'KPI Dashboard', order: 1, required: false },
              { id: genId(), label: 'CapEx List (Template-Based)', order: 2, required: false },
              { id: genId(), label: 'Sample Equipment Invoices', order: 3, required: false },
              { id: genId(), label: 'Sample Customer Contract', order: 4, required: false },
              { id: genId(), label: 'Debt Schedule and Terms', order: 5, required: false },
              { id: genId(), label: 'Latest Sales Pipeline', order: 6, required: false },
              { id: genId(), label: 'Revenue by Customer by Month', order: 7, required: false },
              { id: genId(), label: 'MRR by Customer & KPIs', order: 8, required: false },
            ],
          },
        ],
      },
    ],
  };
}

// ── Hook ────────────────────────────────────────────────────

export function useDefaultChecklistConfig(companyId: string | undefined) {
  const { user } = useAuth();
  const [config, setConfig] = useState<DefaultChecklistConfigV2>({ version: 2, configs: [] });
  const [loading, setLoading] = useState(true);

  const fetchConfig = useCallback(async () => {
    if (!user || !companyId) { setLoading(false); return; }
    try {
      const { data, error } = await supabase
        .from('company_settings')
        .select('data_room_default_checklists')
        .eq('company_id', companyId)
        .maybeSingle();

      if (error) throw error;
      setConfig(parseConfig(data?.data_room_default_checklists));
    } catch (err) {
      console.error('Error fetching default checklist config:', err);
    } finally {
      setLoading(false);
    }
  }, [user, companyId]);

  useEffect(() => { fetchConfig(); }, [fetchConfig]);

  const saveConfig = useCallback(async (newConfig: DefaultChecklistConfigV2) => {
    if (!user || !companyId) return false;
    try {
      const { error } = await supabase
        .from('company_settings')
        .update({ data_room_default_checklists: newConfig as unknown as Json })
        .eq('company_id', companyId);

      if (error) throw error;
      setConfig(newConfig);
      toast.success('Default checklist configuration saved');
      return true;
    } catch (err) {
      console.error('Error saving default checklist config:', err);
      toast.error('Failed to save configuration');
      return false;
    }
  }, [user, companyId]);

  return { config, loading, saveConfig, refetch: fetchConfig };
}

// ── Populate helper ─────────────────────────────────────────

/** Populate deal checklist items from the matching config for a deal's types */
export async function populateDefaultChecklist(
  dealId: string,
  dealTypeText: string,
  companyId: string,
  userId: string,
): Promise<number> {
  return populateDefaultChecklistWith(supabase, dealId, dealTypeText, companyId, userId);
}
