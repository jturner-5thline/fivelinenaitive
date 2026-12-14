import { describe, it, expect } from 'vitest';
import { allowedMoveTargets, DISTRESSED_DEBT_STAGES, DISTRESSED_DEFAULT_STAGE_ID, genericStageId } from './distressedDebtPipeline';
import { getDealInactiveReason } from '@/utils/dealLifecycle';
import { isDealNotificationSuppressed } from '@/utils/dealNotificationSuppression';
import { isLenderEligibleForAttention } from '@/utils/lenderAttentionEligibility';
import { resolveStage } from '@/lib/mcp/dealCreate';

const pipes = [
  { id: 'a', name: 'Active Deals' },
  { id: 'b', name: 'In Development' },
  { id: 'dd', name: 'Distressed Debt' },
];

describe('Distressed Debt isolation', () => {
  it('a Distressed Debt deal cannot move to any other pipeline', () => {
    expect(allowedMoveTargets(pipes, 'dd').map((p) => p.id)).toEqual(['dd']);
  });
  it('other deals cannot move into Distressed Debt', () => {
    expect(allowedMoveTargets(pipes, 'a').map((p) => p.id)).toEqual(['a', 'b']);
  });
  it('has exactly the nine requested stages in order', () => {
    expect(DISTRESSED_DEBT_STAGES.map((s) => [s.id, s.label])).toEqual([
      ['dd-on-hold', 'On Hold'],
      ['dd-initial-review', 'Initial Review'],
      ['dd-preview', 'Preview'],
      ['dd-nda-materials', 'NDA & Materials'],
      ['dd-offer-bid', 'Offer / Bid'],
      ['dd-diligence-docs', 'Diligence & Docs'],
      ['dd-closing', 'Closing'],
      ['dd-closed-won', 'Closed Won'],
      ['dd-closed-lost', 'Closed Lost'],
    ]);
  });
  it('Closed Won and Closed Lost count as closed, On Hold as on hold', () => {
    expect(getDealInactiveReason({ stage: 'dd-closed-won', status: null } as any)).toBe('closed-won');
    expect(getDealInactiveReason({ stage: 'dd-closed-lost', status: null } as any)).toBe('closed-lost');
    expect(getDealInactiveReason({ stage: 'dd-on-hold', status: null } as any)).toBe('on-hold');
    expect(getDealInactiveReason({ stage: 'dd-closing', status: null } as any)).toBeNull();
    expect(isDealNotificationSuppressed({ stage: 'dd-on-hold' })).toBe(true);
    expect(isDealNotificationSuppressed({ stage: 'dd-preview' })).toBe(false);
    for (const stage of ['dd-on-hold', 'dd-closed-won', 'dd-closed-lost']) {
      expect(isLenderEligibleForAttention({ stage: 'active' }, { stage })).toBe(false);
    }
    expect(isLenderEligibleForAttention({ stage: 'active' }, { stage: 'dd-closing' })).toBe(true);
  });
  it('leaves every other stage id unchanged', () => {
    expect(genericStageId('fs-closed-won')).toBe('fs-closed-won');
    expect(genericStageId('dd-closing')).toBe('dd-closing');
    expect(genericStageId(null)).toBeNull();
  });
  it('new deals start in Initial Review, not On Hold', () => {
    expect(DISTRESSED_DEFAULT_STAGE_ID).toBe('dd-initial-review');
    const pipeline = { id: 'dd', name: 'Distressed Debt', is_default: false, stages: DISTRESSED_DEBT_STAGES } as any;
    expect(resolveStage(pipeline, undefined, null).stage?.id).toBe('dd-initial-review');
    expect(resolveStage(pipeline, 'On Hold', null).stage?.id).toBe('dd-on-hold');
  });
});

import { DISTRESSED_FIELDS, mapDistressedFieldsFromRow, getPipelineSchema, DISTRESSED_DEFAULT_FEE_PERCENT } from '@/config/pipelineFieldSchemas';
import { parseDistressedFieldInput } from '@/components/distressed/DistressedCreateDealDialog';
import { dealOptionList, distressedFieldErrors, validateDealOption } from '@/lib/mcp/dealFieldOptions';
import { closestMatches } from '@/lib/mcp/fieldOptions';

