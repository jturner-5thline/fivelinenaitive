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
  | 'switch';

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
export const DISTRESSED_DEAL_SIZE_LABEL = 'Deal Size (Loan Balance)';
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
  { key: 'ddSaleType', dbColumn: 'dd_sale_type', label: 'Sale Type', type: 'select', options: DISTRESSED_SALE_TYPES, column: 'left' },
  { key: 'ddTotalDebt', dbColumn: 'dd_total_debt', label: 'Total Debt', type: 'currency', column: 'right' },
  { key: 'ddDefaultStatus', dbColumn: 'dd_default_status', label: 'Default Status', type: 'select', options: DISTRESSED_DEFAULT_STATUSES, column: 'left' },
  { key: 'ddAskingPrice', dbColumn: 'dd_asking_price', label: 'Asking Price / Expected Recovery', type: 'currency', column: 'right' },
  { key: 'ddArr', dbColumn: 'dd_arr', label: 'Revenue / ARR', type: 'currency', column: 'left' },
  { key: 'ddNetRetention', dbColumn: 'dd_net_retention', label: 'Net Retention', type: 'percent', column: 'right' },
  { key: 'ddEbitda', dbColumn: 'dd_ebitda', label: 'EBITDA / Burn', type: 'currency', allowNegative: true, helperText: 'Negative = cash burn', column: 'left' },
  { key: 'ddMonthsOfCash', dbColumn: 'dd_months_of_cash', label: 'Months of Cash', type: 'number', column: 'right' },
];
/** Reads the Distressed Debt fields from a `deals` row into Deal (camelCase) keys. */
export function mapDistressedFieldsFromRow(row: Record<string, unknown> | null | undefined): Record<string, string | number | null> {
  const out: Record<string, string | number | null> = {};
  for (const f of DISTRESSED_FIELDS) {
    const v = row?.[f.dbColumn];
    if (v === null || v === undefined || v === '') out[f.key] = null;
    else out[f.key] = f.type === 'select' ? String(v) : Number(v);
  }
  return out;
}
export const DISTRESSED_DB_COLUMNS: readonly string[] = DISTRESSED_FIELDS.map((f) => f.dbColumn);

export const PIPELINE_FIELD_SCHEMAS: Record<string, PipelineSchema> = {
  distressed: {
    sectionLabel: 'Distressed Debt',
    showSectionLabel: true,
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