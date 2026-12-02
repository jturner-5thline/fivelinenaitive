/**
 * Option lists behind the deal dropdowns (Deal Type, Sourced Via, Engagement,
 * Business Model). Shared by the app's hooks/contexts and the MCP create_deal
 * validator so both accept exactly the same values. Pure: no browser imports.
 */
import { ENGAGEMENT_TYPE_CONFIG } from '../../types/deal';
import { DEFAULT_DEAL_SOURCED_VIA_OPTIONS } from '../../constants/dealSourcedVia';
import { INDUSTRY_OPTIONS } from '../../constants/industries';

export interface DealTypeOption { id: string; label: string }
export interface EngagementOption { id: string; label: string }

export const DEFAULT_DEAL_TYPES: DealTypeOption[] = [
  { id: 'growth-capital', label: 'Growth Capital' },
  { id: 'capex-financing', label: 'CapEx Financing' },
  { id: 'abl', label: 'ABL' },
  { id: 'acquisition-financing', label: 'Acquisition Financing' },
  { id: 'refinancing', label: 'Refinancing' },
  { id: 'micro-debt', label: 'Micro Debt' },
];

/** company_settings.deal_types → valid {id,label} entries, or null when none are stored. */
export function parseDealTypesFromJson(json: unknown): DealTypeOption[] | null {
  if (!json || !Array.isArray(json)) return null;
  const valid = json.filter((item): item is { id: string; label: string } => {
    return (
      typeof item === 'object' &&
      item !== null &&
      typeof (item as Record<string, unknown>).id === 'string' &&
      typeof (item as Record<string, unknown>).label === 'string'
    );
  });
  return valid.length > 0 ? valid : null;
}

/** company_settings.deal_sourced_via_options → trimmed unique strings. */
export function sanitizeSourcedViaOptions(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  return Array.from(
    new Set(
      list
        .map((v) => (typeof v === 'string' ? v.trim() : ''))
        .filter((v) => v.length > 0),
    ),
  );
}

/** Workspace Sourced Via list, falling back to the built-in defaults. */
export function resolveSourcedViaOptions(stored: unknown): string[] {
  const sanitized = sanitizeSourcedViaOptions(stored);
  return sanitized.length > 0 ? sanitized : [...DEFAULT_DEAL_SOURCED_VIA_OPTIONS];
}

export const DEFAULT_ENGAGEMENT_OPTIONS: EngagementOption[] = Object.entries(ENGAGEMENT_TYPE_CONFIG)
  .map(([id, c]) => ({ id, label: c.label }));

export function slugifyEngagement(label: string) {
  return label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** company_settings.deal_info_layout.engagement_options → valid unique options. */
export function sanitizeEngagementOptions(list: unknown): EngagementOption[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: EngagementOption[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const label = String((item as Record<string, unknown>).label ?? '').trim();
    const id = String((item as Record<string, unknown>).id ?? '').trim() || slugifyEngagement(label);
    if (!label || !id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, label });
  }
  return out;
}

/** Workspace Engagement list from deal_info_layout, falling back to the defaults. */
export function resolveEngagementOptions(dealInfoLayout: unknown): EngagementOption[] {
  const raw = dealInfoLayout && typeof dealInfoLayout === 'object'
    ? (dealInfoLayout as Record<string, unknown>).engagement_options
    : undefined;
  const list = sanitizeEngagementOptions(raw);
  return list.length > 0 ? list : DEFAULT_ENGAGEMENT_OPTIONS;
}

/** company_settings.industry_options → trimmed, case-insensitively unique values. */
export function cleanIndustryOptions(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  return values
    .map((v) => String(v ?? '').trim())
    .filter((v) => {
      if (!v) return false;
      const k = v.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}

/** Business Model options: the shared workspace industry list, else the canonical defaults. */
export function resolveBusinessModelOptions(stored: unknown): string[] {
  const cleaned = cleanIndustryOptions(stored);
  return cleaned.length > 0 ? cleaned : [...INDUSTRY_OPTIONS];
}
