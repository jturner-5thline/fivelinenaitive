/**
 * Pipeline-aware extra-field schemas for the Deal Detail page.
 *
 * Each pipeline (finserv, naitive, debt, equity, m&a, …) can declare a list
 * of pipeline-specific fields that should appear on the Deal Detail page in
 * a clearly-labeled section under "Deal Information". The same schema is the
 * source of truth for the create-deal form so the two stay in sync.
 *
 * To add fields to a new pipeline:
 *   1. Add the column to the `deals` table (or whichever pipeline-specific table).
 *   2. Add an entry to PIPELINE_FIELD_SCHEMAS keyed by the deal's pipeline
 *      identifier (currently we key by `dealClass` because that's what the
 *      detail page already carries; extend to `pipelineId` if needed).
 *   3. Map the column in `useDealsDatabase.updateDeal` (write) and
 *      `mapDbDealToDeal` (read) — the keys here MUST match the names used
 *      in `Deal` (camelCase).
 */

export type PipelineFieldType =
  | 'text'
  | 'email'
  | 'currency'
  | 'percent'
  | 'number'
  | 'date'
  | 'select'
  | 'multi-select'
  | 'switch'
  /** A CRM contact picked from the workspace; the stored value is the contact id. */
  | 'contact';

export interface PipelineFieldDef {
  /** camelCase key on the `Deal` object (also the prop name we read/write). */
  key: string;
  label: string;
  type: PipelineFieldType;
  options?: readonly string[];
  placeholder?: string;
  /** Small hint shown under the control. */
  helperText?: string;
  /** Currency fields only: accept a leading minus sign. */
  allowNegative?: boolean;
  /** Numeric fields only: an emptied field saves 0 instead of "not set". */
  emptyAsZero?: boolean;
  /** When `full`, the field spans both columns. Defaults to a single column slot. */
  column?: 'left' | 'right' | 'full';
}

export interface PipelineSchema {
  /** Display label for the section card. */
  sectionLabel: string;
  /** Show sectionLabel as a heading above the fields. */
  showSectionLabel?: boolean;
  /** Lay fields out label-above-control in field order (fits the narrow deal panel). */
  stacked?: boolean;
  fields: PipelineFieldDef[];
}

/* ── FinServ field set — mirrors FinServCreateDealDialog ───────────────── */

export const FINSERV_LEAD_SOURCES = [
  'Referral',
  'Networking',
  'Inbound',
  'Partner',
  'Internal',
  'Other',
] as const;

export const FINSERV_OPPORTUNITY_TYPES = [
  'New One-Time Project (e.g., cleanup, RiskReady)',
  'New Ongoing Engagement',
  'Expansion',
  'Renewal',
  'Reactivation (returning dormant client or prospect)',
  'Agentic Support',
] as const;

export const FINSERV_SERVICES = [
  'Bookkeeping',
  'Controllership',
  'FP&A',
  'CFO Advisory',
  'Transaction Advisory',
  'HR & Compliance Advisory',
  'RiskReady',
] as const;

export const FINSERV_FEE_TYPES = [
  'Fixed Fee',
  'Variable Billing',
  'Hybrid (Fixed + Variable)',
] as const;

export const FINSERV_CLIENT_TYPES = [
  'Type A - AINS',
  'Type B - AINS + Advisory',
  'Type C - Advisory + GTM',
] as const;

/* ── Distressed Debt field set ─────────────────────────────────────────── */

export const DISTRESSED_SALE_TYPES = ['Note Sale', 'Article 9 Auction', 'Recap', 'Consensual Sale'] as const;
export const DISTRESSED_DEFAULT_STATUSES = ['Current', 'In Default', 'Forbearance / Waiver'] as const;
/** Our Fee (success fee %) a new Distressed Debt deal starts with. */
export const DISTRESSED_DEFAULT_FEE_PERCENT = 3;
/** Deal Size (`value`) is called Total Claim on Distressed Debt deals. */
export const DISTRESSED_DEAL_SIZE_LABEL = 'Total Claim';
export const DISTRESSED_EXPECTED_FEE_LABEL = 'Expected Fee';
export const DISTRESSED_FEE_LABEL = 'Our Fee';

export interface DistressedFieldDef extends PipelineFieldDef {
  /** Column on `deals`. */
  dbColumn: string;
}

/**
 * The Distressed Debt-only deal fields, in display order. Single source for
 * the deal page, create form, list columns and the connector.
 */