describe('Distressed Debt fields', () => {
  const field = (key: string) => DISTRESSED_FIELDS.find((f) => f.key === key)!;

  it('has the fields in the requested order with their columns', () => {
    expect(DISTRESSED_FIELDS.map((f) => [f.dbColumn, f.label])).toEqual([
      ['dd_sale_types', 'Sale Type'],
      ['dd_total_debt', 'Total Debt'],
      ['dd_default_status', 'Default Status'],
      ['dd_asking_price', 'Asking Price / Expected Recovery'],
      ['dd_arr', 'Revenue / ARR'],
      ['dd_net_retention', 'Net Retention'],
      ['dd_ebitda', 'EBITDA / Burn'],
      ['dd_months_of_cash', 'Months of Cash'],
      ['dd_principal', 'Principal'],
      ['dd_expected_price', 'Expected Price'],
      ['dd_credit_bid', 'Lender Credit Bid'],
      ['dd_bid_deadline', 'Bid Deadline'],
      ['dd_auction_date', 'Auction Date'],
      ['dd_close_deadline', 'Close Deadline'],
      ['dd_intermediary_name', 'Sale Agent'],
      ['dd_intermediary_contact_id', 'Sale Agent Contact'],
    ]);
    expect(field('ddSaleType').type).toBe('multi-select');
    expect(['ddBidDeadline', 'ddAuctionDate', 'ddCloseDeadline'].map((k) => field(k).type)).toEqual(['date', 'date', 'date']);
    expect(['ddPrincipal', 'ddExpectedPrice', 'ddCreditBid'].map((k) => field(k).type)).toEqual(['currency', 'currency', 'currency']);
    expect(field('ddSaleType').options).toEqual(['Note Sale', 'Article 9 Auction', 'Recap', 'Consensual Sale']);
    expect(field('ddDefaultStatus').options).toEqual(['Current', 'In Default', 'Forbearance / Waiver']);
    expect(field('ddEbitda').helperText).toBe('Negative = cash burn');
  });
  it('shows only on Distressed Debt deals, with Deal Size shown as Total Claim and Our Fee relabelled', () => {
    const labels = getPipelineSchema('distressed')!.fields.map((f) => f.label);
    expect(labels.slice(0, 2)).toEqual(['Total Claim', 'Our Fee']);
    expect(labels.slice(2)).toEqual(DISTRESSED_FIELDS.map((f) => f.label));
    for (const other of ['standard', 'naitive', 'finserv']) {
      const keys = (getPipelineSchema(other)?.fields ?? []).map((f) => f.key);
      expect(keys.some((k) => k.startsWith('dd'))).toBe(false);
    }
  });
  it('Our Fee defaults to 3%', () => {
    expect(DISTRESSED_DEFAULT_FEE_PERCENT).toBe(3);
  });
  it('only EBITDA / Burn accepts a negative amount', () => {
    expect(parseDistressedFieldInput(field('ddEbitda'), '-1,250,000')).toBe(-1250000);
    expect(parseDistressedFieldInput(field('ddTotalDebt'), '-5')).toBeNull();
    expect(parseDistressedFieldInput(field('ddTotalDebt'), '$4,000,000')).toBe(4000000);
    expect(parseDistressedFieldInput(field('ddNetRetention'), '')).toBeNull();
  });
  it('reads a deal row', () => {
    const mapped = mapDistressedFieldsFromRow({ dd_sale_types: ['Recap', 'Note Sale'], dd_ebitda: '-250000', dd_net_retention: 104.5, dd_months_of_cash: null, dd_bid_deadline: '2027-02-01', dd_intermediary_name: 'Resolute', dd_expected_price: '4000000' });
    expect(mapped).toMatchObject({ ddSaleType: ['Recap', 'Note Sale'], ddEbitda: -250000, ddNetRetention: 104.5, ddMonthsOfCash: null, ddTotalDebt: null, ddBidDeadline: '2027-02-01', ddIntermediaryName: 'Resolute', ddExpectedPrice: 4000000, ddCreditBid: null });
  });
  it('Sale Type is a list: an old single value reads as a one-item list, nothing selected as not set', () => {
    expect(mapDistressedFieldsFromRow({ dd_sale_type: 'Recap', dd_sale_types: null }).ddSaleType).toEqual(['Recap']);
    expect(mapDistressedFieldsFromRow({ dd_sale_types: [] }).ddSaleType).toBeNull();
    expect(parseDistressedFieldInput(field('ddSaleType'), ['Note Sale', 'Article 9 Auction'])).toEqual(['Note Sale', 'Article 9 Auction']);
    expect(parseDistressedFieldInput(field('ddSaleType'), [])).toBeNull();
    expect(parseDistressedFieldInput(field('ddBidDeadline'), '2027-02-01')).toBe('2027-02-01');
    expect(parseDistressedFieldInput(field('ddBidDeadline'), 'soon')).toBeNull();
    expect(parseDistressedFieldInput(field('ddIntermediaryName'), ' Resolute ')).toBe('Resolute');
  });
  it('connector rejects the fields outside Distressed Debt and validates the option lists', () => {
    expect(distressedFieldErrors({ dd_total_debt: 5, company: 'x' }, false).map((e) => e.field)).toEqual(['dd_total_debt']);
    expect(distressedFieldErrors({ dd_total_debt: 5 }, true)).toEqual([]);
    const sale = dealOptionList('dd_sale_type', null);
    expect(validateDealOption('dd_sale_type', 'note sale', sale, true, closestMatches).value).toEqual(['Note Sale']);
    expect(validateDealOption('dd_sale_type', ['recap', 'Consensual Sale'], sale, true, closestMatches).value).toEqual(['Recap', 'Consensual Sale']);
    expect(distressedFieldErrors({ dd_sale_type: ['Recap'], dd_expected_price: 1 }, false).map((e) => e.field).sort()).toEqual(['dd_expected_price', 'dd_sale_type']);
    expect(validateDealOption('dd_sale_type', 'Fire Sale', sale, true, closestMatches).error?.invalid).toEqual(['Fire Sale']);
    const status = dealOptionList('dd_default_status', null);
    expect(validateDealOption('dd_default_status', 'In Default', status, false, closestMatches).value).toBe('In Default');
    expect(validateDealOption('dd_default_status', 'Late', status, false, closestMatches).error).toBeDefined();
  });
});

