/**
 * Leaves the expected fees of Off Track deals out of Cash Flow. Shared by the
 * Finance page, the Insights forecast and the connector so all three match.
 * Pure: nothing is edited or deleted, entries are only left out of the
 * calculation, so they return as soon as the deal is no longer Off Track.
 * No React or IO here.
 */
import { generateOccurrences, resolveCategoryToGridRow, type ScheduledCashFlow } from './scheduledCashFlows';

export interface OffTrackDeal {
  id: string;
  company: string | null;
  status: string | null;
  pipeline_id: string | null;
}

export interface OffTrackContext {
  /** Every deal of the workspace, so a name shared by several deals is noticed. */
  deals: OffTrackDeal[];
  aliases: Array<{ deal_id: string; alias: string }>;
  /** Pipelines with `off_track_rules` (5th Line: Active Deals). */
  pipelineIds: string[];
  defaultPipelineId: string | null;
}

export const EMPTY_OFF_TRACK_CONTEXT: OffTrackContext = { deals: [], aliases: [], pipelineIds: [], defaultPipelineId: null };

export interface OffTrackResult {
  items: ScheduledCashFlow[];
  /** Names of the deals that actually had a fee left out, sorted. */
  excludedDeals: string[];
  /** `cashflow_cash_in_items` ids left out, for lists that show those rows. */
  excludedCashInIds: Set<string>;
}

/** Manual entries carry no deal id; only these fee categories are matched by name. */
const MANUAL_FEE_ROWS = new Set(['Closing Fees', 'Milestones', 'Retainers']);

const words = (value: string | null | undefined) =>
  ` ${String(value ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

/** Ids of the deals whose name or alias appears, as whole words, in `notes`. */
function dealsNamedIn(notes: string | null | undefined, names: ReadonlyArray<[string, string]>): string[] {
  const haystack = words(notes);
  return [...new Set(names.filter(([name]) => haystack.includes(name)).map(([, id]) => id))];
}

export function excludeOffTrackFees(
  items: ScheduledCashFlow[],
  context: OffTrackContext,
  cashInItems: ReadonlyArray<{ id: string; deal_id: string | null }>,
  todayISO: string,
): OffTrackResult {
  const rulesDeals = context.deals.filter((d) =>
    context.pipelineIds.includes(d.pipeline_id ?? context.defaultPipelineId ?? ''));
  const rulesDealIds = new Set(rulesDeals.map((d) => d.id));
  const offTrack = new Map(
    rulesDeals
      .filter((d) => d.status === 'off-track')
      .map((d) => [d.id, (d.company ?? '').trim() || 'Unnamed deal']),
  );
  const excludedCashInIds = new Set<string>();
  if (!offTrack.size) return { items, excludedDeals: [], excludedCashInIds };

  const names = [
    ...context.deals.map((d) => [words(d.company), d.id] as [string, string]),
    ...context.aliases.map((a) => [words(a.alias), a.deal_id] as [string, string]),
  ].filter(([name]) => name.trim().length > 0);
  const cashInDeal = new Map(cashInItems.map((c) => [`cashin:${c.id}`, c.deal_id]));

  const dealFor = (item: ScheduledCashFlow): string | null => {
    if (item.id.startsWith('deal:')) return item.id.split(':')[1];
    if (item.id.startsWith('cashin:')) return cashInDeal.get(item.id) ?? null;
    if (!MANUAL_FEE_ROWS.has(resolveCategoryToGridRow(item.category))) return null;
    const named = dealsNamedIn(item.notes, names);
    // A name shared with another pipeline (a FinServ twin) goes to the one deal under Off Track rules.
    const matches = named.length > 1 ? named.filter((id) => rulesDealIds.has(id)) : named;
    return matches.length === 1 ? matches[0] : null;
  };

  const [year, month, day] = todayISO.split('-').map(Number);
  const from = new Date(year, month - 1, day);
  const to = new Date(year + 10, month - 1, day);
  const excluded = new Set<string>();
  const kept: ScheduledCashFlow[] = [];

  for (const item of items) {
    // Money coming in from fees only: never a payment, never FinServ revenue.
    const isFee = item.flow_type === 'cash_in' && resolveCategoryToGridRow(item.category) !== 'FinServ Revenue';
    const dealId = isFee ? dealFor(item) : null;
    const name = dealId ? offTrack.get(dealId) : undefined;
    if (!name || !generateOccurrences(item, from, to).length) {
      kept.push(item);
      continue;
    }
    excluded.add(name);
    if (item.id.startsWith('cashin:')) excludedCashInIds.add(item.id.slice('cashin:'.length));
    // A series keeps its past occurrences. `excluded_from` is never saved.
    if (item.frequency_type !== 'one_time') kept.push({ ...item, excluded_from: todayISO });
  }

  return { items: kept, excludedDeals: [...excluded].sort((a, b) => a.localeCompare(b)), excludedCashInIds };
}

/** "Excluded: Gabb Wireless (Off Track)", or '' when nothing was left out. */
export function offTrackNote(excludedDeals: ReadonlyArray<string>): string {
  return excludedDeals.length ? `Excluded: ${excludedDeals.map((name) => `${name} (Off Track)`).join(', ')}` : '';
}
