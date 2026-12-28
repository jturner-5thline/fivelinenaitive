import { describe, it, expect } from 'vitest';
import { isClosingDateBlocked, stageRequiresClosingDate } from './closingDateRule';
import { closingDateBlocksUpdate } from './mcp/closingDateCheck';

const stages = [
  ['on-hold', 'Deal/Diligence Paused/On Hold'],
  ['ndaneeds-list-sent', 'NDA/Needs List Sent'],
  ['pre-credit-needs', 'Pre-Credit Needs'],
  ['initial-lender-review', 'Initial Lender Review'],
  ['proposal-issued', 'Proposal Issued'],
  ['agreement-pending', 'Agreement Pending'],
  ['final-credit-items', 'Final Credit Items'],
  ['write-up-pending', 'Write-Up Pending'],
  ['submitted-to-lenders', 'Submitted to Lenders'],
  ['lenders-in-review', 'Lenders in Review'],
  ['terms-issued', 'Terms Issued'],
  ['in-due-diligence', 'In Due Diligence'],
  ['funded-invoiced', 'Funded / Invoiced'],
  ['closed-won', 'Closed Won'],
  ['closed-lost', 'Closed Lost'],
].map(([id, label]) => ({ id, label }));

const pipelines = [
  { id: 'active', isDefault: true, stages, closingDateRequiredFrom: 'proposal-issued' },
  { id: 'dev', isDefault: false, stages },
];
const deal = (stage: string, closingDate: string | null = null, pipelineId = 'active') => ({ stage, closingDate, pipelineId });
const required = stages.slice(4, 13).map((s) => s.id);
const exempt = ['on-hold', 'Client Paused Deal', 'closed-won', 'closed-lost'];
const early = ['ndaneeds-list-sent', 'pre-credit-needs', 'initial-lender-review'];

describe('closing date requirement', () => {
  it('is required from Proposal Issued through every later open stage', () => {
    for (const stage of required) expect(stageRequiresClosingDate(pipelines, 'active', stage), stage).toBe(true);
  });
  it('exempts paused, on hold, closed and earlier stages', () => {
    for (const stage of [...exempt, ...early]) expect(stageRequiresClosingDate(pipelines, 'active', stage), stage).toBe(false);
  });
  it('leaves other pipelines alone', () => {
    expect(isClosingDateBlocked(pipelines, null, deal('proposal-issued', null, 'dev'))).toBe(false);
  });
  it('blocks creating or moving without a date, and allows it with one', () => {
    expect(isClosingDateBlocked(pipelines, null, deal('terms-issued'))).toBe(true);
    expect(isClosingDateBlocked(pipelines, deal('pre-credit-needs'), { stage: 'proposal-issued' })).toBe(true);
    expect(isClosingDateBlocked(pipelines, deal('pre-credit-needs', null, 'dev'), { pipelineId: 'active', stage: 'proposal-issued' })).toBe(true);
    expect(isClosingDateBlocked(pipelines, deal('pre-credit-needs'), { stage: 'proposal-issued', closingDate: '2027-03-01' })).toBe(false);
  });
  it('blocks clearing the date on a deal in those stages, but not while closing it', () => {
    const dated = deal('lenders-in-review', '2027-03-01');
    expect(isClosingDateBlocked(pipelines, dated, { closingDate: null })).toBe(true);
    expect(isClosingDateBlocked(pipelines, dated, { closingDate: null, stage: 'closed-lost' })).toBe(false);
  });
  it('keeps an existing dateless deal editable until it is moved', () => {
    const legacy = deal('final-credit-items');
    expect(isClosingDateBlocked(pipelines, legacy, {})).toBe(false);
    expect(isClosingDateBlocked(pipelines, legacy, { stage: 'final-credit-items', closingDate: null })).toBe(false);
    expect(isClosingDateBlocked(pipelines, legacy, { stage: 'write-up-pending' })).toBe(true);
  });
});

describe('connector update check', () => {
  const sb = (row: { stage: string; closing_date: string | null }) => ({
    from: (table: string) => ({
      select: () => ({
        eq: () => table === 'deals'
          ? { maybeSingle: async () => ({ data: { company_id: 'ws', pipeline_id: 'active', ...row }, error: null }) }
          : Promise.resolve({ data: [{ id: 'active', is_default: true, stages, closing_date_required_from_stage: 'proposal-issued' }], error: null }),
      }),
    }),
  }) as unknown as Parameters<typeof closingDateBlocksUpdate>[0];

  it('resolves stage labels and refuses moves or clears without a date', async () => {
    expect(await closingDateBlocksUpdate(sb({ stage: 'pre-credit-needs', closing_date: null }), 'd', { stage: 'Proposal Issued' })).toBe(true);
    expect(await closingDateBlocksUpdate(sb({ stage: 'terms-issued', closing_date: '2027-03-01' }), 'd', { closing_date: null })).toBe(true);
    expect(await closingDateBlocksUpdate(sb({ stage: 'terms-issued', closing_date: null }), 'd', { stage: 'Terms Issued' })).toBe(false);
    expect(await closingDateBlocksUpdate(sb({ stage: 'pre-credit-needs', closing_date: null }), 'd', { stage: 'proposal-issued', closing_date: '2027-03-01' })).toBe(false);
  });
});