import { saleTypeToStorage, presentDealRow } from '@/lib/mcp/dealFieldOptions';

describe('Distressed Debt Sale Type through the connector', () => {
  it('stores an array, a single string or a clear in the list column', () => {
    const a: Record<string, unknown> = { dd_sale_type: ['Recap', 'Note Sale'] }; saleTypeToStorage(a);
    expect(a).toEqual({ dd_sale_types: ['Recap', 'Note Sale'] });
    const b: Record<string, unknown> = { dd_sale_type: 'Recap' }; saleTypeToStorage(b);
    expect(b).toEqual({ dd_sale_types: ['Recap'] });
    const c: Record<string, unknown> = { dd_sale_type: null }; saleTypeToStorage(c);
    expect(c).toEqual({ dd_sale_types: null });
    const d: Record<string, unknown> = { dd_sale_type: [] }; saleTypeToStorage(d);
    expect(d).toEqual({ dd_sale_types: null });
    const untouched: Record<string, unknown> = { value: 5 }; saleTypeToStorage(untouched);
    expect(untouched).toEqual({ value: 5 });
  });
  it('returns dd_sale_type as an array and flags an unknown expected fee', () => {
    expect(presentDealRow({ id: '1', deal_class: 'distressed', dd_sale_type: 'Recap', dd_sale_types: ['Recap', 'Note Sale'], total_fee: null }))
      .toEqual({ id: '1', deal_class: 'distressed', dd_sale_type: ['Recap', 'Note Sale'], total_fee: null, expected_fee: null, expected_fee_tbd: true });
    expect(presentDealRow({ id: '1', deal_class: 'distressed', dd_sale_types: null, total_fee: 120000 }))
      .toMatchObject({ dd_sale_type: null, expected_fee: 120000, expected_fee_tbd: false });
    expect(presentDealRow({ id: '2', deal_class: 'standard', total_fee: 5 })).toEqual({ id: '2', deal_class: 'standard', total_fee: 5 });
  });
});
