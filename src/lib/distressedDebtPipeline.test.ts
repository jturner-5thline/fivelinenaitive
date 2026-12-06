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