export const DISTRESSED_FIELDS: readonly DistressedFieldDef[] = [
  { key: 'ddSaleType', dbColumn: 'dd_sale_types', label: 'Sale Type', type: 'multi-select', options: DISTRESSED_SALE_TYPES, column: 'full' },
  { key: 'ddTotalDebt', dbColumn: 'dd_total_debt', label: 'Total Debt', type: 'currency', column: 'right' },
  { key: 'ddDefaultStatus', dbColumn: 'dd_default_status', label: 'Default Status', type: 'select', options: DISTRESSED_DEFAULT_STATUSES, column: 'left' },
  { key: 'ddAskingPrice', dbColumn: 'dd_asking_price', label: 'Asking Price / Expected Recovery', type: 'currency', column: 'right' },
  { key: 'ddArr', dbColumn: 'dd_arr', label: 'Revenue / ARR', type: 'currency', column: 'left' },
  { key: 'ddNetRetention', dbColumn: 'dd_net_retention', label: 'Net Retention', type: 'percent', column: 'right' },
  { key: 'ddEbitda', dbColumn: 'dd_ebitda', label: 'EBITDA / Burn', type: 'currency', allowNegative: true, helperText: 'Negative = cash burn', column: 'left' },
  { key: 'ddMonthsOfCash', dbColumn: 'dd_months_of_cash', label: 'Months of Cash', type: 'number', column: 'right' },
  { key: 'ddPrincipal', dbColumn: 'dd_principal', label: 'Principal', type: 'currency', column: 'left' },
  { key: 'ddExpectedPrice', dbColumn: 'dd_expected_price', label: 'Expected Price', type: 'currency', helperText: 'Our Fee is charged on this', column: 'right' },
  { key: 'ddCreditBid', dbColumn: 'dd_credit_bid', label: 'Lender Credit Bid', type: 'currency', helperText: 'Used for the fee when there is no Expected Price', column: 'left' },
  { key: 'ddBidDeadline', dbColumn: 'dd_bid_deadline', label: 'Bid Deadline', type: 'date', column: 'right' },
  { key: 'ddAuctionDate', dbColumn: 'dd_auction_date', label: 'Auction Date', type: 'date', column: 'left' },
  { key: 'ddCloseDeadline', dbColumn: 'dd_close_deadline', label: 'Close Deadline', type: 'date', column: 'right' },
  { key: 'ddIntermediaryName', dbColumn: 'dd_intermediary_name', label: 'Sale Agent', type: 'text', column: 'left' },
  { key: 'ddIntermediaryContactId', dbColumn: 'dd_intermediary_contact_id', label: 'Sale Agent Contact', type: 'contact', column: 'right' },
];
export type DistressedFieldValue = string | number | string[] | null;
/** A stored Sale Type as a list: the list column, or the retired single value as a one-item list. */
export function normalizeSaleTypes(value: unknown): string[] | null {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  const out = [...new Set(list.map((v) => String(v ?? '').trim()).filter(Boolean))];
  return out.length ? out : null;
}
/** Reads the Distressed Debt fields from a `deals` row into Deal (camelCase) keys. */
export function mapDistressedFieldsFromRow(row: Record<string, unknown> | null | undefined): Record<string, DistressedFieldValue> {
  const out: Record<string, DistressedFieldValue> = {};
  for (const f of DISTRESSED_FIELDS) {
    const v = row?.[f.dbColumn];
    if (f.type === 'multi-select') out[f.key] = normalizeSaleTypes(v ?? (f.dbColumn === 'dd_sale_types' ? row?.dd_sale_type : null));
    else if (v === null || v === undefined || v === '') out[f.key] = null;
    else if (f.type === 'date') out[f.key] = String(v).slice(0, 10);
    else if (f.type === 'select' || f.type === 'text' || f.type === 'contact') out[f.key] = String(v);
    else out[f.key] = Number(v);
  }
  return out;
}
export const DISTRESSED_DB_COLUMNS: readonly string[] = DISTRESSED_FIELDS.map((f) => f.dbColumn);

export const PIPELINE_FIELD_SCHEMAS: Record<string, PipelineSchema> = {
  distressed: {
    sectionLabel: 'Distressed Debt',
    showSectionLabel: true,
    stacked: true,
    fields: [
      // Existing deal fields, relabelled for this pipeline only.
      { key: 'value', label: DISTRESSED_DEAL_SIZE_LABEL, type: 'currency', emptyAsZero: true, column: 'left' },
      { key: 'successFeePercent', label: DISTRESSED_FEE_LABEL, type: 'percent', emptyAsZero: true, column: 'right' },
      ...DISTRESSED_FIELDS,
    ],
  },
  finserv: {
    sectionLabel: 'FinServ Details',
    fields: [
      // Contact Email, Lead Source, and Referral Source (Person) have been
      // migrated into the shared Deal Information fields (Client Contact,
      // Sourced Via, Referral Source) and are intentionally hidden here for
      // FinServ deals. The underlying columns remain populated for legacy
      // data integrity.
      // Ordered so the 2-column grid reads as tight, balanced row pairs:
      //   Row 1: Opportunity Type | Fee Type           (commercial)
      //   Row 2: MRR              | One-Time Revenue   (commercial)
      //   Row 3: Contract Start   | Projected Close    (dates)
      //   Row 4: Contract End     | On Hold            (dates + compact status)
      //   Row 5: Services Offered (full width)
      { key: 'clientType', label: 'Client Type', type: 'select', options: FINSERV_CLIENT_TYPES, column: 'left' },
      { key: 'opportunityType', label: 'Opportunity Type', type: 'select', options: FINSERV_OPPORTUNITY_TYPES, column: 'left' },
      { key: 'feeType', label: 'Fee Type', type: 'select', options: FINSERV_FEE_TYPES, column: 'right' },
      { key: 'mrr', label: 'MRR', type: 'currency', placeholder: '0', column: 'left' },
      { key: 'oneTimeRevenue', label: 'One-Time Revenue', type: 'currency', placeholder: '0', column: 'right' },
      { key: 'contractStartDate', label: 'Contract Start', type: 'date', column: 'left' },
      { key: 'projectedCloseDate', label: 'Projected Close', type: 'date', column: 'right' },
      { key: 'contractEndDate', label: 'Contract End', type: 'date', column: 'left' },
      { key: 'onHold', label: 'On Hold', type: 'switch', column: 'right' },
      { key: 'servicesOffered', label: 'Services Offered', type: 'multi-select', options: FINSERV_SERVICES, column: 'full' },
    ],
  },
  // naitive / standard pipelines currently have no extra fields beyond the
  // shared Deal Information set. Add entries here as new pipeline-specific
  // attributes are introduced.
};

export function getPipelineSchema(dealClass: string | null | undefined): PipelineSchema | null {
  if (!dealClass) return null;
  return PIPELINE_FIELD_SCHEMAS[dealClass] ?? null;
}