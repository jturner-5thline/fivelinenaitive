/**
 * Client-agnostic deal-creation defaults: default milestones, Outstanding
 * Items checklists and the data-room checklist. The Create Deal form passes
 * the browser client and the MCP `create_deal` tool passes the caller-scoped
 * client, so both create deals with the same side effects. Must not import the
 * browser Supabase client (it also runs in the MCP edge function).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { addDays } from 'date-fns';
import { findMatchingConfig, parseChecklistConfig, type DefaultChecklistConfigV2 } from './checklistConfig';
import { applyDistressedDebtOpenItemsWith } from '../distressedDebtOpenItems';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sb = SupabaseClient<any, any, any>;

// ── Default milestones ──────────────────────────────────────

export type MilestoneTimingType = 'from_creation' | 'after_previous';

export interface DefaultMilestone {
  id: string;
  title: string;
  days_from_creation: number | null;
  timing_type?: MilestoneTimingType;
  position: number;
}

export interface DefaultMilestoneRow {
  deal_id: string;
  user_id: string;
  title: string;
  due_date: string | null;
  completed: boolean;
  position: number;
}

/** Fetch default milestones from the company-scoped DB table. */
export async function loadDefaultMilestones(sb: Sb, companyId: string): Promise<DefaultMilestone[]> {
  try {
    const { data, error } = await sb
      .from('default_milestones')
      .select('id, title, days_from_creation, timing_type, position')
      .eq('company_id', companyId)
      .order('position', { ascending: true });

    if (error) {
      console.error('Failed to load default milestones:', error);
      return [];
    }
    return (data || []) as unknown as DefaultMilestone[];
  } catch (error) {
    console.error('Failed to load default milestones:', error);
    return [];
  }
}

/**
 * Build the deal_milestones rows created with a new deal. "After previous"
 * milestones (except the first) start without a due date; the rest are dated
 * from the deal's creation.
 */
export function buildDefaultMilestoneRows(
  defaultMilestones: DefaultMilestone[],
  dealId: string,
  userId: string,
  now: Date = new Date(),
): DefaultMilestoneRow[] {
  const sortedMilestones = [...defaultMilestones].sort((a, b) => a.position - b.position);
  return sortedMilestones.map((m, index) => {
    const timingType = m.timing_type || 'from_creation';
    if (timingType === 'after_previous' && index > 0) {
      return { deal_id: dealId, user_id: userId, title: m.title, due_date: null, completed: false, position: index };
    }
    const dueDate = m.days_from_creation !== null ? addDays(now, m.days_from_creation) : null;
    return {
      deal_id: dealId,
      user_id: userId,
      title: m.title,
      due_date: dueDate ? dueDate.toISOString() : null,
      completed: false,
      position: index,
    };
  });
}

// ── Data-room (VDR) checklist ───────────────────────────────

/** Populate deal checklist items from the matching config for a deal's types */
export async function populateDefaultChecklistWith(
  sb: Sb,
  dealId: string,
  dealTypeText: string,
  companyId: string,
  userId: string,
): Promise<number> {
  try {
    // Fetch the config
    const { data, error } = await sb
      .from('company_settings')
      .select('data_room_default_checklists')
      .eq('company_id', companyId)
      .maybeSingle();

    if (error) throw error;
    const parsed = parseChecklistConfig(data?.data_room_default_checklists);
    const matched = findMatchingConfig(parsed.configs, dealTypeText);
    if (!matched || !matched.rounds.length) return 0;

    // Check if deal already has checklist items
    const { count } = await sb
      .from('deal_checklist_items')
      .select('id', { count: 'exact', head: true })
      .eq('deal_id', dealId);

    if (count && count > 0) return 0; // Already populated

    // Flatten rounds into items, using round title as category
    const items: {
      deal_id: string;
      name: string;
      category: string | null;
      description: string | null;
      is_required: boolean;
      position: number;
      created_by: string;
    }[] = [];

    let position = 0;
    for (const round of [...matched.rounds].sort((a, b) => a.order - b.order)) {
      for (const item of [...round.items].sort((a, b) => a.order - b.order)) {
        items.push({
          deal_id: dealId,
          name: item.label,
          category: round.title,
          description: item.description || null,
          is_required: item.required,
          position: position++,
          created_by: userId,
        });
      }
    }

    if (!items.length) return 0;

    const { error: insertError } = await sb
      .from('deal_checklist_items')
      .insert(items);

    if (insertError) throw insertError;
    return items.length;
  } catch (err) {
    console.error('Error populating default checklist:', err);
    return 0;
  }
}

