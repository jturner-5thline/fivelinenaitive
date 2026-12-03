/**
 * Funding-source pass reasons: the standard pick list and the helpers every
 * screen uses to read `deal_lenders.pass_reason` (comma-separated labels).
 */

export interface PassReasonOptionLike {
  id: string;
  label: string;
}

export const OTHER_PASS_REASON_LABEL = 'Other';
export const NO_REASON_PASS_REASON_LABEL = 'No Reason Given';
export const OTHER_PASS_NOTE_PREFIX = 'Pass reason: ';

/** Categories added for the most common lender pass reasons that had no option. */
export const NEW_PASS_REASONS: PassReasonOptionLike[] = [
  { id: 'deal-size', label: 'Deal Size' },
  { id: 'structure-product-fit', label: 'Structure / Product Fit' },
  { id: 'timing', label: 'Timing' },
  { id: 'geography', label: 'Geography' },
  { id: 'sponsorship-equity-backing', label: 'Sponsorship / Equity Backing' },
  { id: 'legal-reputational', label: 'Legal / Reputational' },
];

/** Full default pick list, in dropdown order. */
export const STANDARD_PASS_REASONS: PassReasonOptionLike[] = [
  { id: 'flat-declining-revenue', label: 'Flat or Declining Revenue Growth' },
  { id: 'low-gross-margins', label: 'Low Gross Margins' },
  { id: 'high-burn-rate', label: 'High Burn Rate' },
  { id: 'runway-liquidity', label: 'Runway / Liquidity Challenges' },
  { id: 'no-path-profitability', label: 'No Clear Path to Profitability/Breakeven' },
  { id: 'customer-concentration', label: 'Customer Concentration' },
  { id: 'metric-issues', label: 'Metric Issues (Inefficient Customer Acquisition, poor LTV/CAC ratio, high S&M spend)' },
  { id: 'overleveraged', label: 'Overleveraged Balance Sheet' },
  { id: 'business-revenue-model', label: 'Business & Revenue Model' },
  { id: 'industry-sector', label: 'Industry or Sector' },
  { id: 'operational-concerns', label: 'Operational Concerns (Management, Key Man Risk, Unreliable Financials)' },
  { id: 'refinancing', label: 'Refinancing Too Much' },
  { id: 'pipeline-challenges', label: "Pipeline Challenges (too busy, deal size, won't make it through committee)" },
  ...NEW_PASS_REASONS,
  { id: 'other', label: OTHER_PASS_REASON_LABEL },
  { id: 'no-reason', label: NO_REASON_PASS_REASON_LABEL },
];

const norm = (s: string) => s.trim().toLowerCase();

export const isOtherPassReason = (label: string): boolean => {
  const n = norm(label);
  return n === 'other' || n.startsWith('other:');
};

/**
 * Adds any missing new category to a saved pick list and keeps
 * "Other" / "No Reason Given" last. Existing options keep their id, label and order.
 */
export function mergeStandardPassReasons<T extends PassReasonOptionLike>(saved: T[]): T[] {
  const isTrailing = (r: PassReasonOptionLike) =>
    norm(r.label) === norm(OTHER_PASS_REASON_LABEL) || norm(r.label) === norm(NO_REASON_PASS_REASON_LABEL);
  const have = new Set(saved.map((r) => norm(r.label)));
  const usedIds = new Set(saved.map((r) => r.id));
  const missing = NEW_PASS_REASONS.filter((r) => !have.has(norm(r.label))).map((r) => ({
    ...r,
    id: usedIds.has(r.id) ? `${r.id}-std` : r.id,
  })) as unknown as T[];
  const body = saved.filter((r) => !isTrailing(r));
  const other = saved.filter((r) => norm(r.label) === norm(OTHER_PASS_REASON_LABEL));
  const noReason = saved.filter((r) => norm(r.label) === norm(NO_REASON_PASS_REASON_LABEL));
  return [...body, ...missing, ...other, ...noReason];
}

/**
 * The pick list the pass-reason dropdown shows: the workspace's saved list (with
 * the standard categories merged in) or, when nothing is saved, the defaults.
 * The app and the MCP connector both resolve their options here.
 */
export function resolvePassReasonOptions<T extends PassReasonOptionLike>(saved: T[] | null | undefined): T[] {
  return Array.isArray(saved) && saved.length > 0
    ? mergeStandardPassReasons(saved)
    : (STANDARD_PASS_REASONS.map((r) => ({ ...r })) as unknown as T[]);
}

/** Splits on commas that are not inside parentheses. */
function splitTopLevel(raw: string): string[] {
  const pieces: string[] = [];
  let depth = 0;
  let current = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      pieces.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  pieces.push(current);
  return pieces.map((p) => p.trim()).filter(Boolean);
}

const labelKey = (s: string) => norm(s).replace(/\s*,\s*/g, ', ').replace(/\s+/g, ' ');

/**
 * Checks a comma-separated pass_reason against a pick list. Labels that contain
 * commas (e.g. the Metric Issues label) count as one value. Known labels are
 * returned in the list's exact spelling; `unknown` holds the rest.
 */
