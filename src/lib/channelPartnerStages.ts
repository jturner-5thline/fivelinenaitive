export type ChannelPartnerStageKey = 'prospect' | 'nurturing' | 'trial' | 'engaged';

export const CHANNEL_PARTNER_STAGES: { key: ChannelPartnerStageKey; label: string; definition: string }[] = [
  { key: 'prospect', label: 'Prospect', definition: 'We have spoken with them, but it is not yet clear there is real mutual interest.' },
  { key: 'nurturing', label: 'Nurturing', definition: 'We have met and they understand the Embedded Debt offer.' },
  { key: 'trial', label: 'Trial', definition: 'A first client deal has been brought in or is being scoped together.' },
  { key: 'engaged', label: 'Engaged', definition: 'A signed partner agreement and repeat deals.' },
];

/**
 * Maps an existing partner pipeline stage name onto the 4-stage Channel
 * Partner view. Returns null for stages that leave the pipeline
 * (Terminated, Not a fit, Dormant).
 */
export function channelPartnerStageFor(stageName: string | null | undefined): ChannelPartnerStageKey | null {
  const n = (stageName || '').trim().toLowerCase();
  if (!n) return 'prospect';
  if (/terminat|not a fit|dormant|lost/.test(n)) return null;
  if (/active partner|engaged|agreement signed|^active$/.test(n)) return 'engaged';
  if (/trial|pilot|proposal|agreement/.test(n)) return 'trial';
  if (/nurtur|discussion|contacted/.test(n)) return 'nurturing';
  return 'prospect';
}
