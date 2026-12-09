/** Shape returned by the `merge_companies` database routine (preview and real run). */
export interface CompanyMergeResult {
  dry_run: boolean;
  merged: boolean;
  merged_count?: number;
  keep_company: { id: string; name: string; domain: string | null };
  merge_companies: Array<{ id: string; name: string; domain: string | null }>;
  will_move: Record<string, number>;
  duplicates_dropped: Record<string, number>;
  fields_filled: Record<string, unknown>;
  fields_filled_from: Record<string, string>;
  field_conflicts: Array<{ field: string; kept_value: unknown; merged_value: unknown; merged_company: string }>;
  domains_added: string[];
  tags_added: string[];
  notes_appended_from: string[];
  warnings: string[];
}

const MOVE_LABELS: Record<string, [string, string]> = {
  contacts: ['contact', 'contacts'],
  deals: ['deal', 'deals'],
  deals_referred_by: ['referred deal', 'referred deals'],
  funding_sources: ['funding source link', 'funding source links'],
  funding_source_engagements: ['funding source engagement', 'funding source engagements'],
  company_owners: ['company owner', 'company owners'],
  activities: ['activity', 'activities'],
  attachments: ['attachment', 'attachments'],
  tasks: ['task', 'tasks'],
  claap_meetings: ['recorded meeting', 'recorded meetings'],
  child_companies: ['subsidiary', 'subsidiaries'],
  contact_match_history: ['contact match record', 'contact match records'],
  deal_related_parties: ['related-party link', 'related-party links'],
  channel_entries: ['channel entry', 'channel entries'],
  channel_partner_cards: ['channel partner card', 'channel partner cards'],
};

export const fieldLabel = (field: string) =>
  field.replace(/_/g, ' ').replace(/\bhq\b/i, 'HQ').replace(/\burl\b/i, 'URL').replace(/^./, (c) => c.toUpperCase());

export const displayValue = (value: unknown): string => {
  if (value == null) return '—';
  if (Array.isArray(value)) return value.map(displayValue).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
};

/** "3 contacts", "1 deal" … in a stable order, skipping anything with nothing to move. */
export function describeMoves(willMove: Record<string, number> | null | undefined): string[] {
  const entries = Object.entries(willMove ?? {}).filter(([, n]) => Number(n) > 0);
  const order = Object.keys(MOVE_LABELS);
  entries.sort(([a], [b]) => (order.indexOf(a) + 1 || 999) - (order.indexOf(b) + 1 || 999));
  return entries.map(([key, n]) => {
    const [one, many] = MOVE_LABELS[key] ?? [key.replace(/_/g, ' '), key.replace(/_/g, ' ')];
    return `${n} ${Number(n) === 1 ? one : many}`;
  });
}

/** Ids that may be merged into `keepId`: unique, and never the kept company itself. */
export function mergeableIds(keepId: string, ids: string[]): string[] {
  return Array.from(new Set(ids)).filter((id) => id && id !== keepId);
}
