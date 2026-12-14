/**
 * Starting Open Items for a new Distressed Debt deal: a "Needs List"
 * (documents requested from the selling lender) and a "Q&A" list (questions
 * to answer). These replace the standard checklist for that pipeline only.
 * Client-agnostic: the create form passes the browser client and the MCP
 * `create_deal` tool the caller-scoped one. Must not import the browser client.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sb = SupabaseClient<any, any, any>;

export const OPEN_ITEM_GROUP_NEEDS_LIST = 'Needs List';
export const OPEN_ITEM_GROUP_QA = 'Q&A';
export const DISTRESSED_OPEN_ITEMS_SOURCE_TYPE = 'distressed_debt_default';

export interface DistressedOpenItem {
  /** Stable key used to avoid adding the same item twice. */
  key: string;
  group: string;
  label: string;
}

const NEEDS_LIST: Array<[string, string | ((year: number) => string)]> = [
  ['pitch-deck', 'Pitch Deck or Executive Summary'],
  ['monthly-pl-projections', 'Monthly P&L Projections'],
  ['monthly-bs-cf-projections', 'Monthly BS OR CF Projections'],
  ['ytd-financials', 'YTD Financials (P&L and BS by Month to date)'],
  ['prior-two-years-financials', (y) => `${y - 2} & ${y - 1} Financials (Monthly P&L and BS)`],
  ['mrr-by-customer', 'MRR by Customer by Month'],
  ['org-chart', 'Org Chart'],
  ['loan-docs', 'Loan Docs (loan agreement and note, amendments, forbearance or waiver letters, notice of default)'],
  ['compliance-certificates', 'Compliance Certificates'],
  ['borrowing-base-reports', 'Borrowing Base Reports, if any'],
  ['cap-table', 'Cap Table'],
  ['debt-schedule', 'Debt Schedule (all debt, including insider loans)'],
];

const QA_LIST: Array<[string, string]> = [
  ['qa-maturity-date', 'Maturity date of the loan?'],
  ['qa-lien-position', 'Lien position (first lien or not)?'],
  ['qa-default-details', 'Default details: waived or under forbearance? Default interest charged? What rights does the lender retain?'],
  ['qa-sell-below-face', 'Will the lender sell below face value, and what is their lowest price?'],
  ['qa-revenue-growth', 'Revenue growth (YoY)?'],
  ['qa-gross-retention', 'Gross retention?'],
  ['qa-largest-customer', 'Largest customer as % of revenue?'],
  ['qa-path-to-control', 'Path to control: who owns the equity, is there a share pledge, founder- vs investor-owned?'],
  ['qa-latest-financials-date', 'Date of the latest financials?'],
  ['qa-revenue-verified', 'Has revenue been verified against bank records?'],
  ['qa-sales-agent', 'Is there a sales agent / intermediary (e.g. Resolute)? Who?'],
  ['qa-credit-bid', 'Will the lender credit bid at an auction, and up to what amount?'],
  ['qa-bid-process', 'Sale process: bid deadlines, auction date, deposit requirements and closing date?'],
  ['qa-other-secured-claims', 'Any other secured obligations in the claim (warrant puts, fees, prepayment penalties)?'],
];

/** The two lists in order, with the financial years filled in from the deal's creation date. */
export function buildDistressedOpenItems(createdAt: Date = new Date()): DistressedOpenItem[] {
  const year = createdAt.getFullYear();
  return [
    ...NEEDS_LIST.map(([key, label]) => ({ key, group: OPEN_ITEM_GROUP_NEEDS_LIST, label: typeof label === 'function' ? label(year) : label })),
    ...QA_LIST.map(([key, label]) => ({ key, group: OPEN_ITEM_GROUP_QA, label })),
  ];
}

/** The list an Open Item belongs to ("Needs List" / "Q&A"), read from its stored source details. */
export function openItemGroup(sourceMetadata: unknown): string | null {
  const g = (sourceMetadata as Record<string, unknown> | null | undefined)?.item_group;
  return typeof g === 'string' && g.trim() ? g : null;
}

const norm = (t: unknown) => String(t ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

export interface DistressedOpenItemsResult { inserted: number; skipped: number; error: string | null }

/**
 * Adds the Distressed Debt starting items to a deal. Safe to run again: items
 * already on the deal (archived ones included), matched by key or by wording,
 * are skipped. Items start open with no due date and no assignee.
 */
export async function applyDistressedDebtOpenItemsWith(sb: Sb, dealId: string, userId: string, createdAt: Date = new Date()): Promise<DistressedOpenItemsResult> {
  const { data: existing, error: readError } = await sb
    .from('outstanding_items')
    .select('description, source_metadata, position')
    .eq('deal_id', dealId);
  if (readError) return { inserted: 0, skipped: 0, error: readError.message };

  const keys = new Set<string>();
  const descriptions = new Set<string>();
  let nextPosition = 0;
  for (const e of (existing || []) as Array<{ description: string; source_metadata: Record<string, unknown> | null; position: number | null }>) {
    descriptions.add(norm(e.description));
    if (e.source_metadata?.source_type === DISTRESSED_OPEN_ITEMS_SOURCE_TYPE && e.source_metadata.source_item_key) keys.add(String(e.source_metadata.source_item_key));
    if (typeof e.position === 'number') nextPosition = Math.max(nextPosition, e.position + 1);
  }

  const status = JSON.stringify({ received: false, approved: false, deliveredToLenders: [], requestedBy: ['5th Line'] });
  const rows = buildDistressedOpenItems(createdAt)
    .filter((i) => !keys.has(i.key) && !descriptions.has(norm(i.label)))
    .map((i, idx) => ({
      deal_id: dealId,
      description: i.label,
      status,
      user_id: userId,
      priority: 'normal',
      position: nextPosition + idx,
      notes: `Auto-created from Distressed Debt defaults — ${i.group}`,
      source_metadata: { source_type: DISTRESSED_OPEN_ITEMS_SOURCE_TYPE, source_item_key: i.key, item_group: i.group },
    }));
  const skipped = NEEDS_LIST.length + QA_LIST.length - rows.length;
  if (!rows.length) return { inserted: 0, skipped, error: null };

  const { error } = await sb.from('outstanding_items').insert(rows);
  if (error) return { inserted: 0, skipped, error: error.message };
  return { inserted: rows.length, skipped, error: null };
}
