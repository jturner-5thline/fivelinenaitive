/**
 * Pure, client-agnostic checklist-default config model and helpers. Shared by
 * the Create Deal form (browser) and the MCP `create_deal` tool (edge runtime),
 * so this module must not import the browser Supabase client.
 */

// ── Data model ──────────────────────────────────────────────

export interface ChecklistItemConfig {
  id: string;
  label: string;
  description?: string;
  order: number;
  required: boolean;
}

export interface RoundConfig {
  id: string;
  title: string;
  order: number;
  items: ChecklistItemConfig[];
}

export interface DealTypeChecklistConfig {
  id: string;
  dealTypeMatchString: string;
  rounds: RoundConfig[];
}

/** Top-level shape stored in company_settings.data_room_default_checklists */
export interface DefaultChecklistConfigV2 {
  version: 2;
  configs: DealTypeChecklistConfig[];
}

// Legacy shape for migration
export interface DefaultChecklistEntry {
  name: string;
  category: string;
  is_required: boolean;
  description?: string;
}

export interface DefaultChecklistConfig {
  [dealTypeId: string]: {
    label: string;
    items: DefaultChecklistEntry[];
  };
}

// ── Helpers ─────────────────────────────────────────────────

let _idCounter = 0;
export function genId(): string {
  return `${Date.now()}-${++_idCounter}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Migrate legacy flat config → v2 rounds-based config */
function migrateLegacy(legacy: DefaultChecklistConfig): DefaultChecklistConfigV2 {
  const configs: DealTypeChecklistConfig[] = Object.entries(legacy).map(([, val]) => ({
    id: genId(),
    dealTypeMatchString: String(val?.label ?? ''),
    rounds: [{
      id: genId(),
      title: 'Initial Items',
      order: 0,
      items: (val.items || []).map((item, idx) => ({
        id: genId(),
        label: item.name,
        description: item.description,
        order: idx,
        required: item.is_required,
      })),
    }],
  }));
  return { version: 2, configs };
}

function sanitizeV2Config(rawConfigs: unknown): DefaultChecklistConfigV2 {
  const configs = Array.isArray(rawConfigs) ? rawConfigs : [];
  return {
    version: 2,
    configs: configs
      .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object')
      .filter((c) => typeof c.dealTypeMatchString === 'string' && c.dealTypeMatchString.trim().length > 0)
      .map((c) => ({
        id: typeof c.id === 'string' ? c.id : genId(),
        dealTypeMatchString: c.dealTypeMatchString as string,
        rounds: (Array.isArray(c.rounds) ? c.rounds : [])
          .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object')
          .map((r, roundIdx) => ({
            id: typeof r.id === 'string' ? r.id : genId(),
            title: String(r.title ?? `Round ${roundIdx + 1}`),
            order: typeof r.order === 'number' ? r.order : roundIdx,
            items: (Array.isArray(r.items) ? r.items : [])
              .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
              .map((item, itemIdx) => ({
                id: typeof item.id === 'string' ? item.id : genId(),
                label: String(item.label ?? item.name ?? ''),
                description: typeof item.description === 'string' ? item.description : undefined,
                order: typeof item.order === 'number' ? item.order : itemIdx,
                required: Boolean(item.required ?? item.is_required),
              }))
              .filter((item) => item.label.trim().length > 0),
          })),
      })),
  };
}

export function parseChecklistConfig(raw: unknown): DefaultChecklistConfigV2 {
  if (!raw) return { version: 2, configs: [] };
  const obj = raw as Record<string, unknown>;
  if (Array.isArray(raw)) return { version: 2, configs: [] };
  if (obj.version === 2 || Array.isArray(obj.configs)) return sanitizeV2Config(obj.configs);
  // Legacy format
  return migrateLegacy(raw as DefaultChecklistConfig);
}

/** Normalize text for matching: lowercase, strip non-alphanumeric except spaces, collapse spaces */
function normalizeForMatch(value: unknown): string {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Find config for a deal type by exact match (case-insensitive, punctuation-resilient) against configured Deal Types. */
export function findMatchingConfig(
  configs: DealTypeChecklistConfig[],
  dealTypeText: string,
): DealTypeChecklistConfig | null {
  if (!dealTypeText) return null;
  const normalized = normalizeForMatch(dealTypeText);
  return configs.find(c => {
    if (!c || typeof c.dealTypeMatchString !== 'string' || !c.dealTypeMatchString.trim()) return false;
    if (!Array.isArray(c.rounds)) return false;
    return normalizeForMatch(c.dealTypeMatchString) === normalized;
  }) || null;
}
