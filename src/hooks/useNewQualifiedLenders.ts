import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { loadNewQualifiedLenders, type NewQualifiedLenderRow } from '@/lib/dashboardTiles/lenderIntelligence';

/**
 * NEW QUALIFIED LENDERS
 * ---------------------
 * A funding source counts as "newly qualified" when BOTH are true:
 *  1. A qualifying event happened in the selected timeframe — the source was
 *     added to the funding source database, OR its primary contact
 *     information was created/updated.
 *  2. It was attached to a deal as a funding source within 2 weeks of that
 *     event.
 *
 * Each source is counted at most once per timeframe (earliest qualifying
 * event wins). Computed server-side by `get_new_qualified_lenders`, which is
 * workspace-scoped; the loader is shared with the MCP dashboard tool.
 */
export type { NewQualifiedLenderRow };

export function useNewQualifiedLenders(
  tenantId: string | null | undefined,
  start: Date | null,
  end: Date | null,
) {
  const startIso = start ? start.toISOString() : null;
  const endIso = end ? end.toISOString() : null;

  return useQuery({
    queryKey: ['new-qualified-lenders', tenantId, startIso, endIso],
    enabled: !!tenantId,
    staleTime: 60_000,
    queryFn: (): Promise<NewQualifiedLenderRow[]> => loadNewQualifiedLenders(supabase, tenantId as string, startIso, endIso),
  });
}

export function qualifiedTriggerLabel(kind: string | null | undefined): string {
  switch ((kind || '').toLowerCase()) {
    case 'created':
      return 'Added to directory';
    case 'contact_name':
      return 'Contact name changed';
    case 'contact_email':
      return 'Contact email changed';
    case 'contact_phone':
      return 'Contact phone changed';
    case 'contact_title':
      return 'Contact title changed';
    case 'primary_contact_updated':
      return 'Primary contact updated';
    case 'name':
      return 'Name changed';
    default:
      return kind || '—';
  }
}