// ── Outstanding Items: deal-type checklist rounds ──────────


/**
 * Parse stored checklist config from company_settings.
 */
function parseV2Config(raw: unknown): DefaultChecklistConfigV2 {
  if (!raw) return { version: 2, configs: [] };
  const obj = raw as Record<string, unknown>;
  if (Array.isArray(raw)) return { version: 2, configs: [] };
  if (obj.version === 2) return obj as unknown as DefaultChecklistConfigV2;
  if (!obj.version && Object.keys(obj).length === 0) return { version: 2, configs: [] };
  return { version: 2, configs: [] };
}

/** Normalize text for comparison: lowercase, collapse whitespace, trim */
function normalizeText(t: unknown): string {
  return String(t ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Normalize for round/key matching: lowercase + strip ALL spaces */
function normalizeKey(t: unknown): string {
  return String(t ?? '').toLowerCase().replace(/\s+/g, '');
}

/** Generate a stable item key from its label for dedup */
function itemKey(label: unknown): string {
  return String(label ?? '').toLowerCase().replace(/[^a-z0-9]/g, '').trim();
}

export interface AutoPopulateResult {
  inserted: number;
  skippedDuplicates: number;
  matchedDealType: string | null;
  matchedRound: string | null;
  sourceItemCount: number;
  reasons: string[];
}

/**
 * Automatically creates Outstanding Items for a deal from the matched
 * Deal-Type Checklist Defaults for the specified round.
 *
 * - Sets requester to "5th Line".
 * - Idempotent: skips items that already exist via source_metadata or description match.
 *
 * @returns AutoPopulateResult with full diagnostics
 */
export async function autoPopulateOutstandingItemsWith(
  sb: Sb,
  dealId: string,
  dealTypes: string[],
  companyId: string,
  userId: string,
  roundName: string = 'initial items',
): Promise<AutoPopulateResult> {
  const result: AutoPopulateResult = {
    inserted: 0,
    skippedDuplicates: 0,
    matchedDealType: null,
    matchedRound: null,
    sourceItemCount: 0,
    reasons: [],
  };

  const logPrefix = `[AutoPopulate] deal=${dealId} round="${roundName}"`;

  try {
    // 1. Fetch config
    const { data: settings, error: settingsError } = await sb
      .from('company_settings')
      .select('data_room_default_checklists')
      .eq('company_id', companyId)
      .maybeSingle();

    if (settingsError) {
      result.reasons.push(`Settings fetch error: ${settingsError.message}`);
      console.error(logPrefix, 'Settings error:', settingsError);
      return result;
    }

    if (!settings?.data_room_default_checklists) {
      result.reasons.push('No data_room_default_checklists found in company_settings');
      console.warn(logPrefix, 'No config found');
      return result;
    }

    const parsed = parseV2Config(settings.data_room_default_checklists);
    if (!parsed.configs.length) {
      result.reasons.push('Parsed config has 0 deal type configs');
      console.warn(logPrefix, 'Empty config');
      return result;
    }

    // 2. Find matching config — normalize deal types before matching
    let matchedConfig = null;
    let matchedDealTypeText = '';
    for (const dt of dealTypes) {
      const normalized = normalizeText(dt);
      matchedConfig = findMatchingConfig(parsed.configs, normalized);
      if (matchedConfig) {
        matchedDealTypeText = dt;
        break;
      }
    }

    if (!matchedConfig) {
      result.reasons.push(`No config matched for deal types: ${dealTypes.join(', ')}`);
      console.warn(logPrefix, 'No matching config for', dealTypes);
      return result;
    }

    result.matchedDealType = matchedConfig.dealTypeMatchString;
    console.log(logPrefix, `Matched config: "${matchedConfig.dealTypeMatchString}" from deal type "${matchedDealTypeText}"`);

    // 3. Find the requested round with normalized matching
    const normalizedTarget = normalizeKey(roundName);
    const matchedRound = matchedConfig.rounds.find(
      (r) => normalizeKey(r.title) === normalizedTarget,
    );

    if (!matchedRound) {
      result.reasons.push(`No round matched for "${roundName}" (normalized: "${normalizedTarget}"). Available rounds: ${matchedConfig.rounds.map(r => r.title).join(', ')}`);
      console.warn(logPrefix, 'No matching round');
      return result;
    }

    if (!matchedRound.items.length) {
      result.reasons.push(`Matched round "${matchedRound.title}" has 0 items`);
      console.warn(logPrefix, 'Round has no items');
      return result;
    }

    result.matchedRound = matchedRound.title;
    result.sourceItemCount = matchedRound.items.length;
    console.log(logPrefix, `Matched round: "${matchedRound.title}" with ${matchedRound.items.length} items`);

    // 4. Fetch existing outstanding items for dedup (both description and source_metadata)
    const { data: existingItems, error: fetchError } = await sb
      .from('outstanding_items')
      .select('description, source_metadata')
      .eq('deal_id', dealId);

    if (fetchError) {
      result.reasons.push(`Fetch existing items error: ${fetchError.message}`);
      console.error(logPrefix, 'Fetch error:', fetchError);
      return result;
    }

    // Build dedup sets: by source_metadata key and by description
    const existingBySourceKey = new Set<string>();
    const existingByDescription = new Set<string>();

    for (const item of existingItems || []) {
      existingByDescription.add(normalizeText(item.description));

      const meta = item.source_metadata as Record<string, unknown> | null;
      if (meta?.source_item_key && meta?.source_round) {
        existingBySourceKey.add(`${normalizeKey(meta.source_round as string)}::${meta.source_item_key}`);
      }
    }

    // 5. Build insert list
    const status = JSON.stringify({
      received: false,
      approved: false,
      deliveredToLenders: [],
      requestedBy: ['5th Line'],
    });

    // Get max position
    let nextPosition = 0;
    if (existingItems && existingItems.length > 0) {
      const { data: posData } = await sb
        .from('outstanding_items')
        .select('position')
        .eq('deal_id', dealId)
        .order('position', { ascending: false })
        .limit(1)
        .single();
      nextPosition = (posData?.position ?? -1) + 1;
    }

    const sourceRoundNormalized = normalizeKey(matchedRound.title);
    const inserts: {
      deal_id: string;
      description: string;
      status: string;
      user_id: string;
      priority: string;
      position: number;
      notes: string;
      source_metadata: Record<string, string>;
    }[] = [];
    let skipped = 0;

    for (const item of [...matchedRound.items].sort((a, b) => a.order - b.order)) {
      const key = itemKey(item.label);
      const sourceKey = `${sourceRoundNormalized}::${key}`;

      // Check duplicates by source metadata key first, then by description
      if (existingBySourceKey.has(sourceKey)) {
        skipped++;
        continue;
      }
      if (existingByDescription.has(normalizeText(item.label))) {
        skipped++;
        continue;
      }

      inserts.push({
        deal_id: dealId,
        description: item.label,
        status,
        user_id: userId,
        priority: 'normal',
        position: nextPosition + inserts.length,
        notes: `Auto-created from Deal-Type Checklist Defaults — ${matchedRound.title}`,
        source_metadata: {
          source_type: 'deal_type_checklist_default',
          source_round: matchedRound.title,
          source_deal_type_match: matchedConfig.dealTypeMatchString,
          source_item_key: key,
        },
      });
    }

    result.skippedDuplicates = skipped;

    if (!inserts.length) {
      result.reasons.push(`All ${matchedRound.items.length} items already exist (${skipped} duplicates skipped)`);
      console.log(logPrefix, 'All items already exist, nothing to insert');
      return result;
    }

    const { error: insertError } = await sb
      .from('outstanding_items')
      .insert(inserts);

    if (insertError) {
      result.reasons.push(`Insert error: ${insertError.message}`);
      console.error(logPrefix, 'Insert error:', insertError);
      return result;
    }

    result.inserted = inserts.length;
    console.log(logPrefix, `Inserted ${inserts.length} items, skipped ${skipped} duplicates. Matched: "${matchedConfig.dealTypeMatchString}" / "${matchedRound.title}"`);
    return result;
  } catch (err) {
    result.reasons.push(`Unexpected error: ${err}`);
    console.error(logPrefix, 'Unexpected error:', err);
    return result;
  }
}

/**
 * Check if the given pipeline_id is the Active (default) pipeline for a company.
 */
export async function isActivePipelineWith(
  sb: Sb,
  pipelineId: string | null | undefined,
  companyId: string,
): Promise<boolean> {
  if (!pipelineId) {
    return true;
  }
  const { data } = await sb
    .from('deal_pipelines')
    .select('is_default')
    .eq('id', pipelineId)
    .eq('company_id', companyId)
    .maybeSingle();

  return data?.is_default === true;
}

/** Canonical stage slugs for Final Credit Items */
const FINAL_CREDIT_ITEMS_SLUGS = new Set([
  'final-credit-items',
  'final credit items',
]);

/** Check if a stage value represents "Final Credit Items" */
export function isFinalCreditItemsStage(stage: string | null | undefined): boolean {
  if (!stage) return false;
  return FINAL_CREDIT_ITEMS_SLUGS.has(stage.toLowerCase().trim());
}

/** Canonical stage slugs for NDA/Needs List Sent */
const NDA_NEEDS_LIST_SENT_SLUGS = new Set([
  'ndaneeds-list-sent',
  'nda-needs-list-sent',
  'nda_needs_list_sent',
  'nda/needs list sent',
  'nda needs list sent',
]);

/** Check if a stage value represents "NDA/Needs List Sent" */
export function isNdaNeedsListSentStage(stage: string | null | undefined): boolean {
  if (!stage) return false;
  return NDA_NEEDS_LIST_SENT_SLUGS.has(stage.toLowerCase().trim());
}

// ── Outstanding Items: standard checklist fallback ─────────


/**
 * Single entry point for populating Outstanding Items from the configured
 * checklists at deal creation OR from the "Apply Checklist" empty-state
 * banner on existing deals.
 *
 * Resolution order:
 *   1. Deal-Type Checklist Defaults (Initial Items round) — if any of the
 *      deal's selected types match a configured deal-type config.
 *   2. Standard Checklist (`data_room_checklist_items`) — fallback.
 *
 * Idempotent: skips items already present on the deal (deduped by
 * description and by `source_metadata.source_item_key`).
 */

export type ChecklistSource = 'deal_type' | 'standard' | 'pipeline' | 'none';

export interface ApplyChecklistResult {
  inserted: number;
  source: ChecklistSource;
  sourceLabel: string;
}

export type ChecklistPhase = 1 | 2 | 3;

export const PHASE_LABELS: Record<ChecklistPhase, string> = {
  1: 'Initial / First Round',
  2: 'Full Due Diligence',
  3: 'Closing',
};

export interface ChecklistPreview {
  source: ChecklistSource;
  sourceLabel: string;
  items: Array<{ label: string; category: string | null; required: boolean }>;
}

/**
 * Build a preview of which checklist will be applied for a (companyId, dealTypes)
 * combination — used by the Create Deal modal footer.
 */
export async function getChecklistPreviewWith(
  sb: Sb,
  companyId: string,
  dealTypes: string[],
  phase: ChecklistPhase = 1,
): Promise<ChecklistPreview> {
  // 1. Try deal-type configs
  const { data: settings } = await sb
    .from('company_settings')
    .select('data_room_default_checklists')
    .eq('company_id', companyId)
    .maybeSingle();

  const parsed = parseV2Config(settings?.data_room_default_checklists);
  // Deal-type configs only feed the "Initial Items" round (Phase 1).
  if (phase === 1) {
  for (const dt of dealTypes) {
    const matched = findMatchingConfig(parsed.configs, normalizeText(dt));
    if (matched) {
      // Use the first round (Initial Items) for the preview, mirroring
      // autoPopulateOutstandingItems' default round.
      const round = matched.rounds.find(
        (r) => normalizeText(r.title).replace(/\s+/g, '') === 'initialitems',
      ) ?? matched.rounds[0];
      if (round && round.items.length > 0) {
        return {
          source: 'deal_type',
          sourceLabel: `${matched.dealTypeMatchString} Checklist`,
          items: [...round.items]
            .sort((a, b) => a.order - b.order)
            .map((i) => ({ label: i.label, category: round.title, required: i.required })),
        };
      }
    }
  }
  }

  // 2. Standard Checklist (filtered by phase)
  const { data: stdItems } = await sb
    .from('data_room_checklist_items')
    .select('name, category, is_required, position, phase')
    .eq('company_id', companyId)
    .order('position', { ascending: true });

  const phaseFiltered = (stdItems || []).filter(
    (i: any) => ((i.phase as number | null) ?? 2) === phase,
  );
  if (phaseFiltered.length > 0) {
    return {
      source: 'standard',
      sourceLabel: `Standard Checklist · Phase ${phase}`,
      items: phaseFiltered.map((i: any) => ({
        label: i.name,
        category: i.category,
        required: !!i.is_required,
      })),
    };
  }

  return { source: 'none', sourceLabel: '', items: [] };
}

/**
 * Apply the resolved checklist to a deal's outstanding_items table.
 * Idempotent and safe to call from create-deal flow OR from the manual
 * "Apply Checklist" banner on existing deals.
 */
export async function applyDefaultChecklistToOutstandingItemsWith(
  sb: Sb,
  dealId: string,
  dealTypes: string[],
  companyId: string,
  userId: string,
  phase: ChecklistPhase = 1,
): Promise<ApplyChecklistResult> {
  // Distressed Debt deals get ONLY their own Needs List + Q&A, never the
  // deal-type or Standard Checklist items (and no Phase 2/3 additions).
  const { data: dealRow } = await sb.from('deals').select('deal_class, created_at').eq('id', dealId).maybeSingle();
  if (dealRow?.deal_class === 'distressed') {
    if (phase !== 1) return { inserted: 0, source: 'none', sourceLabel: '' };
    const r = await applyDistressedDebtOpenItemsWith(sb, dealId, userId, dealRow.created_at ? new Date(dealRow.created_at) : new Date());
    if (r.error) console.error('[applyDefaultChecklist] Distressed Debt items failed:', r.error);
    return { inserted: r.inserted, source: 'pipeline', sourceLabel: 'Distressed Debt Needs List & Q&A' };
  }

  // 1. Deal-Type config first — only for Phase 1 (Initial Items round).
  if (phase === 1) {
  for (const dt of dealTypes) {
    const r = await autoPopulateOutstandingItemsWith(sb, dealId, [dt], companyId, userId, 'initial items');
    if (r.matchedDealType && r.sourceItemCount > 0) {
      return {
        inserted: r.inserted,
        source: 'deal_type',
        sourceLabel: `${r.matchedDealType} Checklist`,
      };
    }
  }
  }

  // 2. Standard Checklist fallback — filtered by phase.
  const { data: stdItems, error: stdErr } = await sb
    .from('data_room_checklist_items')
    .select('name, category, is_required, position, phase')
    .eq('company_id', companyId)
    .order('position', { ascending: true });

  if (stdErr || !stdItems || stdItems.length === 0) {
    return { inserted: 0, source: 'none', sourceLabel: '' };
  }

  const phaseItems = stdItems.filter(
    (i: any) => ((i.phase as number | null) ?? 2) === phase,
  );
  if (phaseItems.length === 0) {
    return { inserted: 0, source: 'standard', sourceLabel: `Standard Checklist · Phase ${phase}` };
  }

  // Dedup against existing items.
  const { data: existing } = await sb
    .from('outstanding_items')
    .select('description, source_metadata, position')
    .eq('deal_id', dealId);

  const existingDesc = new Set<string>();
  const existingKeys = new Set<string>();
  let nextPosition = 0;
  for (const e of existing || []) {
    existingDesc.add(normalizeText((e as any).description));
    const meta = (e as any).source_metadata as Record<string, unknown> | null;
    if (meta?.source_item_key) existingKeys.add(`standard::${meta.source_item_key}`);
    if (typeof (e as any).position === 'number') {
      nextPosition = Math.max(nextPosition, (e as any).position + 1);
    }
  }

  const status = JSON.stringify({
    received: false,
    approved: false,
    deliveredToLenders: [],
    requestedBy: ['5th Line'],
  });

  const inserts: Array<Record<string, unknown>> = [];
  for (const item of phaseItems) {
    const key = itemKey((item as any).name);
    if (existingKeys.has(`standard::${key}`)) continue;
    if (existingDesc.has(normalizeText((item as any).name))) continue;
    inserts.push({
      deal_id: dealId,
      description: (item as any).name,
      status,
      user_id: userId,
      priority: 'normal',
      position: nextPosition + inserts.length,
      notes: `Auto-created from Standard Checklist · Phase ${phase}${(item as any).category ? ` — ${(item as any).category}` : ''}`,
      source_metadata: {
        source_type: 'standard_checklist',
        source_item_key: key,
        source_category: (item as any).category ?? null,
        source_required: !!(item as any).is_required,
        source_phase: ((item as any).phase as number | null) ?? 2,
      },
    });
  }

  if (inserts.length === 0) {
    return { inserted: 0, source: 'standard', sourceLabel: `Standard Checklist · Phase ${phase}` };
  }

  const { error: insertErr } = await sb
    .from('outstanding_items')
    .insert(inserts as any);

  if (insertErr) {
    console.error('[applyDefaultChecklist] Standard insert failed:', insertErr);
    return { inserted: 0, source: 'standard', sourceLabel: `Standard Checklist · Phase ${phase}` };
  }

  return {
    inserted: inserts.length,
    source: 'standard',
    sourceLabel: `Standard Checklist · Phase ${phase}`,
  };
}