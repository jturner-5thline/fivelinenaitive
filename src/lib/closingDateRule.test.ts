import { describe, it, expect } from 'vitest';
import {
  CLOSING_DATE_OFF_TRACK_MESSAGE, CLOSING_DATE_REQUIRED_MESSAGE, closingDateBlockMessage, closingDateErrorMessage,
  isClosingDateBlocked, stageRequiresClosingDate,
} from './closingDateRule';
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

describe('Off Track deals', () => {
  const offTrack = (stage: string, closingDate: string | null = null) => ({ ...deal(stage, closingDate), status: 'off-track' });

  it('need no closing date in any stage, including when moved, cleared or created', () => {
    expect(closingDateBlockMessage(pipelines, null, offTrack('terms-issued'))).toBeNull();
    expect(closingDateBlockMessage(pipelines, offTrack('pre-credit-needs'), { stage: 'proposal-issued' })).toBeNull();
    expect(closingDateBlockMessage(pipelines, { ...offTrack('terms-issued', '2027-03-01') }, { closingDate: null })).toBeNull();
    expect(closingDateBlockMessage(pipelines, { ...deal('terms-issued', '2027-03-01'), status: 'on-track' }, { status: 'off-track', closingDate: null })).toBeNull();
  });
  it('need one again when leaving for On Track, At Risk or no status', () => {
    for (const status of ['on-track', 'at-risk', null]) {
      expect(closingDateBlockMessage(pipelines, offTrack('in-due-diligence'), { status }), String(status)).toBe(CLOSING_DATE_OFF_TRACK_MESSAGE);
      expect(closingDateBlockMessage(pipelines, offTrack('in-due-diligence'), { status, closingDate: '2027-03-01' })).toBeNull();
      expect(closingDateBlockMessage(pipelines, offTrack('pre-credit-needs'), { status })).toBeNull();
    }
  });
  it('need none when leaving for On Hold or archived', () => {
    for (const status of ['on-hold', 'archived']) {
      expect(closingDateBlockMessage(pipelines, offTrack('terms-issued'), { status }), status).toBeNull();
      expect(closingDateBlockMessage(pipelines, offTrack('terms-issued', '2027-03-01'), { status, closingDate: null })).toBeNull();
    }
    expect(closingDateBlockMessage(pipelines, offTrack('pre-credit-needs'), { status: 'on-hold', stage: 'terms-issued' }))
      .toBe(CLOSING_DATE_REQUIRED_MESSAGE);
  });
  it('recognises either message from a refused save', () => {
    expect(closingDateErrorMessage({ message: CLOSING_DATE_OFF_TRACK_MESSAGE })).toBe(CLOSING_DATE_OFF_TRACK_MESSAGE);
    expect(closingDateErrorMessage({ message: `x: ${CLOSING_DATE_REQUIRED_MESSAGE}` })).toBe(CLOSING_DATE_REQUIRED_MESSAGE);
    expect(closingDateErrorMessage(new Error('other'))).toBeNull();
  });
});

describe('connector update check', () => {
  const sb = (row: { stage: string; closing_date: string | null; status?: string }) => ({
    from: (table: string) => ({
      select: () => ({
        eq: () => table === 'deals'
          ? { maybeSingle: async () => ({ data: { company_id: 'ws', pipeline_id: 'active', ...row }, error: null }) }
          : Promise.resolve({ data: [{ id: 'active', is_default: true, stages, closing_date_required_from_stage: 'proposal-issued' }], error: null }),
      }),
    }),
  }) as unknown as Parameters<typeof closingDateBlocksUpdate>[0];

  it('resolves stage labels and refuses moves or clears without a date', async () => {
    expect(await closingDateBlocksUpdate(sb({ stage: 'pre-credit-needs', closing_date: null }), 'd', { stage: 'Proposal Issued' })).toBe(CLOSING_DATE_REQUIRED_MESSAGE);
    expect(await closingDateBlocksUpdate(sb({ stage: 'terms-issued', closing_date: '2027-03-01' }), 'd', { closing_date: null })).toBe(CLOSING_DATE_REQUIRED_MESSAGE);
    expect(await closingDateBlocksUpdate(sb({ stage: 'terms-issued', closing_date: null }), 'd', { stage: 'Terms Issued' })).toBeNull();
    expect(await closingDateBlocksUpdate(sb({ stage: 'pre-credit-needs', closing_date: null }), 'd', { stage: 'proposal-issued', closing_date: '2027-03-01' })).toBeNull();
  });
  it('exempts a deal that is Off Track', async () => {
    const offTrack = sb({ stage: 'terms-issued', closing_date: null, status: 'off-track' });
    expect(await closingDateBlocksUpdate(offTrack, 'd', { stage: 'In Due Diligence' })).toBeNull();
    expect(await closingDateBlocksUpdate(offTrack, 'd', { closing_date: null })).toBeNull();
  });
});