export function checkPassReasonLabels(
  raw: string | null | undefined,
  options: PassReasonOptionLike[],
): { value: string | null; labels: string[]; unknown: string[] } {
  const canon = new Map(options.map((o) => [labelKey(o.label), o.label]));
  const pieces = splitTopLevel(raw ?? '');
  const labels: string[] = [];
  const unknown: string[] = [];
  const seen = new Set<string>();
  const add = (label: string) => {
    if (seen.has(labelKey(label))) return;
    seen.add(labelKey(label));
    labels.push(label);
  };
  let i = 0;
  while (i < pieces.length) {
    let matched = false;
    for (let j = pieces.length; j > i; j--) {
      const hit = canon.get(labelKey(pieces.slice(i, j).join(', ')));
      if (hit) {
        add(hit);
        i = j;
        matched = true;
        break;
      }
    }
    if (!matched) {
      if (!seen.has(labelKey(pieces[i]))) unknown.push(pieces[i]);
      add(pieces[i]);
      i++;
    }
  }
  return { value: labels.length ? labels.join(', ') : null, labels, unknown };
}

/**
 * Splits a stored pass_reason into its labels. Commas inside parentheses never
 * split (e.g. "Metric Issues (Inefficient Customer Acquisition, poor LTV/CAC ratio, ...)"),
 * and the text of a legacy "Other: free text, with commas" entry stays in one piece.
 */
export function splitPassReasons(raw: string | null | undefined, knownLabels?: string[]): string[] {
  if (!raw) return [];
  const known = new Set((knownLabels ?? STANDARD_PASS_REASONS.map((r) => r.label)).map(norm));
  const out: string[] = [];
  for (const piece of splitTopLevel(raw)) {
    const prev = out[out.length - 1];
    if (prev && norm(prev).startsWith('other:') && !known.has(norm(piece)) && !isOtherPassReason(piece)) {
      out[out.length - 1] = `${prev}, ${piece}`;
    } else {
      out.push(piece);
    }
  }
  return out;
}

/** Category shown for one stored label: legacy "Other: text" reads as "Other". */
export const passReasonCategory = (label: string): string =>
  norm(label).startsWith('other:') ? OTHER_PASS_REASON_LABEL : label.trim();

/** Distinct categories of a stored pass_reason, in stored order. */
export function passReasonCategories(raw: string | null | undefined, knownLabels?: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const label of splitPassReasons(raw, knownLabels)) {
    const category = passReasonCategory(label);
    if (seen.has(norm(category))) continue;
    seen.add(norm(category));
    out.push(category);
  }
  return out;
}

export interface PassReasonCount {
  category: string;
  count: number;
}

/** Pick-list spelling of a category when it matches one ignoring case, else the text as stored. */
export function canonicalPassReasonLabel(category: string, knownLabels?: string[]): string {
  const labels = knownLabels ?? STANDARD_PASS_REASONS.map((r) => r.label);
  return labels.find((l) => labelKey(l) === labelKey(category)) ?? category.trim();
}

/**
 * Category counts for the Pass Reason charts (Analytics, Reports, Funding Source
 * analytics). Each stored pass_reason counts once under every category it holds,
 * spelling differences in case merge into the pick-list label, and the newer
 * standard categories are always listed, at 0 when no pass uses them yet.
 * Sorted by count, then pick-list order.
 */
export function countPassReasonCategories(
  rawValues: Array<string | null | undefined>,
  knownLabels?: string[],
): PassReasonCount[] {
  const labels = knownLabels ?? STANDARD_PASS_REASONS.map((r) => r.label);
  const counts = new Map<string, PassReasonCount>();
  for (const raw of rawValues) {
    for (const category of passReasonCategories(raw, labels)) {
      const label = canonicalPassReasonLabel(category, labels);
      const key = labelKey(label);
      const entry = counts.get(key);
      if (entry) entry.count++;
      else counts.set(key, { category: label, count: 1 });
    }
  }
  for (const r of NEW_PASS_REASONS) {
    if (!counts.has(labelKey(r.label))) counts.set(labelKey(r.label), { category: r.label, count: 0 });
  }
  const order = new Map(labels.map((l, i) => [labelKey(l), i]));
  const rank = (c: PassReasonCount) => order.get(labelKey(c.category)) ?? labels.length;
  return Array.from(counts.values()).sort(
    (a, b) => b.count - a.count || rank(a) - rank(b) || a.category.localeCompare(b.category),
  );
}

/** Free text of a legacy "Other: text" entry, or ''. */
export function legacyOtherPassText(raw: string | null | undefined, knownLabels?: string[]): string {
  const legacy = splitPassReasons(raw, knownLabels).find((l) => norm(l).startsWith('other:'));
  return legacy ? legacy.slice(legacy.indexOf(':') + 1).trim() : '';
}

/** Value saved to pass_reason: category labels only, never free text. */
export function buildPassReasonValue(labels: string[]): string {
  const seen = new Set<string>();
  return labels
    .map(passReasonCategory)
    .filter((l) => l && !seen.has(norm(l)) && !!seen.add(norm(l)))
    .join(', ');
}

/** Reads the "Pass reason: ..." note back out of a funding source's notes. */
export function extractOtherPassNote(notes: string | null | undefined): string {
  if (!notes) return '';
  const idx = notes.toLowerCase().indexOf(OTHER_PASS_NOTE_PREFIX.toLowerCase());
  if (idx < 0) return '';
  return notes.slice(idx + OTHER_PASS_NOTE_PREFIX.length).split(' — ')[0].split('\n')[0].trim();
}

/** Note written to the funding source when it is passed. */
export function composePassNote(input: { labels: string[]; otherNote?: string; extraNote?: string }): string {
  const categories = buildPassReasonValue(input.labels);
  const other = (input.otherNote || '').trim();
  const extra = (input.extraNote || '').trim();
  return [
    categories ? `Lender passed due to ${categories}` : '',
    other ? `${OTHER_PASS_NOTE_PREFIX}${other}` : '',
    extra,
  ]
    .filter(Boolean)
    .join(' — ');
}
