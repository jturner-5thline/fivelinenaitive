import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GoalRichEditor, GoalRichView, GOAL_RICH_CSS, goalHtmlIsEmpty, goalPlainText } from './qir/GoalRichText';
import { Plus, Trash2, Printer, RotateCcw, RefreshCw, ExternalLink, Link2, SlidersHorizontal, Save as SaveIcon, Loader2, Pencil, X as XIcon, Check, ChevronRight, ChevronDown } from 'lucide-react';
import { useCompany } from '@/hooks/useCompany';
import { toast as sonnerToast } from 'sonner';
import { useAsanaGoals, type AsanaGoalRow } from '@/hooks/useAsanaGoals';
import { useAsanaPortfolioProjects, type AsanaPortfolioProjectRow } from '@/hooks/useAsanaPortfolioProjects';
import { useAsanaPortfolios } from '@/hooks/useAsanaPortfolios';
import {
  INITIATIVES_DEFAULT_PORTFOLIO_GID,
  INITIATIVES_LEGACY_PORTFOLIO_GIDS,
  INITIATIVES_PORTFOLIO_PREF_KEY,
} from '@/config/insightsInitiatives';
import { useAsanaGoalFilterPrefs } from '@/hooks/useAsanaGoalFilterPrefs';
import { useSortGroup, type SortGroupColumn } from './qir/useSortGroup';
import { SortGroupToolbar } from './qir/SortGroupToolbar';
import { useAuth } from '@/contexts/AuthContext';
import { useAdminRole } from '@/hooks/useAdminRole';
import { useInsightsTimeframeOptional } from '@/contexts/InsightsTimeframeContext';
import { supabase } from '@/integrations/supabase/client';
import naitiveLogoDark from '@/assets/naitive-logo-dark.png';
import { QirContextualComments } from './qir/QirContextualComments';
import { SurfaceSelectionBubble } from '@/components/insights/comments/SurfaceSelectionBubble';
import WhatWorkingSections from './WhatWorkingSections';
import { InsightsNarrativeEditor, type NarrativeAttachment } from '@/components/insights/InsightsNarrativeEditor';
import { DocStylesOnce, DocSection, DocMetaRow, SourceDataDisclosure, InlineEditable } from './qir/DocPrimitives';
import { InsightsDrilldownDrawer, type DrilldownColumn, type DrilldownContext } from '../insights/InsightsDrilldownDrawer';
import { KpiDrillDownDialog, type KpiLike } from './qir/KpiDrillDownDialog';
import { AddKpiDialog } from './qir/AddKpiDialog';
import { GrayedOut } from '@/components/shared/GrayedOut';
import { useGrayedOutControl } from '@/hooks/useGrayedOutControl';
import { QirVersionHistoryButton } from './qir/QirVersionHistoryButton';
import type { InsightsMetricOption } from './qir/insightsMetricRegistry';
import { SalesClientsKpiCard } from './qir/SalesClientsKpiCard';
import { TtmRevenuePerHourKpiCard } from './qir/TtmRevenuePerHourKpiCard';
import {
  deriveReportPeriod,
} from './qir/useInsightsLiveMetricValue';
import { useFinServPlanTarget, FINSERV_LOWER_IS_BETTER } from './qir/useFinServPlanTarget';
import {
  getMonthlyBreakdownPeriods,
  type LiveMetricPeriod,
  useInsightsLiveMetricValue,
} from './qir/useInsightsLiveMetricValue';
import {
  getKpiTemplate,
  type KpiTemplateId,
  type SalesClientsConfig,
  type TtmRevPerHourConfig,
} from './qir/kpiTemplates';
import {
  DEFAULT_ASANA_GOAL_FILTERS,
  type AsanaGoalFilterTemplates,
  type QKey,
  type HKey,
} from './asanaGoalFilterTypes';
// Re-export so any existing consumers importing these from
// QuarterlyInsightsReport continue to work.
export {
  DEFAULT_ASANA_GOAL_FILTERS,
  type AsanaGoalFilterTemplates,
  type QKey,
  type HKey,
};

/* ─────────────────────────────────────────────────────────────────────────
   Quarterly Insights Report — reusable full report page for the existing
   ManagementReviewCarousel. Visual language matches the platform's Liquid
   Glass executive dashboards. All state is in-memory only.
   ───────────────────────────────────────────────────────────────────── */

const SURFACE = 'rgba(16,28,52,0.75)';
const SURFACE_BORDER = '1px solid rgba(80,140,255,0.18)';
const SHEEN = 'linear-gradient(135deg, rgba(255,255,255,0.07) 0%, rgba(255,255,255,0.00) 55%)';
/* Canonical platform radius tokens (mirrors src/index.css --radius-*).
   Containers/cards/inputs/selects/buttons → RADIUS (8px).
   Pills/badges/progress → RADIUS_PILL (full). */
const RADIUS = 8;
const RADIUS_PILL = 9999;
const TEXT_PRIMARY = '#dde8f8';
const TEXT_MUTED = 'rgba(180,200,230,0.65)';
const TEXT_LABEL = 'rgba(160,200,255,0.55)';
const INPUT_BG = 'rgba(10,18,36,0.6)';
const INPUT_BORDER = '1px solid rgba(120,170,255,0.18)';

const PEOPLE = [
  'James Turner', 'John Moffitt', 'Florencia Fustinoni', 'Scott Williams',
  'Mark Kaleniecki', 'Paz Pina', 'McKenzie Clark',
  'Jennifer Rivera', 'Tyler Robinson', 'Kris Lawless',
  'Niki Heikali', 'Siddhi Bhangale',
];
const ACTIVE_INITIATIVE_OWNERS = ['James Turner', 'Niki Heikali', 'Florencia Fustinoni', 'Paz Pina', 'McKenzie Clark'];
const PRIMARY_AUTHORS = ['James Turner', 'Scott Williams', 'John Moffitt'];
const QUARTERS = ['Q1 2026', 'Q2 2026', 'Q3 2026', 'Q4 2026', 'Q1 2027', 'Q2 2027', 'Q3 2027', 'Q4 2027'];
const MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const QUARTER_MONTHS: Record<string, string[]> = {
  Q1: ['January', 'February', 'March'],
  Q2: ['April', 'May', 'June'],
  Q3: ['July', 'August', 'September'],
  Q4: ['October', 'November', 'December'],
};
function monthsForQuarter(quarter: string): string[] {
  const [q, year] = quarter.split(' ');
  const names = QUARTER_MONTHS[q] || [];
  return names.map(m => `${m} ${year}`);
}

/* ── Asana Goals: period → filter mapping ────────────────────────────────
   Templates may include "{year}" which is replaced with the report's year.
   This keeps the mapping configurable yet generic across years. */
const Q_TO_HALF: Record<QKey, HKey> = { Q1: 'H1', Q2: 'H1', Q3: 'H2', Q4: 'H2' };
const MONTH_TO_Q: Record<string, QKey> = {
  January: 'Q1', February: 'Q1', March: 'Q1',
  April: 'Q2', May: 'Q2', June: 'Q2',
  July: 'Q3', August: 'Q3', September: 'Q3',
  October: 'Q4', November: 'Q4', December: 'Q4',
};

/** Derive the Asana quarter/half labels for the active report period. */
export function deriveAsanaGoalPeriod(
  s: Pick<ReportState, 'period' | 'quarter' | 'month'>,
  templates: AsanaGoalFilterTemplates = DEFAULT_ASANA_GOAL_FILTERS,
): { qKey: QKey; hKey: HKey; year: string; quarterLabel: string; halfLabel: string } {
  let qKey: QKey;
  let year: string;
  if (s.period === 'monthly') {
    const [monthName, monthYear] = (s.month || '').split(' ');
    qKey = (MONTH_TO_Q[monthName] || 'Q1') as QKey;
    year = monthYear || (s.quarter.split(' ')[1] ?? '');
  } else {
    const [q, qYear] = s.quarter.split(' ');
    qKey = (q as QKey) || 'Q1';
    year = qYear || '';
  }
  const hKey = Q_TO_HALF[qKey];
  const fill = (tpl: string) => tpl.replace(/\{year\}/g, year);
  return {
    qKey,
    hKey,
    year,
    quarterLabel: fill(templates.quarters[qKey] || ''),
    halfLabel: fill(templates.halves[hKey] || ''),
  };
}

function Card({ children, style, className }: { children: React.ReactNode; style?: React.CSSProperties; className?: string }) {
  return (
    <div
      className={className}
      style={{
        position: 'relative',
        overflow: 'hidden',
        borderRadius: RADIUS,
        background: SURFACE,
        border: SURFACE_BORDER,
        backdropFilter: 'blur(20px) saturate(1.4)',
        WebkitBackdropFilter: 'blur(20px) saturate(1.4)',
        boxShadow: '0 4px 24px rgba(0,0,0,0.35), inset 0 1px 0 rgba(255,255,255,0.04)',
        ...style,
      }}
    >
      <div style={{ position: 'absolute', inset: 0, borderRadius: 'inherit', pointerEvents: 'none', background: SHEEN }} />
      <div style={{ position: 'relative', zIndex: 1 }}>{children}</div>
    </div>
  );
}

function SectionTitle({ children, right, prominent }: { children: React.ReactNode; right?: React.ReactNode; prominent?: boolean }) {
  if (prominent) {
    // Executive report-section heading: stronger hierarchy than utility labels.
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-end',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
          marginTop: 8,
          marginBottom: 18,
          paddingBottom: 10,
          borderBottom: '1px solid rgba(255,255,255,0.08)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
          <span
            aria-hidden
            style={{
              display: 'inline-block',
              width: 3,
              height: 22,
              borderRadius: 2,
              background: 'hsl(var(--primary))',
              flexShrink: 0,
            }}
          />
          <h2
            style={{
              fontSize: 22,
              fontWeight: 700,
              letterSpacing: '-0.01em',
              color: TEXT_PRIMARY,
              margin: 0,
              lineHeight: 1.2,
            }}
          >
            {children}
          </h2>
        </div>
        {right}
      </div>
    );
  }
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10, gap: 10, flexWrap: 'wrap' }}>
      <h3 style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.08em', color: TEXT_LABEL, margin: 0 }}>{children}</h3>
      {right}
    </div>
  );
}

const inputStyle: React.CSSProperties = {
  background: INPUT_BG,
  border: INPUT_BORDER,
  borderRadius: 8,
  padding: '6px 10px',
  fontSize: 12,
  color: TEXT_PRIMARY,
  width: '100%',
  outline: 'none',
  fontVariantNumeric: 'tabular-nums',
};
const selectStyle: React.CSSProperties = {
  ...inputStyle,
  appearance: 'none', WebkitAppearance: 'none', cursor: 'pointer',
  // Force the native option panel to render dark (matches platform theme).
  colorScheme: 'dark',
};

function Btn({ children, onClick, variant = 'default', icon: Icon, ariaLabel, disabled, className }: {
  children?: React.ReactNode;
  onClick?: () => void;
  variant?: 'default' | 'ghost' | 'danger';
  icon?: React.ElementType;
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
}) {
  const variants: Record<string, React.CSSProperties> = {
    default: { background: 'rgba(40,90,150,0.35)', border: '1px solid rgba(80,150,220,0.25)', color: '#cfe6ff' },
    ghost: { background: 'transparent', border: '1px solid rgba(120,170,255,0.18)', color: TEXT_MUTED },
    danger: { background: 'transparent', border: '1px solid rgba(220,80,80,0.25)', color: 'rgba(240,140,140,0.85)' },
  };

  return (
    <button
      onClick={onClick}
      aria-label={ariaLabel}
      disabled={disabled}
      className={className}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        height: 30,
        padding: children ? '0 12px' : 0,
        width: children ? undefined : 30,
        justifyContent: 'center',
        borderRadius: 8,
        fontSize: 11,
        fontWeight: 600,
        cursor: 'pointer',
        transition: 'background .2s, border-color .2s',
        ...variants[variant],
      }}
      onMouseEnter={e => {
        if (disabled) return;
        e.currentTarget.style.background = variant === 'default' ? 'rgba(40,110,180,0.55)' : 'rgba(255,255,255,0.04)';
      }}
      onMouseLeave={e => {
        e.currentTarget.style.background = variants[variant].background as string;
      }}
    >
      {Icon && <Icon size={13} />}
      {children}
    </button>
  );
}

function Pill({ tone, children }: { tone: 'pos' | 'neu' | 'neg' | 'info'; children: React.ReactNode }) {
  const s: Record<string, React.CSSProperties> = {
    pos: { background: 'rgba(40,190,120,0.15)', color: '#4de8a0', border: '1px solid rgba(40,190,120,0.28)' },
    neu: { background: 'rgba(220,170,40,0.13)', color: '#f0c84a', border: '1px solid rgba(220,170,40,0.25)' },
    neg: { background: 'rgba(220,80,80,0.15)', color: '#f08585', border: '1px solid rgba(220,80,80,0.28)' },
    info: { background: 'rgba(60,140,210,0.15)', color: '#7cc8f0', border: '1px solid rgba(60,150,220,0.25)' },
  };
  return <span style={{ display: 'inline-block', fontSize: 9, fontWeight: 700, letterSpacing: '.5px', textTransform: 'uppercase', padding: '2px 8px', borderRadius: RADIUS_PILL, ...s[tone] }}>{children}</span>;
}

function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '4px 10px',
        fontSize: 11,
        fontWeight: 500,
        color: '#cfe2f7',
        background: 'rgba(40,90,150,0.25)',
        border: '1px solid rgba(80,150,220,0.22)',
        borderRadius: RADIUS_PILL,
      }}
    >
      {children}
    </span>
  );
}

export type KPIFormat = 'currency' | 'currencyK' | 'percent' | 'number';
export interface KPI {
  id: string;
  label: string;
  actual: string;
  target: string;
  format: KPIFormat;
  /** When set, the KPI renders via the corresponding template component
   *  (e.g. Sales & Clients pulls live deal-stage data) instead of the
   *  legacy actual/target editor. */
  template?: KpiTemplateId;
  /** Template-specific config blob (shape depends on `template`). */
  templateConfig?: Record<string, unknown>;
  /** Optional grid-track span, configured by the report layout tools. */
  width?: number;
}
export interface Goal { id: string; title: string; owner: string; status: string; due: string; }
export interface Initiative { id: string; title: string; status: string; progress: number; owner: string; }
export interface Risk { id: string; title?: string; description: string; mitigation: string; }
export interface GoalPriority { id: string; title?: string; description: string; targetPeriod: string; }

export interface ReportState {
  period: 'monthly' | 'quarterly';
  quarter: string;
  month: string;
  preparedDate: string;
  authors: string[];
  kpis: KPI[];
  narrative: string;
  /** Optional row of KPI-style widgets embedded inside the Narrative section (max 5). */
  narrativeKpis?: KPI[];
  /** Optional file/image attachments persisted with the narrative section. */
  narrativeAttachments?: NarrativeAttachment[];
  goals: Goal[];
  initiatives: Initiative[];
  initiativeOwnerFilter: string;
  risks: Risk[];
  /** Goals & Priorities (JT/JM/SW reports) — replaces hidden Goals/Initiatives. */
  goalsPriorities?: GoalPriority[];
  /** Legacy single cover title (kept for backward compatibility — migrated into coverTitlesByPeriod on first edit). */
  coverTitle?: string;
  /** Legacy single subtitle (kept for backward compatibility). */
  coverSubtitle?: string;
  /** Admin-editable cover title overrides keyed by reporting period label (e.g. "Q1 2026", "April 2026"). */
  coverTitlesByPeriod?: Record<string, string>;
  /** Admin-editable subtitle/tagline overrides keyed by reporting period label. */
  coverSubtitlesByPeriod?: Record<string, string>;
  /** Configurable mapping from report period → Asana Goals time-period labels. */
  asanaGoalFilters?: AsanaGoalFilterTemplates;
  /** Optional manual override for the active report (resets when period changes). */
  asanaGoalOverride?: { quarterLabel?: string; halfLabel?: string } | null;
  /** When true, match Asana time_period by exact label (case-insensitive) instead of substring. */
  asanaGoalExactMatch?: boolean;
  /** True once the SW FinServ default KPIs were applied to this period's report. */
  swDefaultKpisApplied?: boolean;
  /** True once the JM Brand Awareness default KPIs were applied to this period's report. */
  jmDefaultKpisApplied?: boolean;
}

/** Scott Williams (report-3) staple KPIs — default from Sept 2026 / Q3 2026 onward. */
const SW_DEFAULT_KPI_DEFS: Array<{ id: string; label: string; format: KPIFormat }> = [
  { id: 'finserv-total-revenue', label: 'Revenue', format: 'currency' },
  { id: 'finserv-gross-margin', label: 'Gross Margin %', format: 'percent' },
  { id: 'finserv-gross-profit', label: 'Gross Profit $', format: 'currency' },
  { id: 'finserv-utilization', label: 'Utilization Rate', format: 'percent' },
  { id: 'finserv-total-opex', label: 'Total OPEX', format: 'currency' },
  { id: 'finserv-avg-revenue-per-client', label: 'Avg. Revenue / Client', format: 'currency' },
];

function isSwDefaultEligible(configKey: string, st: Pick<ReportState, 'period' | 'quarter' | 'month'>): boolean {
  if (!configKey.startsWith('qir:report-3:')) return false;
  if (st.period === 'monthly') {
    const MONTHS = ['january','february','march','april','may','june','july','august','september','october','november','december'];
    const [mn, ys] = (st.month || '').toLowerCase().split(' ');
    const mi = MONTHS.indexOf(mn); const y = parseInt(ys || '', 10);
    if (mi < 0 || !y) return false;
    return y > 2026 || (y === 2026 && mi >= 8);
  }
  const m = /^Q([1-4])\s+(\d{4})$/.exec(st.quarter || '');
  if (!m) return false;
  const q = +m[1], y = +m[2];
  return y > 2026 || (y === 2026 && q >= 3);
}

function applySwDefaultKpis(configKey: string, st: ReportState): ReportState {
  st = applyJmDefaultKpis(configKey, st);
  if (st.swDefaultKpisApplied || !isSwDefaultEligible(configKey, st)) return st;
  const existing = st.kpis ?? [];
  const have = new Set(existing.map(k => (k.templateConfig as any)?.metricSourceId).filter(Boolean));
  const defaults: KPI[] = SW_DEFAULT_KPI_DEFS.filter(d => !have.has(d.id)).map(d => ({
    id: `sw-default-${d.id}`,
    label: d.label,
    actual: '0',
    target: '0',
    format: d.format,
    templateConfig: { metricSourceId: d.id, customMetricId: null, sourceArea: 'FinServ Financial Metrics' } as unknown as Record<string, unknown>,
  }));
  const merged = [...existing, ...defaults].slice(0, 8);
  return { ...st, kpis: merged, swDefaultKpisApplied: true };
}

/** John Moffitt (report-2) staple KPIs — default from Aug 2026 / Q3 2026 onward. */
const JM_DEFAULT_KPI_DEFS: Array<{ id: string; label: string; format: KPIFormat }> = [
  { id: 'ba-ai-search-readiness-score', label: 'AI Search Readiness Score', format: 'number' },
  { id: 'ba-linkedin-impressions', label: 'LinkedIn Impressions', format: 'number' },
  { id: 'ba-linkedin-interactions', label: 'LinkedIn Interactions', format: 'number' },
  { id: 'ba-website-users', label: 'Website Users', format: 'number' },
  { id: 'ba-seo-impressions', label: 'SEO Impressions', format: 'number' },
  { id: 'ba-seo-clicks', label: 'SEO Clicks', format: 'number' },
];

function isJmDefaultEligible(configKey: string, st: Pick<ReportState, 'period' | 'quarter' | 'month'>): boolean {
  if (!configKey.startsWith('qir:report-2:')) return false;
  if (st.period === 'monthly') {
    const MONTHS = ['january','february','march','april','may','june','july','august','september','october','november','december'];
    const [mn, ys] = (st.month || '').toLowerCase().split(' ');
    const mi = MONTHS.indexOf(mn); const y = parseInt(ys || '', 10);
    if (mi < 0 || !y) return false;
    return y > 2026 || (y === 2026 && mi >= 7);
  }
  const m = /^Q([1-4])\s+(\d{4})$/.exec(st.quarter || '');
  if (!m) return false;
  const q = +m[1], y = +m[2];
  return y > 2026 || (y === 2026 && q >= 3);
}

function applyJmDefaultKpis(configKey: string, st: ReportState): ReportState {
  if (st.jmDefaultKpisApplied || !isJmDefaultEligible(configKey, st)) return st;
  const existing = st.kpis ?? [];
  const have = new Set(existing.map(k => (k.templateConfig as any)?.metricSourceId).filter(Boolean));
  const defaults: KPI[] = JM_DEFAULT_KPI_DEFS.filter(d => !have.has(d.id)).map(d => ({
    id: `jm-default-${d.id}`,
    label: d.label,
    actual: '0',
    target: '0',
    format: d.format,
    templateConfig: { metricSourceId: d.id, customMetricId: null, sourceArea: 'Brand Awareness' } as unknown as Record<string, unknown>,
  }));
  const merged = [...existing, ...defaults].slice(0, 8);
  return { ...st, kpis: merged, jmDefaultKpisApplied: true };
}

const SEED: ReportState = {
  period: 'quarterly',
  quarter: 'Q1 2026',
  month: 'January 2026',
  preparedDate: '04/28/2026',
  authors: PRIMARY_AUTHORS,
  kpis: [],
  narrative: '',
  goals: [
    { id: 'g1', title: 'Close 8 Debt mandates by quarter-end', owner: 'James Turner', status: 'On Track', due: '2026-06-30' },
    { id: 'g2', title: 'Launch FinServ outbound channel — Asana: ABC-1042', owner: 'Scott Williams', status: 'On Track', due: '2026-05-15' },
    { id: 'g3', title: 'Ship Naitive Agent v2 to internal users', owner: 'John Moffitt', status: 'At Risk', due: '2026-06-15' },
    { id: 'g4', title: 'Operationalize lender-tier scoring across all desks', owner: 'Mark Kaleniecki', status: 'On Track', due: '2026-05-30' },
    { id: 'g5', title: 'Stand up Q2 2026 pipeline review cadence', owner: 'Florencia Fustinoni', status: 'Achieved', due: '2026-04-15' },
    { id: 'g6', title: 'Hire 2 senior originators', owner: 'Chandler Minaldi', status: 'Behind', due: '2026-06-30' },
  ],
  initiatives: [
    { id: 'i1', title: 'Naitive Agent Platform — Asana Portfolio: AGT-2026', status: 'On Track', progress: 72, owner: 'John Moffitt' },
    { id: 'i2', title: 'FinServ Go-To-Market — Asana Project: FSV-Q2', status: 'At Risk', progress: 41, owner: 'Scott Williams' },
    { id: 'i3', title: 'Directory Expansion (T1/T2)', status: 'On Track', progress: 88, owner: 'Mark Kaleniecki' },
  ],
  initiativeOwnerFilter: 'All',
  risks: [],
  asanaGoalFilters: DEFAULT_ASANA_GOAL_FILTERS,
  asanaGoalOverride: null,
  asanaGoalExactMatch: false,
};

const cloneSeed = (): ReportState => JSON.parse(JSON.stringify(SEED));

export function createQuarterlyReportSeed(overrides?: Partial<ReportState>): ReportState {
  return {
    ...cloneSeed(),
    ...overrides,
    authors: overrides?.authors ? [...overrides.authors] : [...SEED.authors],
    kpis: overrides?.kpis ? overrides.kpis.map(item => ({ ...item })) : cloneSeed().kpis,
    goals: overrides?.goals ? overrides.goals.map(item => ({ ...item })) : cloneSeed().goals,
    initiatives: overrides?.initiatives ? overrides.initiatives.map(item => ({ ...item })) : cloneSeed().initiatives,
    risks: overrides?.risks ? overrides.risks.map(item => ({ ...item })) : cloneSeed().risks,
  };
}

function slugifyReportPeriodLabel(label: string): string {
  return (label || 'unknown').replace(/\s+/g, '-').toLowerCase();
}

function deriveQuarterSlugForSelection(selection: Pick<ReportState, 'period' | 'quarter' | 'month'>): string | null {
  if (selection.quarter) {
    return slugifyReportPeriodLabel(selection.quarter);
  }

  const match = /^(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{4})$/i.exec(selection.month || '');
  if (!match) return null;

  const monthIndex = MONTH_NAMES.findIndex((name) => name.toLowerCase() === match[1].toLowerCase());
  if (monthIndex < 0) return null;
  const quarterNumber = Math.floor(monthIndex / 3) + 1;
  return `q${quarterNumber}-${match[2]}`;
}

function getReportBaseConfigKey(configKey: string, sharedKpiKey?: string): string | null {
  if (sharedKpiKey) return sharedKpiKey.replace(/:kpis$/, '');
  const match = /^(qir:[^:]+)(?::(?:monthly|quarterly):.+)?$/.exec(configKey);
  return match?.[1] ?? null;
}

function resolveSharedKpisFromConfig(
  fpaConfig: Record<string, any>,
  configKey: string,
  seed: Pick<ReportState, 'period' | 'quarter' | 'month'>,
  sharedKpiKey?: string,
): KPI[] | null {
  const sharedRow = sharedKpiKey ? (fpaConfig[sharedKpiKey] as { kpis?: KPI[] } | undefined) : undefined;
  if (sharedRow && Array.isArray(sharedRow.kpis) && sharedRow.kpis.length > 0) {
    return sharedRow.kpis;
  }

  const exactRow = fpaConfig[configKey] as { kpis?: KPI[] } | undefined;
  if (exactRow && Array.isArray(exactRow.kpis) && exactRow.kpis.length > 0) {
    return exactRow.kpis;
  }

  const reportBaseKey = getReportBaseConfigKey(configKey, sharedKpiKey);
  if (!reportBaseKey) return null;

  const quarterSlug = deriveQuarterSlugForSelection(seed);
  const candidateKeys = new Set<string>();
  if (quarterSlug) {
    candidateKeys.add(`${reportBaseKey}:quarterly:${quarterSlug}`);
    const quarterLabel = seed.quarter || quarterSlug.toUpperCase().replace('-', ' ');
    for (const monthLabel of monthsForQuarter(quarterLabel)) {
      candidateKeys.add(`${reportBaseKey}:monthly:${slugifyReportPeriodLabel(monthLabel)}`);
    }
  }

  for (const key of candidateKeys) {
    const row = fpaConfig[key] as { kpis?: KPI[] } | undefined;
    if (row && Array.isArray(row.kpis) && row.kpis.length > 0) {
      return row.kpis;
    }
  }

  const anySavedSibling = Object.entries(fpaConfig)
    .filter(([key, value]) => key.startsWith(`${reportBaseKey}:`) && /:(monthly|quarterly):/.test(key) && Array.isArray((value as { kpis?: KPI[] }).kpis) && ((value as { kpis?: KPI[] }).kpis?.length ?? 0) > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .at(-1);

  return anySavedSibling ? ((anySavedSibling[1] as { kpis?: KPI[] }).kpis ?? null) : null;
}

export interface ReportSaveOptions {
  /** Write exactly this content instead of the latest state. */
  content?: ReportState;
  /** No "Failed to save" message (the caller already showed one). */
  quiet?: boolean;
  /** The save made by Submit: leaves the screen alone if another report is now showing. */
  forSubmit?: boolean;
}

export type ReportSave = (overrideState?: ReportState, options?: ReportSaveOptions) => Promise<boolean>;

/** Lets Submit see and pause the narrative autosave. */
export interface ReportAutosaveControl {
  /** An edit is still waiting on the autosave timer. */
  isWaiting: () => boolean;
  isUploading: () => boolean;
  hold: () => void;
  /** `discard` drops the waiting autosave; otherwise it is scheduled again. */
  release: (discard: boolean) => void;
}

export function useQuarterlyReportState(
  initialState?: ReportState,
  storageKey?: string,
  options?: {
    /** Called when the user changes period/quarter/month inside the report.
     *  When provided, those selection changes are NOT persisted into the
     *  current storage key — instead the parent is expected to swap the
     *  storage key (so a fresh per-period blob is loaded). */
    onSelectionChange?: (sel: { period: 'monthly' | 'quarterly'; quarter: string; month: string }) => void;
    /** Optional secondary storage key used ONLY for KPIs. When set, the
     *  saved blob at this key acts as the source of truth for `state.kpis`,
     *  so KPIs persist across Month/Quarter period toggles for the same
     *  report tab. Live values still re-resolve per active period. */
    sharedKpiKey?: string;
  },
) {
  const { company } = useCompany();
  const { user } = useAuth();
  const resetGrayed = useGrayedOutControl('reportReset');
  const seed = useMemo<ReportState>(
    () => (initialState ? createQuarterlyReportSeed(initialState) : cloneSeed()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [initialState?.period, initialState?.quarter, initialState?.month],
  );
  const configKey = storageKey || 'naitive.quarterlyReport.adhoc';
  const sharedKpiKey = options?.sharedKpiKey;
  const canEdit = !!company?.id;
  const [state, setStateLocal] = useState<ReportState>(seed);
  const [isLoaded, setIsLoaded] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [fetchedCompositeKey, setFetchedCompositeKey] = useState<string | null>(null);
  const [unsavedChangesWarning, setUnsavedChangesWarning] = useState<string | null>(null);
  const lastLoadedSnapshotRef = useRef<string>(JSON.stringify(seed));
  const latestStateRef = useRef<ReportState>(seed);
  const reportSource = `${company?.id ?? ''}|${configKey}`;
  const reportSourceRef = useRef(reportSource);
  reportSourceRef.current = reportSource;
  const [loadResult, setLoadResult] = useState<{ source: string; ok: boolean } | null>(null);
  const loadStatus: 'loading' | 'loaded' | 'failed' =
    !company?.id || loadResult?.source !== reportSource ? 'loading' : loadResult.ok ? 'loaded' : 'failed';
  const autosaveRef = useRef<ReportAutosaveControl | null>(null);
  const savesInFlightRef = useRef(new Set<Promise<boolean>>());
  // A save finished while newer narrative edits weren't in it.
  const aheadOfSavedRef = useRef(false);
  const submitSavingRef = useRef(false);

  useEffect(() => {
    latestStateRef.current = state;
  }, [state]);

  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = 'You have unsaved changes.';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  useEffect(() => {
    let cancelled = false;

    const hydrate = async () => {
      setLoadResult(null);
      aheadOfSavedRef.current = false;
      if (!company?.id) {
        const next = seed;
        if (cancelled) return;
        setStateLocal(next);
        latestStateRef.current = next;
        lastLoadedSnapshotRef.current = JSON.stringify(next);
        setFetchedCompositeKey(null);
        setIsDirty(false);
        setIsLoaded(true);
        return;
      }

      setIsLoaded(false);
      console.log('[QIR] Fetch key:', configKey);

      try {
        const { data, error } = await supabase
          .from('company_settings')
          .select('fpa_dashboard_config')
          .eq('company_id', company.id)
          .maybeSingle();

        if (error) throw error;
        if (cancelled) return;

        const fpaConfig = (data?.fpa_dashboard_config as Record<string, any>) || {};
        const exactRow = fpaConfig[configKey] as Partial<ReportState> | undefined;
        let next = exactRow !== undefined
          ? { ...seed, ...exactRow }
          : seed;

        // KPI selection is period-scoped: when a sharedKpiKey is supplied
        // we still mirror from it (legacy callers), but per-period callers
        // intentionally omit it so the active period's saved KPIs (or an
        // empty list) is the source of truth — prior-month KPIs must not
        // leak into a new month.
        if (sharedKpiKey) {
          const resolvedSharedKpis = resolveSharedKpisFromConfig(fpaConfig, configKey, seed, sharedKpiKey);
          if (resolvedSharedKpis) {
            next = { ...next, kpis: resolvedSharedKpis };
          }
        }

        next = applySwDefaultKpis(configKey, next);

        console.log('[QIR] Fetch result:', {
          activeKey: configKey,
          fetchedKey: exactRow !== undefined ? configKey : null,
          found: exactRow !== undefined,
        });

        setStateLocal(next);
        latestStateRef.current = next;
        lastLoadedSnapshotRef.current = JSON.stringify(next);
        setFetchedCompositeKey(exactRow !== undefined ? configKey : null);
        setIsDirty(false);
        setLoadResult({ source: `${company.id}|${configKey}`, ok: true });
      } catch (err) {
        console.error('[QIR] Error loading report config:', err);
        if (cancelled) return;
        setStateLocal(seed);
        latestStateRef.current = seed;
        lastLoadedSnapshotRef.current = JSON.stringify(seed);
        setFetchedCompositeKey(null);
        setIsDirty(false);
        setLoadResult({ source: `${company.id}|${configKey}`, ok: false });
      } finally {
        if (!cancelled) setIsLoaded(true);
      }
    };

    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [company?.id, configKey, seed, sharedKpiKey]);

  const setState: React.Dispatch<React.SetStateAction<ReportState>> = (updater) => {
    setStateLocal(prev => {
      const next = typeof updater === 'function'
        ? (updater as (p: ReportState) => ReportState)(prev)
        : updater;
      const selectionChanged =
        prev.period !== next.period ||
        prev.quarter !== next.quarter ||
        prev.month !== next.month;

      if (selectionChanged && options?.onSelectionChange) {
        if (isDirty) {
          const message = 'You have unsaved changes. Save the report before switching periods.';
          setUnsavedChangesWarning(message);
          sonnerToast.error(message);
          return prev;
        }
        setUnsavedChangesWarning(null);
        options.onSelectionChange({ period: next.period, quarter: next.quarter, month: next.month });
        return prev;
      }

      setUnsavedChangesWarning(null);
      setIsDirty(JSON.stringify(next) !== lastLoadedSnapshotRef.current);
      return next;
    });
  };

  const runSave = async (overrideState: ReportState | undefined, options: ReportSaveOptions) => {
    if (!canEdit || !company?.id) {
      if (!options.quiet && !submitSavingRef.current) {
        sonnerToast.error('You do not have permission to save this report');
      }
      return false;
    }

    const payload = options.content ?? overrideState ?? latestStateRef.current;
    console.log('[QIR] Save key:', configKey);
    setIsSaving(true);

    try {
      const { error: saveError } = await supabase.rpc('save_fpa_dashboard_config' as any, {
        _company_id: company.id,
        _config_key: configKey,
        _config_value: payload,
      });

      if (saveError) throw saveError;

      // Mirror KPIs to the shared (cross-period) key so they persist when
      // the user toggles Month ↔ Quarter on the same report tab.
      if (sharedKpiKey) {
        const { error: kpiSaveError } = await supabase.rpc('save_fpa_dashboard_config' as any, {
          _company_id: company.id,
          _config_key: sharedKpiKey,
          _config_value: { kpis: payload.kpis ?? [] },
        });
        if (kpiSaveError) throw kpiSaveError;
      }

      const { data, error: reloadError } = await supabase
        .from('company_settings')
        .select('fpa_dashboard_config')
        .eq('company_id', company.id)
        .maybeSingle();

      if (reloadError) throw reloadError;

      const fpaConfig = (data?.fpa_dashboard_config as Record<string, any>) || {};
      const exactRow = fpaConfig[configKey] as Partial<ReportState> | undefined;
        let next = exactRow !== undefined
        ? { ...seed, ...exactRow }
        : payload;
        if (sharedKpiKey) {
          const resolvedSharedKpis = resolveSharedKpisFromConfig(fpaConfig, configKey, seed, sharedKpiKey);
          if (resolvedSharedKpis) {
            next = { ...next, kpis: resolvedSharedKpis };
          }
        }

      // Preserve any in-flight edits the user made while the save was
      // round-tripping. If the live state's narrative/attachments diverged
      // from the payload we just persisted, the user has typed additional
      // characters since the autosave fired — keep those local edits so
      // they aren't clobbered by the (now-stale) reload. This is what was
      // causing the narrative editor to "delete" or "reorder" characters
      // and the screen to jump after Enter triggered an autosave.
      const movedOn = !!options.forSubmit && reportSourceRef.current !== reportSource;
      const live = movedOn ? payload : latestStateRef.current;
      if (live.narrative !== payload.narrative) {
        next = { ...next, narrative: live.narrative };
      }
      if (
        JSON.stringify(live.narrativeAttachments ?? []) !==
        JSON.stringify(payload.narrativeAttachments ?? [])
      ) {
        next = { ...next, narrativeAttachments: live.narrativeAttachments };
      }

      if (!movedOn) {
        aheadOfSavedRef.current = live.narrative !== payload.narrative
          || JSON.stringify(live.narrativeAttachments ?? []) !== JSON.stringify(payload.narrativeAttachments ?? []);
        setStateLocal(next);
        latestStateRef.current = next;
        lastLoadedSnapshotRef.current = JSON.stringify(next);
        setFetchedCompositeKey(exactRow !== undefined ? configKey : null);
        setIsDirty(false);
        setUnsavedChangesWarning(null);
      }
      sonnerToast.success('Report saved');

      // Immutable version history: every successful save (manual OR
      // debounced autosave) writes a full snapshot to qir_report_versions
      // so any prior state of a JT/JM/SW report can be restored later.
      // Non-blocking — a failed history insert must never fail the save.
      try {
        const displayName = ((user?.user_metadata as any)?.display_name
          || (user?.user_metadata as any)?.full_name
          || user?.email
          || null) as string | null;
        void supabase.from('qir_report_versions' as any).insert({
          company_id: company.id,
          report_key: configKey,
          period_key: `${payload.period}:${payload.period === 'monthly' ? payload.month : payload.quarter}`,
          content: next as any,
          source: overrideState ? 'reset' : 'save',
          saved_by: user?.id ?? null,
          saved_by_name: displayName,
        });
      } catch (histErr) {
        console.warn('[QIR] Failed to write version history:', histErr);
      }

      return true;
    } catch (err) {
      console.error('[QIR] Error saving report config:', err);
      if (!options.quiet && !submitSavingRef.current) sonnerToast.error('Failed to save report');
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const save: ReportSave = (overrideState, options = {}) => {
    const run = runSave(overrideState, options);
    savesInFlightRef.current.add(run);
    const done = () => { savesInFlightRef.current.delete(run); };
    void run.then(done, done);
    return run;
  };

  /**
   * Called on Submit, before the report locks. Writes any unsaved edits with
   * the ordinary save and returns exactly what the report then holds, or null
   * if they could not be saved. Always follow with finishSubmit().
   */
  const prepareSubmit = async (): Promise<ReportState | null> => {
    const autosave = autosaveRef.current;
    const content = JSON.parse(JSON.stringify(latestStateRef.current)) as ReportState;
    const inFlight = [...savesInFlightRef.current];
    const unsaved = isDirty || aheadOfSavedRef.current || !!autosave?.isWaiting() || inFlight.length > 0;
    autosave?.hold();
    // Nothing to save: writing anyway could overwrite someone else's newer save.
    if (!unsaved) return content;

    submitSavingRef.current = true;
    try {
      // An earlier save must not land after this one.
      await Promise.allSettled(inFlight);
      if (await save(undefined, { content, forSubmit: true })) return content;
    } catch (err) {
      console.error('[QIR] Save before submit failed:', err);
    } finally {
      submitSavingRef.current = false;
    }
    if (reportSourceRef.current === reportSource) {
      // An earlier save may have reloaded over newer edits; put them back.
      if (inFlight.length) {
        setStateLocal(content);
        latestStateRef.current = content;
      }
      setIsDirty(true);
    }
    return null;
  };

  const finishSubmit = (submitted: boolean) => {
    // A waiting autosave belongs to the clicked report: drop it once that report
    // is submitted, or if another one is now on screen.
    autosaveRef.current?.release(submitted || reportSourceRef.current !== reportSource);
  };

  const reset = () => {
    if (resetGrayed) return;
    setStateLocal(seed);
    latestStateRef.current = seed;
    setIsDirty(JSON.stringify(seed) !== lastLoadedSnapshotRef.current);
    setUnsavedChangesWarning(null);
    void save(seed);
    sonnerToast.success('Report reset to defaults');
  };
  const print = () => { try { window.print(); } catch {} };
  return {
    state,
    setState,
    reset,
    save,
    print,
    isLoaded,
    loadStatus,
    prepareSubmit,
    finishSubmit,
    autosaveRef,
    canEdit,
    isSaving,
    isDirty,
    activeCompositeKey: configKey,
    fetchedCompositeKey,
    unsavedChangesWarning,
  };
}

function formatKPI(value: string, format: KPIFormat): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  if (format === 'currency') {
    // Whole-dollar USD with comma separators, no decimals, no abbreviation.
    // Negative values render as -$1,234 via the standard 'sign' formatter.
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 0,
      minimumFractionDigits: 0,
    }).format(Math.trunc(n));
  }
  if (format === 'currencyK') {
    // Abbreviated USD in thousands: $XX.XXK (negatives render as -$XX.XXK).
    const sign = n < 0 ? '-' : '';
    return `${sign}$${(Math.abs(n) / 1000).toFixed(2)}K`;
  }
  if (format === 'percent') return `${n.toFixed(1)}%`;
  return n.toLocaleString();
}

function deriveStatus(actual: string, target: string): 'Above Plan' | 'On Plan' | 'Off Plan' {
  const a = Number(actual);
  const t = Number(target);
  if (!Number.isFinite(a) || !Number.isFinite(t) || t === 0) return 'On Plan';
  const ratio = a / t;
  if (ratio >= 1.02) return 'Above Plan';
  if (ratio >= 0.95) return 'On Plan';
  return 'Off Plan';
}

function statusTone(s: string): 'pos' | 'neu' | 'neg' {
  if (s === 'Above Plan' || s === 'Achieved' || s === 'On Track') return 'pos';
  if (s === 'On Plan' || s === 'At Risk') return 'neu';
  return 'neg';
}

const uid = () => Math.random().toString(36).slice(2, 9);

type ReportSetState = React.Dispatch<React.SetStateAction<ReportState>>;

/**
 * Live KPI card — renders a metric whose value is resolved from the
 * canonical source surface (Weekly Rundown / Controller Dashboard /
 * HubSpot Dashboard) via `useInsightsLiveMetricValue`. The user can
 * still edit the label / target / format / remove the KPI, but the
 * actual value is always live (never user-typed).
 */
function LiveMetricKpiCard({
  kpi,
  reportState,
  isEditing,
  onToggleEdit,
  onPatch,
  onRemove,
  onOpenDrill,
}: {
  kpi: KPI;
  reportState: ReportState;
  isEditing: boolean;
  onToggleEdit: () => void;
  onPatch: (patch: Partial<KPI>) => void;
  onRemove: () => void;
  onOpenDrill: () => void;
}) {
  const cfg = (kpi.templateConfig ?? {}) as { metricSourceId?: string | null; sourceArea?: string };
  const period = useMemo(
    () => deriveReportPeriod(reportState),
    [reportState.period, reportState.quarter, reportState.month],
  );
  const resolution = useInsightsLiveMetricValue(cfg.metricSourceId ?? null, period);
  const { planTarget } = useFinServPlanTarget(cfg.metricSourceId ?? null, period);
  // A manually typed target wins; otherwise fall back to the Master Plan.
  const manualTarget = Number(kpi.target);
  const hasManualTarget = kpi.target !== '' && Number.isFinite(manualTarget) && manualTarget !== 0;
  const effectiveTarget = hasManualTarget ? kpi.target : planTarget != null ? String(planTarget) : kpi.target;
  const targetFromPlan = !hasManualTarget && planTarget != null;
  const lowerIsBetter = FINSERV_LOWER_IS_BETTER.has(cfg.metricSourceId ?? '');
  const isAvgRevenuePerClient = cfg.metricSourceId === 'finserv-avg-revenue-per-client';
  const monthlyPeriods = isAvgRevenuePerClient ? getMonthlyBreakdownPeriods(period) : null;
  const showMonthlyValues = isAvgRevenuePerClient && !!monthlyPeriods?.length;

  const liveActual =
    resolution.status === 'ready' && resolution.value !== undefined
      ? String(resolution.value)
      : '';
  // Force whole-dollar currency for Avg. Revenue / Client (e.g. $4,417)
  // regardless of the format persisted on the KPI.
  const effectiveFormat: KPIFormat =
    isAvgRevenuePerClient ? 'currency' : kpi.format;
  const displayValue =
    resolution.status === 'ready' && liveActual !== ''
      ? formatKPI(liveActual, effectiveFormat)
      : resolution.status === 'loading'
        ? '…'
        : '—';
  const status = resolution.status !== 'ready'
    ? 'On Plan'
    : lowerIsBetter
      ? deriveStatus(effectiveTarget, liveActual)
      : deriveStatus(liveActual, effectiveTarget);
  const tone = !resolution.supported
    ? 'neu'
    : status === 'Above Plan' ? 'pos' : status === 'On Plan' ? 'neu' : 'neg';
  const statusLabel = !resolution.supported ? 'Unmapped' : status;

  return (
    <div
      data-comment-source="kpi"
      data-comment-source-id={kpi.id}
      data-comment-source-label={`KPI · ${kpi.label}`}
      style={{
        position: 'relative',
        aspectRatio: '1 / 1',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
        textAlign: 'center',
        gap: 8,
        padding: 14,
        borderRadius: RADIUS,
        background: 'rgba(255,255,255,0.02)',
        border: '1px solid rgba(255,255,255,0.06)',
        cursor: 'pointer',
        overflow: 'hidden',
      }}
      role="button"
      tabIndex={0}
      title={
        resolution.supported
          ? `Live from ${resolution.sourceSurface ?? 'source surface'}`
          : 'No canonical source wired for this metric'
      }
      onClick={(e) => {
        const target = e.target as HTMLElement;
        if (target.closest('input, select, textarea, button, [data-kpi-edit]')) return;
        onOpenDrill();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          const target = e.target as HTMLElement;
          if (target.closest('input, select, textarea, button, [data-kpi-edit]')) return;
          e.preventDefault();
          onOpenDrill();
        }
      }}
    >
      <div style={{ position: 'absolute', top: 6, right: 6, display: 'flex', gap: 2 }}>
        <button
          type="button"
          aria-label="Edit KPI"
          onClick={(e) => { e.stopPropagation(); onToggleEdit(); }}
          style={{
            background: 'transparent',
            border: 'none',
            color: TEXT_LABEL,
            cursor: 'pointer',
            padding: 4,
            borderRadius: 6,
            display: 'inline-flex',
          }}
        >
          <Pencil size={12} />
        </button>
      </div>

      <div style={{
        fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.08em',
        color: TEXT_LABEL, maxWidth: '100%', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
      }}>{kpi.label}</div>

      {showMonthlyValues ? (
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${monthlyPeriods!.length}, minmax(0, 1fr))`, gap: 5, width: '100%' }}>
          {monthlyPeriods!.map(monthPeriod => (
            <LiveMetricMonthlyValue
              key={monthPeriod.start}
              metricSourceId={cfg.metricSourceId!}
              period={monthPeriod}
              format={effectiveFormat}
            />
          ))}
        </div>
      ) : (
        <div style={{
          fontSize: 24, fontWeight: 700, color: TEXT_PRIMARY, fontVariantNumeric: 'tabular-nums',
          lineHeight: 1.1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%',
        }}>{displayValue}</div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, maxWidth: '100%' }}>
        <span style={{ fontSize: 10, color: TEXT_MUTED, fontVariantNumeric: 'tabular-nums', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }}>
          {targetFromPlan ? 'Plan' : 'Target'} {formatKPI(effectiveTarget, effectiveFormat)}
        </span>
        {(() => {
          const a = Number(liveActual);
          const t = Number(effectiveTarget);
          if (resolution.status !== 'ready' || liveActual === '' || !Number.isFinite(a) || !Number.isFinite(t) || t === 0) return null;
          const diff = a - t;
          const pct = (diff / Math.abs(t)) * 100;
          const good = lowerIsBetter ? diff <= 0 : diff >= 0;
          const sign = diff >= 0 ? '+' : '−';
          const absTxt = effectiveFormat === 'percent'
            ? `${Math.abs(diff).toFixed(1)} pts`
            : formatKPI(String(Math.abs(diff)), effectiveFormat);
          return (
            <span
              title={`${diff >= 0 ? 'Above' : 'Below'} plan`}
              style={{ fontSize: 9.5, fontVariantNumeric: 'tabular-nums', color: good ? '#10b981' : '#f43f5e', whiteSpace: 'nowrap' }}
            >
              {sign}{absTxt} · {sign}{Math.abs(pct).toFixed(1)}% vs plan
            </span>
          );
        })()}
        <Pill tone={tone}>{statusLabel}</Pill>
        {resolution.status === 'ready' && resolution.changeAbsolute !== undefined && (
          <span
            style={{
              fontSize: 10,
              fontVariantNumeric: 'tabular-nums',
              color:
                resolution.changeAbsolute > 0
                  ? '#10b981'
                  : resolution.changeAbsolute < 0
                    ? '#f43f5e'
                    : TEXT_MUTED,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
            }}
            title={`vs previous ${period?.label ?? 'period'}: ${formatKPI(String(resolution.previousValue ?? 0), kpi.format)}`}
          >
            {(() => {
              const d = resolution.changeAbsolute;
              const sign = d > 0 ? '+' : d < 0 ? '−' : '';
              const abs = Math.abs(d);
              const deltaStr = `${sign}${formatKPI(String(abs), kpi.format)}`;
              const pct = resolution.changePct;
              if (pct === undefined) return `${deltaStr} vs prev`;
              const pctSign = pct > 0 ? '+' : pct < 0 ? '−' : '';
              return `${deltaStr} (${pctSign}${Math.abs(pct).toFixed(1)}%) vs prev`;
            })()}
          </span>
        )}
        {resolution.supported && resolution.sourceSurface && (
          <span style={{ fontSize: 8, letterSpacing: '.06em', textTransform: 'uppercase', color: TEXT_LABEL, opacity: 0.7 }}>
            Live · {resolution.sourceSurface}
          </span>
        )}
      </div>

      {isEditing && (
        <div
          data-kpi-edit
          onClick={(e) => e.stopPropagation()}
          style={{
            position: 'absolute', inset: 0, background: 'rgba(12,18,28,0.96)',
            border: '1px solid rgba(120,170,255,0.25)', borderRadius: RADIUS, padding: 10,
            display: 'flex', flexDirection: 'column', gap: 6, zIndex: 2,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.08em', color: TEXT_LABEL }}>Edit KPI</span>
            <button type="button" aria-label="Close editor" onClick={onToggleEdit} style={{ background: 'transparent', border: 'none', color: TEXT_LABEL, cursor: 'pointer', padding: 2, display: 'inline-flex' }}>
              <XIcon size={12} />
            </button>
          </div>
          <label style={{ fontSize: 9, color: TEXT_LABEL, textTransform: 'uppercase', letterSpacing: '.08em' }}>Label</label>
          <input value={kpi.label} onChange={e => onPatch({ label: e.target.value })} placeholder="Metric label" style={inputStyle} />
          <label style={{ fontSize: 9, color: TEXT_LABEL, textTransform: 'uppercase', letterSpacing: '.08em' }}>Target</label>
          <input value={kpi.target} onChange={e => onPatch({ target: e.target.value })} style={inputStyle} />
          <label style={{ fontSize: 9, color: TEXT_LABEL, textTransform: 'uppercase', letterSpacing: '.08em' }}>Format</label>
          <select value={kpi.format} onChange={e => onPatch({ format: e.target.value as KPIFormat })} style={selectStyle}>
            <option value="currency">$ Currency</option>
            <option value="currencyK">$ Currency (K)</option>
            <option value="percent">% Percent</option>
            <option value="number"># Whole number</option>
          </select>
          <span style={{ fontSize: 9, color: TEXT_MUTED, fontStyle: 'italic' }}>
            Actual is read live from {resolution.sourceSurface ?? 'the source surface'} — not editable.
          </span>
          <div style={{ marginTop: 'auto', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <Btn icon={Trash2} variant="danger" ariaLabel="Remove KPI" onClick={onRemove}>Remove</Btn>
            <Btn variant="ghost" onClick={onToggleEdit}>Done</Btn>
          </div>
        </div>
      )}
    </div>
  );
}

function LiveMetricMonthlyValue({
  metricSourceId,
  period,
  format,
}: {
  metricSourceId: string;
  period: LiveMetricPeriod;
  format: KPIFormat;
}) {
  const resolution = useInsightsLiveMetricValue(metricSourceId, period);
  const value = resolution.status === 'ready' && resolution.value !== undefined
    ? formatKPI(String(resolution.value), format)
    : resolution.status === 'loading'
      ? '…'
      : '—';

  return (
    <div style={{ minWidth: 0, padding: '5px 4px', borderRadius: 6, background: 'rgba(255,255,255,0.03)' }}>
      <div style={{
        fontSize: 8,
        fontWeight: 700,
        textTransform: 'uppercase',
        letterSpacing: '.06em',
        color: TEXT_LABEL,
        marginBottom: 3,
      }}>
        {period.label.split(' ')[0]}
      </div>
      <div style={{
        fontSize: 13,
        fontWeight: 700,
        color: TEXT_PRIMARY,
        fontVariantNumeric: 'tabular-nums',
        lineHeight: 1.1,
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      }}>
        {value}
      </div>
    </div>
  );
}

function ReportHeaderSection({ s, set, reset, save, print, canEdit, titlePrefix }: { s: ReportState; set: ReportSetState; reset: () => void; save?: () => Promise<boolean>; print: () => void; canEdit?: boolean; titlePrefix?: string }) {
  // Validation: ensure Month always has a valid selection while in Monthly mode.
  // Covers stale persisted state, programmatic state changes, and quarter switches.
  useEffect(() => {
    if (s.period !== 'monthly') return;
    const validMonths = monthsForQuarter(s.quarter);
    if (validMonths.length === 0) return;
    if (!s.month || !validMonths.includes(s.month)) {
      set(prev => ({ ...prev, month: validMonths[0] }));
    }
  }, [s.period, s.quarter, s.month, set]);

  const PREPARED_BY_OPTIONS = ['James Turner', 'John Moffitt', 'Scott Williams', 'McKenzie Clark'];
  const currentPreparedBy = s.authors[0] && PREPARED_BY_OPTIONS.includes(s.authors[0])
    ? s.authors[0]
    : 'James Turner';
  // Derive the title's period label from the shared Reporting Period header
  // when available, so the title always matches the dropdown and export CTA.
  // Fall back to local report state only when no global period is selected.
  const insightsTf = useInsightsTimeframeOptional();
  const reportingPeriod = insightsTf?.reportingPeriod ?? null;
  const MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  let isMonthly = s.period === 'monthly';
  let periodLabelStr: string;
  if (reportingPeriod) {
    isMonthly = reportingPeriod.view === 'month';
    if (isMonthly) {
      const m = /^(\d{4})-(\d{2})$/.exec(reportingPeriod.period);
      periodLabelStr = m
        ? `${MONTH_NAMES[parseInt(m[2], 10) - 1]} ${m[1]}`
        : reportingPeriod.label;
    } else {
      periodLabelStr = reportingPeriod.label;
    }
  } else {
    periodLabelStr = isMonthly
      ? (monthsForQuarter(s.quarter).includes(s.month) ? s.month : (monthsForQuarter(s.quarter)[0] || s.quarter))
      : s.quarter;
  }
  const baseTitle = isMonthly
    ? `Monthly Insights Report — ${periodLabelStr}`
    : `Quarterly Insights Report — ${periodLabelStr}`;
  const reportTitle = titlePrefix ? `${baseTitle} (${titlePrefix})` : baseTitle;
  const fieldLabelStyle: React.CSSProperties = {
    fontSize: 10, fontWeight: 700, textTransform: 'uppercase',
    letterSpacing: '.1em', color: TEXT_LABEL,
  };
  return (
    <div className="qir-report-header">
        <div className="qir-report-header-title">
          <span style={fieldLabelStyle}>Report</span>
          <h1 style={{
            fontSize: 22, fontWeight: 700, color: TEXT_PRIMARY,
            letterSpacing: '-0.015em', lineHeight: 1.2, margin: 0,
          }}>
            {reportTitle}
          </h1>
          <div style={{ marginTop: 8 }}>
            <DocMetaRow
              items={[
                <>Prepared by{' '}
                  <InlineEditable
                    label="Prepared By"
                    value={currentPreparedBy}
                    onCommit={(next) => set(prev => ({ ...prev, authors: [next] }))}
                    render={(v) => <strong style={{ color: TEXT_PRIMARY, fontWeight: 600 }}>{v}</strong>}
                    renderEditor={({ value, setValue, commit }) => (
                      <select
                        autoFocus
                        value={value}
                        onChange={(e) => setValue(e.target.value)}
                        onBlur={commit}
                        style={{ ...selectStyle, padding: '2px 6px', height: 22, width: 'auto', minWidth: 140 }}
                      >
                        {PREPARED_BY_OPTIONS.map(opt => (<option key={opt} value={opt}>{opt}</option>))}
                      </select>
                    )}
                  />
                </>,
                <>
                  <InlineEditable
                    label="Date Prepared"
                    value={s.preparedDate}
                    onCommit={(next) => set(prev => ({ ...prev, preparedDate: next }))}
                    render={(v) => <span>{v || '—'}</span>}
                    renderEditor={({ value, setValue, commit }) => (
                      <input
                        autoFocus
                        value={value}
                        onChange={(e) => setValue(e.target.value)}
                        onBlur={commit}
                        placeholder="MM/DD/YYYY"
                        style={{ ...inputStyle, padding: '2px 6px', height: 22, width: 110 }}
                      />
                    )}
                  />
                </>,
                <span>{periodLabelStr}</span>,
              ]}
            />
          </div>
        </div>
    </div>
  );
}

function ReportKpisSection({ s, set, reportLabel, sliceKey = 'kpis', title = 'KPIs', subtitleSuffix }: {
  s: ReportState;
  set: ReportSetState;
  reportLabel: string;
  sliceKey?: 'kpis' | 'narrativeKpis';
  title?: string;
  subtitleSuffix?: string;
}) {
  const getList = (state: ReportState): KPI[] => ((state[sliceKey] as KPI[] | undefined) ?? []);
  const setList = (updater: (list: KPI[]) => KPI[]) =>
    set(prev => ({ ...prev, [sliceKey]: updater(getList(prev)) } as ReportState));
  const updateKPI = (id: string, patch: Partial<KPI>) => setList(list => list.map(k => k.id === id ? { ...k, ...patch } : k));
  const removeKPI = (id: string) => setList(list => list.filter(k => k.id !== id));
  const addCustomKPI = () => setList(list => [...list, { id: uid(), label: 'New KPI', actual: '0', target: '0', format: 'number' }]);
  /** Insert a KPI seeded from a generic Insights metric (non-template).
   *  Persists the metric source id alongside the KPI so future renderers
   *  can swap in live values without losing the user's selection. */
  const addMetricKPI = (opt: InsightsMetricOption) => {
    let fmt: KPIFormat = opt.format === 'percentage' ? 'percent' : opt.format;
    if (opt.metricSourceId === 'finserv-avg-revenue-per-client') fmt = 'currency';
    setList(list => [...list, {
      id: uid(),
      label: opt.label,
      actual: '0',
      target: '0',
      format: fmt,
      templateConfig: {
        metricSourceId: opt.metricSourceId ?? null,
        customMetricId: opt.customMetricId ?? null,
        sourceArea: opt.source,
      } as unknown as Record<string, unknown>,
    }]);
  };
  const addTemplateKPI = (templateId: KpiTemplateId) => {
    const tpl = getKpiTemplate(templateId);
    if (!tpl) return;
    setList(list => [...list, {
      id: uid(),
      label: tpl.defaultTitle,
      actual: '0', target: '0', format: 'number',
      template: tpl.id,
      templateConfig: { ...tpl.defaultConfig },
    }]);
  };
  const [addOpen, setAddOpen] = useState(false);
  const [drillKpi, setDrillKpi] = useState<KpiLike | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const MAX_KPIS = 8;
  const listAll = getList(s);
  const visibleKpis = listAll.slice(0, MAX_KPIS);
  const canAdd = listAll.length < MAX_KPIS;

  return (
    <Card className="glass-module">
      <div style={{ padding: '16px 18px' }}>
        <SectionTitle right={
          <button
            type="button"
            className="qir-no-print"
            onClick={canAdd ? () => setAddOpen(true) : undefined}
            title={canAdd ? 'Add or manage KPIs' : `Max ${MAX_KPIS} KPIs`}
            style={{
              background: 'transparent', border: 0, padding: '4px 6px',
              color: 'rgba(160,200,255,0.55)', cursor: canAdd ? 'pointer' : 'not-allowed',
              fontSize: 11, fontWeight: 600, letterSpacing: '.04em', textTransform: 'uppercase',
              opacity: canAdd ? 1 : 0.5,
            }}
            onMouseEnter={(e) => { e.currentTarget.style.color = '#dde8f8'; }}
            onMouseLeave={(e) => { e.currentTarget.style.color = 'rgba(160,200,255,0.55)'; }}
          >
            + Manage KPIs
          </button>
        }>{title}</SectionTitle>
        <div
          className="qir-no-print"
          style={{
            fontSize: 10, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.12em',
            color: 'rgba(160,200,255,0.55)', margin: '-4px 0 10px',
          }}
          title="KPI selection is saved per reporting period"
        >
          {title} for {reportLabel} · saved per reporting period{subtitleSuffix ? ` · ${subtitleSuffix}` : ''}
        </div>
        <div style={{
          display: 'grid',
          gap: 12,
          gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
        }}>
          {visibleKpis.map(kpi => {
            const renderKpi = () => {
            // Templated KPIs render their own card (live data, dual metrics).
            if (kpi.template === 'sales-clients') {
              const cfg = (kpi.templateConfig ?? {}) as unknown as Partial<SalesClientsConfig>;
              const safeCfg: SalesClientsConfig = {
                entryStageLabel: cfg.entryStageLabel || 'Final Credit Items',
                signedField: 'deals.value',
                comparison: cfg.comparison ?? 'prior-quarter',
                reportingQuarter: cfg.reportingQuarter,
                entityIds: cfg.entityIds,
                pipelineIds: cfg.pipelineIds,
              };
              const isEditing = editingId === kpi.id;
              return (
                <SalesClientsKpiCard
                  key={kpi.id}
                  kpiId={kpi.id}
                  title={kpi.label}
                  config={safeCfg}
                  reportQuarter={s.quarter}
                  reportLabel={reportLabel}
                  isEditing={isEditing}
                  onToggleEdit={() => setEditingId(isEditing ? null : kpi.id)}
                  onClose={() => setEditingId(null)}
                  onPatchTitle={(next) => updateKPI(kpi.id, { label: next })}
                  onPatchConfig={(next) => updateKPI(kpi.id, { templateConfig: next as unknown as Record<string, unknown> })}
                  onRemove={() => removeKPI(kpi.id)}
                />
              );
            }
            if (kpi.template === 'ttm-revenue-per-deal-hour') {
              const cfg = (kpi.templateConfig ?? {}) as unknown as Partial<TtmRevPerHourConfig>;
              const safeCfg: TtmRevPerHourConfig = {
                revenueRealmId: cfg.revenueRealmId || '193514877331929',
                entityLabel: cfg.entityLabel || '5th Line Capital Advisors',
                pipelineNames: cfg.pipelineNames && cfg.pipelineNames.length > 0
                  ? cfg.pipelineNames
                  : ['Active Pipeline', 'In Development'],
                hoursSource: 'weekly_time_entries',
                denominatorLabel: cfg.denominatorLabel || 'Included Deal Hours (TTM)',
              };
              const isEditing = editingId === kpi.id;
              return (
                <TtmRevenuePerHourKpiCard
                  key={kpi.id}
                  kpiId={kpi.id}
                  title={kpi.label}
                  config={safeCfg}
                  reportLabel={reportLabel}
                  isEditing={isEditing}
                  onToggleEdit={() => setEditingId(isEditing ? null : kpi.id)}
                  onClose={() => setEditingId(null)}
                  onPatchTitle={(next) => updateKPI(kpi.id, { label: next })}
                  onPatchConfig={(next) => updateKPI(kpi.id, { templateConfig: next as unknown as Record<string, unknown> })}
                  onRemove={() => removeKPI(kpi.id)}
                />
              );
            }
            // Live metric KPI — bound to a canonical source surface via
            // templateConfig.metricSourceId (see useInsightsLiveMetricValue).
            const metricSourceId = (kpi.templateConfig as any)?.metricSourceId as string | undefined;
            if (!kpi.template && metricSourceId) {
              const isEditingLive = editingId === kpi.id;
              return (
                <LiveMetricKpiCard
                  key={kpi.id}
                  kpi={kpi}
                  reportState={s}
                  isEditing={isEditingLive}
                  onToggleEdit={() => setEditingId(isEditingLive ? null : kpi.id)}
                  onPatch={(patch) => updateKPI(kpi.id, patch)}
                  onRemove={() => { removeKPI(kpi.id); setEditingId(null); }}
                  onOpenDrill={() => setDrillKpi(kpi as unknown as KpiLike)}
                />
              );
            }
            const status = deriveStatus(kpi.actual, kpi.target);
            const tone = status === 'Above Plan' ? 'pos' : status === 'On Plan' ? 'neu' : 'neg';
            const isEditing = editingId === kpi.id;
            return (
              <div
                key={kpi.id}
                data-comment-source="kpi"
                data-comment-source-id={kpi.id}
                data-comment-source-label={`KPI · ${kpi.label}`}
                style={{
                  position: 'relative',
                  aspectRatio: '1 / 1',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'center',
                  alignItems: 'center',
                  textAlign: 'center',
                  gap: 8,
                  padding: 14,
                  borderRadius: RADIUS,
                  background: 'rgba(255,255,255,0.02)',
                  border: '1px solid rgba(255,255,255,0.06)',
                  cursor: 'pointer',
                  overflow: 'hidden',
                }}
                role="button"
                tabIndex={0}
                title="View metric details"
                onClick={(e) => {
                  const target = e.target as HTMLElement;
                  if (target.closest('input, select, textarea, button, [data-kpi-edit]')) return;
                  setDrillKpi(kpi as unknown as KpiLike);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    const target = e.target as HTMLElement;
                    if (target.closest('input, select, textarea, button, [data-kpi-edit]')) return;
                    e.preventDefault();
                    setDrillKpi(kpi as unknown as KpiLike);
                  }
                }}
              >
                {/* Top-right edit / remove buttons */}
                <div style={{ position: 'absolute', top: 6, right: 6, display: 'flex', gap: 2 }}>
                  <button
                    type="button"
                    aria-label="Edit KPI"
                    onClick={(e) => { e.stopPropagation(); setEditingId(isEditing ? null : kpi.id); }}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: TEXT_LABEL,
                      cursor: 'pointer',
                      padding: 4,
                      borderRadius: 6,
                      display: 'inline-flex',
                    }}
                  >
                    <Pencil size={12} />
                  </button>
                </div>

                {/* Label */}
                <div style={{
                  fontSize: 9,
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '.08em',
                  color: TEXT_LABEL,
                  maxWidth: '100%',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}>{kpi.label}</div>

                {/* Value */}
                <div style={{
                  fontSize: 24,
                  fontWeight: 700,
                  color: TEXT_PRIMARY,
                  fontVariantNumeric: 'tabular-nums',
                  lineHeight: 1.1,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  maxWidth: '100%',
                }}>{formatKPI(kpi.actual, kpi.format)}</div>

                {/* Footer: target + status pill */}
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, maxWidth: '100%' }}>
                  <span style={{ fontSize: 10, color: TEXT_MUTED, fontVariantNumeric: 'tabular-nums', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }}>
                    Target {formatKPI(kpi.target, kpi.format)}
                  </span>
                  <Pill tone={tone}>{status}</Pill>
                </div>

                {/* Inline editor popover */}
                {isEditing && (
                  <div
                    data-kpi-edit
                    onClick={(e) => e.stopPropagation()}
                    style={{
                      position: 'absolute',
                      inset: 0,
                      background: 'rgba(12,18,28,0.96)',
                      border: '1px solid rgba(120,170,255,0.25)',
                      borderRadius: RADIUS,
                      padding: 10,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                      zIndex: 2,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.08em', color: TEXT_LABEL }}>Edit KPI</span>
                      <button type="button" aria-label="Close editor" onClick={() => setEditingId(null)} style={{ background: 'transparent', border: 'none', color: TEXT_LABEL, cursor: 'pointer', padding: 2, display: 'inline-flex' }}>
                        <XIcon size={12} />
                      </button>
                    </div>
                    <label style={{ fontSize: 9, color: TEXT_LABEL, textTransform: 'uppercase', letterSpacing: '.08em' }}>Label</label>
                    <input value={kpi.label} onChange={e => updateKPI(kpi.id, { label: e.target.value })} placeholder="Metric label" style={inputStyle} />
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                      <div>
                        <label style={{ fontSize: 9, color: TEXT_LABEL, textTransform: 'uppercase', letterSpacing: '.08em' }}>Actual</label>
                        <input value={kpi.actual} onChange={e => updateKPI(kpi.id, { actual: e.target.value })} style={inputStyle} />
                      </div>
                      <div>
                        <label style={{ fontSize: 9, color: TEXT_LABEL, textTransform: 'uppercase', letterSpacing: '.08em' }}>Target</label>
                        <input value={kpi.target} onChange={e => updateKPI(kpi.id, { target: e.target.value })} style={inputStyle} />
                      </div>
                    </div>
                    <label style={{ fontSize: 9, color: TEXT_LABEL, textTransform: 'uppercase', letterSpacing: '.08em' }}>Format</label>
                    <select value={kpi.format} onChange={e => updateKPI(kpi.id, { format: e.target.value as KPIFormat })} style={selectStyle}>
                      <option value="currency">$ Currency</option>
                      <option value="percent">% Percent</option>
                      <option value="number"># Whole number</option>
                    </select>
                    <div style={{ marginTop: 'auto', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Btn icon={Trash2} variant="danger" ariaLabel="Remove KPI" onClick={() => { removeKPI(kpi.id); setEditingId(null); }}>Remove</Btn>
                      <Btn variant="ghost" onClick={() => setEditingId(null)}>Done</Btn>
                    </div>
                  </div>
                )}
              </div>
            );
            };
            return kpi.width && kpi.width > 1
              ? <div key={kpi.id} className="qir-resized-kpi min-w-0" style={{ gridColumn: `span ${Math.min(4, Math.max(1, kpi.width))}` }}>{renderKpi()}</div>
              : renderKpi();
          })}
        </div>
      </div>
      <KpiDrillDownDialog
        kpi={drillKpi}
        open={!!drillKpi}
        onClose={() => setDrillKpi(null)}
        period={s.period}
        quarter={s.quarter}
        month={s.month}
        reportLabel={reportLabel}
      />
      <AddKpiDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        reportPeriod={deriveReportPeriod(s)}
        onPickTemplate={(id) => addTemplateKPI(id)}
        onPickCustom={() => addCustomKPI()}
        onPickMetric={(opt) => addMetricKPI(opt)}
      />
    </Card>
  );
}

function ReportNarrativeSection({ s, set, scopeKey, save, isSaving, reportLabel, readOnly, autosaveRef }: {
  s: ReportState;
  set: ReportSetState;
  scopeKey: string;
  save?: ReportSave;
  autosaveRef?: React.MutableRefObject<ReportAutosaveControl | null>;
  isSaving?: boolean;
  reportLabel: string;
  readOnly?: boolean;
}) {
  const attachments = s.narrativeAttachments ?? [];
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [addKpiOpen, setAddKpiOpen] = useState(false);
  const editorRef = useRef<import('@tiptap/core').Editor | null>(null);

  // Debounced autosave that triggers the existing report save() so narrative
  // changes + attachments persist without a manual "Save" click.
  const waitingRef = useRef(false);
  const heldRef = useRef(false);
  const uploadingRef = useRef(false);
  const scheduleSave = React.useCallback((quiet = false) => {
    if (!save) return;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    waitingRef.current = true;
    if (heldRef.current) return; // Submit is running; release() decides.
    saveTimerRef.current = setTimeout(async () => {
      waitingRef.current = false;
      const ok = quiet ? await save(undefined, { quiet: true }) : await save();
      if (ok) setSavedAt(Date.now());
    }, 1200);
  }, [save]);
  const scheduleSaveRef = useRef(scheduleSave);
  scheduleSaveRef.current = scheduleSave;

  useEffect(() => () => { if (saveTimerRef.current) clearTimeout(saveTimerRef.current); }, []);

  useEffect(() => {
    if (!autosaveRef) return;
    autosaveRef.current = {
      isWaiting: () => waitingRef.current,
      isUploading: () => uploadingRef.current,
      hold: () => {
        heldRef.current = true;
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      },
      release: (discard) => {
        heldRef.current = false;
        if (discard) waitingRef.current = false;
        else if (waitingRef.current) scheduleSaveRef.current(true);
      },
    };
    return () => { autosaveRef.current = null; };
  }, [autosaveRef]);

  /** Insert a KPI as an inline `kpiEmbed` node at the current caret. */
  const insertKpiNode = React.useCallback((attrs: {
    id: string; label: string; format: KPIFormat; actual: string; target: string;
    metricSourceId?: string | null; sourceSurface?: string | null;
    periodStart?: string | null; periodEnd?: string | null; periodLabel?: string | null;
  }) => {
    const ed = editorRef.current;
    if (!ed) return;
    ed.chain().focus().insertContent({
      type: 'kpiEmbed',
      attrs,
    }).run();
    scheduleSave();
  }, [scheduleSave]);

  return (
    <Card className="glass-module">
      <div style={{ padding: '16px 18px' }}>
        <SectionTitle prominent>Narrative / Executive Summary</SectionTitle>
        <InsightsNarrativeEditor
          value={s.narrative}
          attachments={attachments}
          scopeKey={scopeKey}
          isSaving={isSaving}
          savedAt={savedAt}
          chromeless
          readOnly={readOnly}
          onEditorReady={(ed) => { editorRef.current = ed; }}
          onUploadingChange={(uploading) => { uploadingRef.current = uploading; }}
          onRequestInsertKpi={() => setAddKpiOpen(true)}
          onChange={(html) => {
            set(prev => ({ ...prev, narrative: html }));
            scheduleSave();
          }}
          onAttachmentsChange={(next) => {
            set(prev => ({ ...prev, narrativeAttachments: next }));
            scheduleSave();
          }}
        />
        <div id="qir-section-whats-working" style={{ marginTop: 20 }}>
          <WhatWorkingSections
            subsection
            reportKey={`qir:${scopeKey}`}
            periodLabel={s.period === 'monthly' ? s.month : s.quarter}
          />
        </div>
        <AddKpiDialog
          open={addKpiOpen}
          onClose={() => setAddKpiOpen(false)}
          reportPeriod={deriveReportPeriod(s)}
          onPickTemplate={(id) => {
            const tpl = getKpiTemplate(id);
            insertKpiNode({
              id: uid(),
              label: tpl?.defaultTitle ?? 'KPI',
              format: 'number',
              actual: '0',
              target: '0',
            });
          }}
          onPickCustom={() => {
            insertKpiNode({
              id: uid(),
              label: 'New KPI',
              format: 'number',
              actual: '0',
              target: '0',
            });
          }}
          onPickMetric={(opt) => {
            let fmt: KPIFormat = opt.format === 'percentage' ? 'percent' : opt.format;
            if (opt.metricSourceId === 'finserv-avg-revenue-per-client') fmt = 'currency';
            const reportPeriod = deriveReportPeriod(s);
            insertKpiNode({
              id: uid(),
              label: opt.label,
              format: fmt,
              actual: '0',
              target: '',
              metricSourceId: opt.metricSourceId ?? null,
              sourceSurface: opt.source,
              periodStart: reportPeriod?.start ?? null,
              periodEnd: reportPeriod?.end ?? null,
              periodLabel: reportPeriod?.label ?? null,
            });
          }}
          onPickDashboardWidget={(widgetId) => {
            const ed = editorRef.current;
            if (!ed) return;
            ed.chain().focus().insertContent({
              type: 'dashboardWidgetEmbed',
              attrs: { widgetId, width: 'full' },
            }).run();
            scheduleSave();
          }}
        />
      </div>
    </Card>
  );
}

function ReportGoalsSection({ s, set, ownerName }: { s: ReportState; set: ReportSetState; ownerName?: string }) {
  const { goals: asanaGoals, loading, error, lastSyncedAt, configured, refresh, fetchSubgoals } = useAsanaGoals();
  // Per-parent-goal subgoal cache + expand state.
  const [expandedGoals, setExpandedGoals] = useState<Record<string, boolean>>({});
  const [subgoalsByParent, setSubgoalsByParent] = useState<Record<string, AsanaGoalRow[]>>({});
  const [subgoalsLoading, setSubgoalsLoading] = useState<Record<string, boolean>>({});
  const toggleGoalExpand = async (goalId: string) => {
    const next = !expandedGoals[goalId];
    setExpandedGoals(prev => ({ ...prev, [goalId]: next }));
    if (next && subgoalsByParent[goalId] === undefined && !subgoalsLoading[goalId]) {
      setSubgoalsLoading(prev => ({ ...prev, [goalId]: true }));
      try {
        const rows = await fetchSubgoals(goalId);
        setSubgoalsByParent(prev => ({ ...prev, [goalId]: rows }));
      } finally {
        setSubgoalsLoading(prev => ({ ...prev, [goalId]: false }));
      }
    }
  };
  const prefs = useAsanaGoalFilterPrefs();
  const insightsTf = useInsightsTimeframeOptional();
  const reportingPeriod = insightsTf?.reportingPeriod ?? null;

  // Derive the active reporting year from the shared header selector first,
  // falling back to the local report state (quarter/month) if the header
  // context is unavailable.
  const activeYear = useMemo<number | null>(() => {
    if (reportingPeriod) {
      const m = /(\d{4})/.exec(reportingPeriod.period || '') || /(\d{4})/.exec(reportingPeriod.label || '');
      if (m) return parseInt(m[1], 10);
    }
    const fromQuarter = /(\d{4})/.exec(s.quarter || '');
    if (fromQuarter) return parseInt(fromQuarter[1], 10);
    const fromMonth = /(\d{4})/.exec(s.month || '');
    if (fromMonth) return parseInt(fromMonth[1], 10);
    return null;
  }, [reportingPeriod, s.quarter, s.month]);

  // When server prefs finish loading, hydrate the per-report state once so
  // downstream code (and persisted localStorage snapshot) stays in sync.
  const hydratedRef = useRef(false);
  useEffect(() => {
    if (!prefs.isLoaded || hydratedRef.current) return;
    hydratedRef.current = true;
    set(prev => ({
      ...prev,
      asanaGoalFilters: prefs.filters,
      asanaGoalOverride: prefs.override,
      asanaGoalExactMatch: prefs.exactMatch,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs.isLoaded]);

  const preparedBy = ownerName || s.authors[0] || 'James Turner';
  const normalize = (v: string) => v.trim().toLowerCase().replace(/\s+/g, ' ');
  const preparedByKey = normalize(preparedBy);

  const templates = (prefs.isLoaded ? prefs.filters : (s.asanaGoalFilters || DEFAULT_ASANA_GOAL_FILTERS));
  const derived = useMemo(() => deriveAsanaGoalPeriod(s, templates), [s, templates]);
  const activeOverride = prefs.isLoaded ? prefs.override : s.asanaGoalOverride;
  const activeExactMatch = prefs.isLoaded ? prefs.exactMatch : !!s.asanaGoalExactMatch;
  const activeQuarterLabel = activeOverride?.quarterLabel ?? derived.quarterLabel;
  const activeHalfLabel = activeOverride?.halfLabel ?? derived.halfLabel;

  // Reset manual override whenever the underlying period changes.
  useEffect(() => {
    if (activeOverride) {
      set(prev => ({ ...prev, asanaGoalOverride: null }));
      if (prefs.isLoaded) void prefs.save({ override: null });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.period, s.quarter, s.month]);

  /**
   * Normalize a time period label for exact comparison:
   * - lowercased + trimmed + collapsed whitespace
   * - "FY24" / "FY 24" / "FY 2024" / "FY2024" / "fy '24" → "fy<4-digit-year>"
   * - bare 2-digit year tokens after Q1–Q4 / H1–H2 are expanded ("q2 24" → "q2 2024")
   */
  const normalizePeriodLabel = (raw: string): string => {
    let s = raw.toLowerCase().replace(/\s+/g, ' ').trim();
    // FY normalization (handles "fy24", "fy 24", "fy '24", "fy 2024")
    s = s.replace(/fy\s*'?\s*(\d{2,4})/g, (_m, y) => {
      const n = String(y).length === 2 ? `20${y}` : String(y);
      return `fy${n}`;
    });
    // Bare year after Q/H token: "q2 24" → "q2 2024"
    s = s.replace(/\b([qh][1-4])\s+'?(\d{2})\b/g, (_m, p, y) => `${p} 20${y}`);
    return s.trim();
  };

  type ParsedPeriodInfo = {
    raw: string | null;
    normalized: string;
    quarter: QKey | null;
    half: HKey | null;
    year: number | null;
    month: number | null;
    source: 'time_period' | 'due' | 'none';
  };

  const quarterToHalf = (quarter: QKey | null): HKey | null => {
    if (quarter === 'Q1' || quarter === 'Q2') return 'H1';
    if (quarter === 'Q3' || quarter === 'Q4') return 'H2';
    return null;
  };

  const parsePeriodInfo = (raw: string | null, due?: string | null): ParsedPeriodInfo => {
    const safeRaw = (raw || '').trim();
    const rawLower = safeRaw.toLowerCase();
    const normalized = normalizePeriodLabel(safeRaw);

    let quarter = ((/\b(q[1-4])\b/i.exec(rawLower)?.[1] || null)?.toUpperCase() as QKey | null);
    let half = ((/\b(h[12])\b/i.exec(rawLower)?.[1] || null)?.toUpperCase() as HKey | null);
    const monthMatch = MONTH_NAMES_FULL.findIndex((name) => rawLower.includes(name));
    let month = monthMatch >= 0 ? monthMatch : null;

    let year: number | null = null;
    const fy = /fy\s*'?\s*(\d{2,4})/i.exec(safeRaw);
    if (fy) {
      year = fy[1].length === 2 ? 2000 + parseInt(fy[1], 10) : parseInt(fy[1], 10);
    }
    if (year == null) {
      const fullYear = /\b(20\d{2})\b/.exec(safeRaw);
      if (fullYear) year = parseInt(fullYear[1], 10);
    }
    if (year == null) {
      const shortYear = /\b(?:q[1-4]|h[12])\s+'?(\d{2})\b/i.exec(safeRaw);
      if (shortYear) year = 2000 + parseInt(shortYear[1], 10);
    }

    if (!half && quarter) half = quarterToHalf(quarter);
    if (!quarter && month != null) quarter = (`Q${Math.floor(month / 3) + 1}` as QKey);
    if (!half && month != null) half = month < 6 ? 'H1' : 'H2';

    if (due) {
      const dueDate = new Date(due);
      if (!Number.isNaN(dueDate.getTime())) {
        if (year == null) year = dueDate.getFullYear();
        if (month == null) month = dueDate.getMonth();
        if (!quarter) quarter = (`Q${Math.floor(dueDate.getMonth() / 3) + 1}` as QKey);
        if (!half) half = dueDate.getMonth() < 6 ? 'H1' : 'H2';
      }
    }

    return {
      raw: safeRaw || null,
      normalized,
      quarter,
      half,
      year,
      month,
      source: safeRaw ? 'time_period' : (due ? 'due' : 'none'),
    };
  };

  // Extract a year from a goal's time period (e.g. "Q2 FY26", "Q2 2026",
  // "H1 FY2026"), falling back to the goal's due date year when the time
  // period string lacks a year token. Returns null when nothing reliable is
  // available so we can safely exclude the goal.
  const goalYear = (g: AsanaGoalRow): number | null => {
    const tp = (g.timePeriod || '').trim();
    if (tp) {
      const fy = /fy\s*'?\s*(\d{2,4})/i.exec(tp);
      if (fy) {
        const n = fy[1].length === 2 ? 2000 + parseInt(fy[1], 10) : parseInt(fy[1], 10);
        return n;
      }
      const yr = /\b(20\d{2})\b/.exec(tp);
      if (yr) return parseInt(yr[1], 10);
      const yr2 = /\b([qh][1-4])\s+'?(\d{2})\b/i.exec(tp);
      if (yr2) return 2000 + parseInt(yr2[2], 10);
    }
    if (g.due) {
      const m = /^(\d{4})/.exec(g.due);
      if (m) return parseInt(m[1], 10);
    }
    return null;
  };

  const ownerGoals = useMemo(
    () => asanaGoals.filter(g => {
      if (!g.owner || normalize(g.owner) !== preparedByKey) return false;
      if (activeYear == null) return true;
      const y = goalYear(g);
      return y === activeYear;
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [asanaGoals, preparedByKey, activeYear]
  );
  const MONTH_NAMES_FULL = ['january','february','march','april','may','june','july','august','september','october','november','december'];
  const targetQuarterPeriod = useMemo(() => parsePeriodInfo(activeQuarterLabel), [activeQuarterLabel]);
  const targetHalfPeriod = useMemo(() => parsePeriodInfo(activeHalfLabel), [activeHalfLabel]);
  const exactQuarter = normalizePeriodLabel(activeQuarterLabel);
  const exactHalf = normalizePeriodLabel(activeHalfLabel);
  const substringQuarter = activeQuarterLabel.trim().toLowerCase();
  const substringHalf = activeHalfLabel.trim().toLowerCase();

  const evaluateGoalPeriod = (g: AsanaGoalRow) => {
    const parsed = parsePeriodInfo(g.timePeriod, g.due || null);
    const exact = !!parsed.normalized && ((!!exactQuarter && parsed.normalized === exactQuarter) || (!!exactHalf && parsed.normalized === exactHalf));
    const substring = !!parsed.normalized && ((!!substringQuarter && parsed.normalized.includes(substringQuarter)) || (!!substringHalf && parsed.normalized.includes(substringHalf)));
    const quarterTokenMatch = !!parsed.quarter && !!targetQuarterPeriod.quarter && parsed.quarter === targetQuarterPeriod.quarter && (parsed.year == null || targetQuarterPeriod.year == null || parsed.year === targetQuarterPeriod.year);
    const halfTokenMatch = !!parsed.half && !!targetHalfPeriod.half && parsed.half === targetHalfPeriod.half && (parsed.year == null || targetHalfPeriod.year == null || parsed.year === targetHalfPeriod.year);
    const modeMatch = activeExactMatch ? exact : substring;
    const matches = quarterTokenMatch || halfTokenMatch || modeMatch;

    let reason = 'Excluded: no matching Asana period found';
    if (quarterTokenMatch) {
      reason = `Included: matched quarter ${parsed.quarter}${parsed.year ? ` ${parsed.year}` : ''}`;
    } else if (halfTokenMatch) {
      reason = `Included: matched half ${parsed.half}${parsed.year ? ` ${parsed.year}` : ''}`;
    } else if (modeMatch) {
      reason = `Included: ${activeExactMatch ? 'exact' : 'substring'} label match`;
    } else if (!parsed.raw && !g.due) {
      reason = 'Excluded: missing Asana time period and due date';
    } else if (parsed.year != null && activeYear != null && parsed.year !== activeYear) {
      reason = `Excluded: year ${parsed.year} does not match ${activeYear}`;
    } else if (parsed.quarter && targetQuarterPeriod.quarter && parsed.quarter !== targetQuarterPeriod.quarter && parsed.half && targetHalfPeriod.half && parsed.half !== targetHalfPeriod.half) {
      reason = `Excluded: period ${parsed.quarter}/${parsed.half} does not match ${targetQuarterPeriod.quarter}/${targetHalfPeriod.half}`;
    } else if (parsed.raw) {
      reason = `Excluded: raw period \"${parsed.raw}\" did not match ${activeQuarterLabel} or ${activeHalfLabel}`;
    }

    return {
      parsed,
      matches,
      exact,
      substring,
      quarterTokenMatch,
      halfTokenMatch,
      reason,
    };
  };

  const goalEvaluations = useMemo(
    () => ownerGoals.map((goal) => ({ goal, evaluation: evaluateGoalPeriod(goal) })),
    [ownerGoals, activeExactMatch, exactQuarter, exactHalf, substringQuarter, substringHalf, targetQuarterPeriod, targetHalfPeriod]
  );

  const visibleGoals = useMemo(
    () => goalEvaluations.filter(({ evaluation }) => evaluation.matches).map(({ goal }) => goal),
    [goalEvaluations]
  );

  // Sort + group controls for Goals.
  const goalStatusRank: Record<string, number> = { 'Off Track': 0, 'Behind': 0, 'At Risk': 1, 'On Track': 2, 'Achieved': 3 };
  const goalColumns: SortGroupColumn<AsanaGoalRow>[] = [
    { id: 'title', label: 'Title', accessor: g => g.title?.toLowerCase() || '', sortable: true },
    { id: 'owner', label: 'Owner', accessor: g => g.owner || '', sortable: true, groupable: true },
    { id: 'status', label: 'Status', accessor: g => goalStatusRank[g.status] ?? 99, sortable: true },
    { id: 'statusGroup', label: 'Status', accessor: g => g.status || '—', groupable: true },
    { id: 'period', label: 'Time Period', accessor: g => g.timePeriod || '', sortable: true, groupable: true },
    { id: 'source', label: 'Source', accessor: g => 'Asana', sortable: true, groupable: true },
  ];
  const goalsSG = useSortGroup<AsanaGoalRow>({
    rows: visibleGoals,
    columns: goalColumns,
    defaultSortBy: 'period',
    defaultSortDir: 'asc',
    defaultGroupBy: 'statusGroup',
  });

  // Drilldown state — opens a right-side drawer with filtered goal records.
  const [goalsDrill, setGoalsDrill] = useState<DrilldownContext | null>(null);
  const goalsDrillRows = useMemo<AsanaGoalRow[]>(() => {
    if (!goalsDrill) return [];
    if (goalsDrill.sourceId.startsWith('goal:')) {
      const id = goalsDrill.sourceId.slice('goal:'.length);
      return visibleGoals.filter(g => g.id === id);
    }
    if (goalsDrill.sourceId.startsWith('goals:status:')) {
      const status = goalsDrill.sourceId.slice('goals:status:'.length);
      return visibleGoals.filter(g => g.status === status);
    }
    if (goalsDrill.sourceId === 'goals:all') return visibleGoals;
    return [];
  }, [goalsDrill, visibleGoals]);
  const goalsDrillColumns: DrilldownColumn<AsanaGoalRow>[] = [
    { key: 'title', label: 'Goal', render: (g) => g.title },
    { key: 'owner', label: 'Owner', width: 140, render: (g) => g.owner || '—' },
    { key: 'status', label: 'Status', width: 110, render: (g) => <Pill tone={statusTone(g.status)}>{g.status}</Pill> },
    { key: 'period', label: 'Period', width: 100, render: (g) => g.timePeriod || '—' },
    { key: 'progress', label: 'Progress', width: 100, align: 'right', render: (g) => g.progressDisplay || (g.progressPercent != null ? `${Math.round(g.progressPercent)}%` : '—') },
  ];

  // Preview counts for both modes — used in the filter editor next to the toggle.
  const matchPreview = useMemo(() => {
    const tokenMatches = goalEvaluations.filter(({ evaluation }) => evaluation.quarterTokenMatch || evaluation.halfTokenMatch).map(({ goal }) => goal);
    const exactMatches = goalEvaluations.filter(({ evaluation }) => evaluation.exact).map(({ goal }) => goal);
    const substringMatches = goalEvaluations.filter(({ evaluation }) => evaluation.substring).map(({ goal }) => goal);
    return { token: tokenMatches, exact: exactMatches, substring: substringMatches };
  }, [goalEvaluations]);

  const debugSamples = useMemo(() => {
    const excluded = goalEvaluations.filter(({ evaluation }) => !evaluation.matches);
    const included = goalEvaluations.filter(({ evaluation }) => evaluation.matches);
    return [...excluded.slice(0, 6), ...included.slice(0, 2)].slice(0, 8);
  }, [goalEvaluations]);

  // Persist editor open/closed state in localStorage so it survives reloads.
  const editorOpenStorageKey = 'asanaGoalFilterEditorOpen:v1';
  const [filterEditorOpen, setFilterEditorOpenRaw] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem(editorOpenStorageKey) === '1';
    } catch {
      return false;
    }
  });
  const setFilterEditorOpen: React.Dispatch<React.SetStateAction<boolean>> = (value) => {
    setFilterEditorOpenRaw(prev => {
      const next = typeof value === 'function' ? (value as (p: boolean) => boolean)(prev) : value;
      if (typeof window !== 'undefined') {
        try { window.localStorage.setItem(editorOpenStorageKey, next ? '1' : '0'); } catch { /* ignore */ }
      }
      return next;
    });
  };

  const thStyle: React.CSSProperties = { textAlign: 'left', fontSize: 9, fontWeight: 700, color: 'rgba(140,175,200,0.5)', letterSpacing: '.08em', textTransform: 'uppercase', padding: '8px 10px', borderBottom: '1px solid rgba(255,255,255,0.06)' };
  const tdStyle: React.CSSProperties = { padding: '8px 10px', fontSize: 12, color: TEXT_PRIMARY, verticalAlign: 'middle', borderBottom: '1px solid rgba(255,255,255,0.04)' };

  const formatSyncedAt = (iso: string | null): string => {
    if (!iso) return '';
    const d = new Date(iso);
    const diffMs = Date.now() - d.getTime();
    const mins = Math.round(diffMs / 60000);
    if (mins < 1) return 'Just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.round(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return d.toLocaleDateString();
  };

  const headerRight = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      {lastSyncedAt && (
        <span style={{ fontSize: 10, color: TEXT_LABEL, letterSpacing: '.04em' }}>
          Synced {formatSyncedAt(lastSyncedAt)}
        </span>
      )}
      <Btn icon={SlidersHorizontal} variant="ghost" onClick={() => setFilterEditorOpen(o => !o)}>
        Filters
      </Btn>
      <Btn icon={RefreshCw} variant="ghost" onClick={() => { void refresh(); }}>
        {loading ? 'Syncing…' : 'Sync'}
      </Btn>
    </div>
  );

  const renderEmpty = () => (
    <div style={{
      padding: '28px 18px',
      textAlign: 'center',
      color: TEXT_MUTED,
      fontSize: 12,
      border: '1px dashed rgba(120,170,255,0.18)',
      borderRadius: RADIUS,
      background: 'rgba(255,255,255,0.02)',
    }}>
      <div style={{ fontWeight: 600, color: TEXT_PRIMARY, marginBottom: 4 }}>No Asana Goals synced</div>
      <div style={{ marginBottom: 10 }}>
        {configured
          ? 'No Goals were returned from your connected Asana workspace.'
          : 'Connect Asana to sync goals into this report.'}
      </div>
      <Btn icon={Link2} variant="ghost" onClick={() => window.open('/integrations', '_blank')}>
        {configured ? 'Manage Asana' : 'Connect Asana'}
      </Btn>
    </div>
  );

  const renderError = () => (
    <div style={{
      padding: '10px 12px',
      fontSize: 11,
      color: '#f08585',
      background: 'rgba(220,80,80,0.08)',
      border: '1px solid rgba(220,80,80,0.2)',
      borderRadius: 8,
      marginBottom: 10,
    }}>
      Asana sync error: {error}
    </div>
  );

  const renderSkeleton = () => (
    <div style={{ display: 'grid', gap: 8 }}>
      {[0, 1, 2, 3].map(i => (
        <div key={i} style={{
          height: 36,
          borderRadius: 8,
          background: 'linear-gradient(90deg, rgba(255,255,255,0.03), rgba(255,255,255,0.06), rgba(255,255,255,0.03))',
          backgroundSize: '200% 100%',
          animation: 'pulse 1.4s ease-in-out infinite',
        }} />
      ))}
    </div>
  );

  const showSkeleton = loading && asanaGoals.length === 0;
  const showEmpty = !showSkeleton && !error && asanaGoals.length === 0;
  const showFilteredEmpty = !showSkeleton && !showEmpty && !error && visibleGoals.length === 0;

  const renderFilteredEmpty = () => (
    <div style={{
      padding: '24px 18px',
      textAlign: 'center',
      color: TEXT_MUTED,
      fontSize: 12,
      border: '1px dashed rgba(120,170,255,0.18)',
      borderRadius: RADIUS,
      background: 'rgba(255,255,255,0.02)',
    }}>
      <div style={{ fontWeight: 600, color: TEXT_PRIMARY }}>
        No Asana goals owned by {preparedBy} for the current selection
      </div>
    </div>
  );

  const updateTemplate = (kind: 'quarters' | 'halves', key: string, val: string) => {
    const base = templates;
    const nextSection = { ...base[kind], [key]: val } as Record<string, string>;
    const nextFilters = { ...base, [kind]: nextSection } as AsanaGoalFilterTemplates;
    set(prev => ({ ...prev, asanaGoalFilters: nextFilters }));
    void prefs.save({ filters: nextFilters });
  };

  const renderFilterEditor = () => {
    const inp: React.CSSProperties = { ...inputStyle, width: '100%' };
    const lbl: React.CSSProperties = { fontSize: 10, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: TEXT_LABEL, marginBottom: 4 };
    const warnInp: React.CSSProperties = { ...inp, borderColor: 'rgba(255,140,140,0.55)', boxShadow: '0 0 0 1px rgba(255,140,140,0.25) inset' };
    const warnText: React.CSSProperties = { fontSize: 10, color: '#ff9b9b', marginTop: 4 };
    const isBlank = (v: string | undefined) => !v || !v.trim();
    const blankQs = (['Q1','Q2','Q3','Q4'] as QKey[]).filter(q => isBlank(templates.quarters[q]));
    const blankHs = (['H1','H2'] as HKey[]).filter(h => isBlank(templates.halves[h]));
    const hasBlanks = blankQs.length > 0 || blankHs.length > 0;
    return (
      <div style={{
        marginBottom: 12,
        padding: 12,
        borderRadius: RADIUS,
        border: '1px solid rgba(120,170,255,0.18)',
        background: 'rgba(255,255,255,0.02)',
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: TEXT_PRIMARY }}>Asana Goals filter mapping</div>
          <div style={{ fontSize: 10, color: TEXT_MUTED }}>
            Use <code style={{ color: '#7cc8f0' }}>{'{year}'}</code> to template the year. Matches Asana <em>time period</em> by substring.
          </div>
        </div>
        {/* Live preview for currently selected period */}
        <div style={{
          marginBottom: 10,
          padding: '8px 10px',
          borderRadius: 8,
          border: '1px solid rgba(120,170,255,0.18)',
          background: 'rgba(120,170,255,0.06)',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 8,
          fontSize: 11,
          color: TEXT_PRIMARY,
        }}>
          <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: TEXT_LABEL }}>
            Preview ({s.period === 'monthly' ? s.month : s.quarter})
          </span>
          <span style={{ color: TEXT_MUTED }}>Quarter →</span>
          <code style={{ color: activeQuarterLabel ? '#7cc8f0' : '#ff9b9b' }}>
            {activeQuarterLabel || '(blank)'}
          </code>
          <span style={{ color: TEXT_MUTED }}>· Half →</span>
          <code style={{ color: activeHalfLabel ? '#7cc8f0' : '#ff9b9b' }}>
            {activeHalfLabel || '(blank)'}
          </code>
          <span style={{ marginLeft: 'auto', color: TEXT_MUTED, fontSize: 10 }}>
            Mode: {activeExactMatch ? 'exact' : 'substring'}
          </span>
        </div>
        {hasBlanks && (
          <div style={{
            marginBottom: 10,
            padding: '6px 10px',
            borderRadius: 8,
            border: '1px solid rgba(255,140,140,0.35)',
            background: 'rgba(255,140,140,0.08)',
            fontSize: 11,
            color: '#ffb3b3',
          }}>
            ⚠ Blank template{(blankQs.length + blankHs.length) > 1 ? 's' : ''}:{' '}
            {[...blankQs, ...blankHs].join(', ')} — goals for these periods will not match.
          </div>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginBottom: 10 }}>
          {(['Q1','Q2','Q3','Q4'] as QKey[]).map(q => (
            <div key={q}>
              <div style={lbl}>{q}</div>
              <input
                value={templates.quarters[q]}
                onChange={e => updateTemplate('quarters', q, e.target.value)}
                style={isBlank(templates.quarters[q]) ? warnInp : inp}
              />
              {isBlank(templates.quarters[q]) && (
                <div style={warnText}>Required — leaving blank disables matching for {q}.</div>
              )}
            </div>
          ))}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8, marginBottom: 10 }}>
          {(['H1','H2'] as HKey[]).map(h => (
            <div key={h}>
              <div style={lbl}>{h}</div>
              <input
                value={templates.halves[h]}
                onChange={e => updateTemplate('halves', h, e.target.value)}
                style={isBlank(templates.halves[h]) ? warnInp : inp}
              />
              {isBlank(templates.halves[h]) && (
                <div style={warnText}>Required — leaving blank disables matching for {h}.</div>
              )}
            </div>
          ))}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
              <div style={lbl}>Override quarter (this report)</div>
              {activeOverride?.quarterLabel ? (
                <button
                  type="button"
                  onClick={() => {
                    const next = { ...(activeOverride || {}) };
                    delete (next as any).quarterLabel;
                    const nextOverride = (next.halfLabel ? next : null) as typeof activeOverride;
                    set(prev => ({ ...prev, asanaGoalOverride: nextOverride }));
                    void prefs.save({ override: nextOverride });
                  }}
                  style={{ background: 'transparent', border: 'none', color: '#7cc8f0', fontSize: 10, cursor: 'pointer', padding: 0 }}
                  title={`Use derived: ${derived.quarterLabel}`}
                >
                  Use derived
                </button>
              ) : (
                <span style={{ fontSize: 10, color: TEXT_MUTED }}>Using derived</span>
              )}
            </div>
            <input
              placeholder={derived.quarterLabel}
              value={activeOverride?.quarterLabel ?? ''}
              onChange={e => {
                const raw = e.target.value;
                const trimmed = raw.trim();
                // Block clearing when the derived fallback is also blank — this would
                // leave the report with no quarter label at all. Show inline warning
                // and skip persistence instead of silently saving an empty override.
                if (!trimmed && !derived.quarterLabel.trim()) {
                  // Preserve any prior value rather than clearing it.
                  return;
                }
                const nextOverride = { ...(activeOverride || {}), quarterLabel: trimmed || undefined };
                set(prev => ({ ...prev, asanaGoalOverride: nextOverride }));
                void prefs.save({ override: nextOverride });
              }}
              style={inp}
              aria-invalid={!derived.quarterLabel.trim() && !(activeOverride?.quarterLabel ?? '').trim()}
            />
            {!derived.quarterLabel.trim() && !(activeOverride?.quarterLabel ?? '').trim() && (
              <div style={{ marginTop: 4, fontSize: 10, color: '#f0a96a', lineHeight: 1.35 }}>
                Cannot leave blank — the derived quarter label is empty for this period.
                Enter a value (e.g. <code style={{ color: '#f0a96a' }}>Q1 2026</code>) or fix the Q-mapping above.
              </div>
            )}
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
              <div style={lbl}>Override half (this report)</div>
              {activeOverride?.halfLabel ? (
                <button
                  type="button"
                  onClick={() => {
                    const next = { ...(activeOverride || {}) };
                    delete (next as any).halfLabel;
                    const nextOverride = (next.quarterLabel ? next : null) as typeof activeOverride;
                    set(prev => ({ ...prev, asanaGoalOverride: nextOverride }));
                    void prefs.save({ override: nextOverride });
                  }}
                  style={{ background: 'transparent', border: 'none', color: '#7cc8f0', fontSize: 10, cursor: 'pointer', padding: 0 }}
                  title={`Use derived: ${derived.halfLabel}`}
                >
                  Use derived
                </button>
              ) : (
                <span style={{ fontSize: 10, color: TEXT_MUTED }}>Using derived</span>
              )}
            </div>
            <input
              placeholder={derived.halfLabel}
              value={activeOverride?.halfLabel ?? ''}
              onChange={e => {
                const raw = e.target.value;
                const trimmed = raw.trim();
                if (!trimmed && !derived.halfLabel.trim()) {
                  return;
                }
                const nextOverride = { ...(activeOverride || {}), halfLabel: trimmed || undefined };
                set(prev => ({ ...prev, asanaGoalOverride: nextOverride }));
                void prefs.save({ override: nextOverride });
              }}
              style={inp}
              aria-invalid={!derived.halfLabel.trim() && !(activeOverride?.halfLabel ?? '').trim()}
            />
            {!derived.halfLabel.trim() && !(activeOverride?.halfLabel ?? '').trim() && (
              <div style={{ marginTop: 4, fontSize: 10, color: '#f0a96a', lineHeight: 1.35 }}>
                Cannot leave blank — the derived half label is empty for this period.
                Enter a value (e.g. <code style={{ color: '#f0a96a' }}>H1 2026</code>) or fix the H-mapping above.
              </div>
            )}
          </div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginRight: 'auto', fontSize: 11, color: TEXT_PRIMARY, cursor: 'pointer', userSelect: 'none' }}>
            <input
              type="checkbox"
              checked={activeExactMatch}
              onChange={e => {
                const next = e.target.checked;
                set(prev => ({ ...prev, asanaGoalExactMatch: next }));
                void prefs.save({ exactMatch: next });
              }}
              style={{ accentColor: '#5ba3d0' }}
            />
            Exact match (case-insensitive)
            <span style={{ fontSize: 10, color: TEXT_MUTED }}>
              — when off, matches by substring so different FY formats still match
            </span>
          </label>
          <Btn variant="ghost" onClick={() => {
            set(prev => ({ ...prev, asanaGoalFilters: DEFAULT_ASANA_GOAL_FILTERS, asanaGoalOverride: null }));
            void prefs.reset();
          }}>
            Reset mapping
          </Btn>
          <Btn
            variant="ghost"
            onClick={() => {
              const current = templates;
              const filled: AsanaGoalFilterTemplates = {
                quarters: {
                  Q1: current.quarters.Q1?.trim() || DEFAULT_ASANA_GOAL_FILTERS.quarters.Q1,
                  Q2: current.quarters.Q2?.trim() || DEFAULT_ASANA_GOAL_FILTERS.quarters.Q2,
                  Q3: current.quarters.Q3?.trim() || DEFAULT_ASANA_GOAL_FILTERS.quarters.Q3,
                  Q4: current.quarters.Q4?.trim() || DEFAULT_ASANA_GOAL_FILTERS.quarters.Q4,
                },
                halves: {
                  H1: current.halves.H1?.trim() || DEFAULT_ASANA_GOAL_FILTERS.halves.H1,
                  H2: current.halves.H2?.trim() || DEFAULT_ASANA_GOAL_FILTERS.halves.H2,
                },
              };
              set(prev => ({ ...prev, asanaGoalFilters: filled }));
              void prefs.save({ filters: filled });
            }}
            ariaLabel="Fill blank Q1-Q4 and H1-H2 fields with default Asana label patterns"
          >
            Auto-fill defaults
          </Btn>
          <Btn variant="ghost" onClick={() => setFilterEditorOpen(false)}>Done</Btn>
        </div>
        {/* Live match preview — reflects toggle in real time */}
        <div style={{
          marginTop: 10,
          padding: '8px 10px',
          borderRadius: 8,
          border: '1px solid rgba(120,170,255,0.18)',
          background: 'rgba(255,255,255,0.02)',
          fontSize: 11,
          color: TEXT_PRIMARY,
        }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 6 }}>
            <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: TEXT_LABEL }}>
              Match preview
            </span>
            <span style={{ color: TEXT_MUTED, fontSize: 10 }}>for {preparedBy}</span>
            <span style={{ marginLeft: 'auto', fontSize: 10, color: TEXT_MUTED }}>
              <span style={{ color: visibleGoals.length > 0 ? '#7cc8f0' : TEXT_MUTED, fontWeight: visibleGoals.length > 0 ? 700 : 400 }}>
                Token: {matchPreview.token.length}
              </span>
              {' · '}
              <span style={{ color: activeExactMatch ? '#7cc8f0' : TEXT_MUTED, fontWeight: activeExactMatch ? 700 : 400 }}>
                Exact: {matchPreview.exact.length}
              </span>
              {' · '}
              <span style={{ color: !activeExactMatch ? '#7cc8f0' : TEXT_MUTED, fontWeight: !activeExactMatch ? 700 : 400 }}>
                Substring: {matchPreview.substring.length}
              </span>
              {' · of '}{ownerGoals.length} owner goals
            </span>
          </div>
          {visibleGoals.length === 0 ? (
            <div style={{ color: '#ff9b9b', fontSize: 11 }}>
              No goals match in <strong>{activeExactMatch ? 'exact' : 'substring'}</strong> mode.
              {matchPreview.token.length > 0 && (
                <> Token matching found {matchPreview.token.length} likely Asana period match{matchPreview.token.length === 1 ? '' : 'es'}.</>
              )}
              {!activeExactMatch && matchPreview.exact.length > 0 && (
                <> Try enabling exact match — {matchPreview.exact.length} would match.</>
              )}
              {activeExactMatch && matchPreview.substring.length > 0 && (
                <> Try disabling exact match — {matchPreview.substring.length} would match.</>
              )}
            </div>
          ) : (
            <ul style={{ margin: 0, paddingLeft: 16, display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 120, overflowY: 'auto' }}>
              {visibleGoals.slice(0, 8).map(g => (
                <li key={g.id} style={{ fontSize: 11, color: TEXT_PRIMARY }}>
                  <span>{g.title}</span>
                  {g.timePeriod && (
                    <span style={{ color: TEXT_MUTED }}> — <code style={{ color: '#7cc8f0' }}>{g.timePeriod}</code></span>
                  )}
                </li>
              ))}
              {visibleGoals.length > 8 && (
                <li style={{ fontSize: 10, color: TEXT_MUTED, listStyle: 'none', marginLeft: -16 }}>
                  …and {visibleGoals.length - 8} more
                </li>
              )}
            </ul>
          )}
          <div style={{ marginTop: 10, borderTop: '1px solid rgba(255,255,255,0.06)', paddingTop: 10 }}>
            <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: TEXT_LABEL, marginBottom: 6 }}>
              Goal filter debug sample
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    <th style={thStyle}>Goal</th>
                    <th style={thStyle}>Owner</th>
                    <th style={thStyle}>Raw period</th>
                    <th style={thStyle}>Normalized</th>
                    <th style={thStyle}>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {debugSamples.map(({ goal, evaluation }) => (
                    <tr key={`goal-debug-${goal.id}`}>
                      <td style={tdStyle}>{goal.title}</td>
                      <td style={tdStyle}>{goal.owner || '—'}</td>
                      <td style={tdStyle}>
                        <div style={{ color: TEXT_PRIMARY }}>{evaluation.parsed.raw || '—'}</div>
                        {goal.due && <div style={{ fontSize: 10, color: TEXT_MUTED }}>Due: {goal.due}</div>}
                      </td>
                      <td style={tdStyle}>
                        <div style={{ color: '#7cc8f0', fontFamily: 'monospace', fontSize: 11 }}>{evaluation.parsed.normalized || '—'}</div>
                        <div style={{ fontSize: 10, color: TEXT_MUTED }}>
                          {evaluation.parsed.quarter || '—'} · {evaluation.parsed.half || '—'} · {evaluation.parsed.year || '—'}
                        </div>
                      </td>
                      <td style={tdStyle}>
                        <div style={{ color: evaluation.matches ? '#7ed8a5' : '#ff9b9b', fontWeight: 600 }}>{evaluation.matches ? 'Included' : 'Excluded'}</div>
                        <div style={{ fontSize: 10, color: TEXT_MUTED }}>{evaluation.reason}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    );
  };

  const renderGoalRow = (goal: AsanaGoalRow, depth: number, indexLabel: string): React.ReactNode => {
    const isExpanded = !!expandedGoals[goal.id];
    const subRows = subgoalsByParent[goal.id];
    const subLoading = !!subgoalsLoading[goal.id];
    const knownCount = subRows?.length;
    const indentPx = depth * 18;
    const rowBg = depth === 0 ? undefined : `rgba(255,255,255,${0.012 + depth * 0.012})`;
    return (
      <React.Fragment key={`d${depth}-${goal.id}`}>
        <tr
          data-comment-source="goal"
          data-comment-source-id={goal.id}
          data-comment-source-label={`Goal · ${goal.title}`}
          onClick={(e) => {
            if ((e.target as HTMLElement).closest('a, button')) return;
            setGoalsDrill({
              sourceId: `goal:${goal.id}`,
              sourceLabel: `Goal · ${goal.title}`,
              selection: goal.timePeriod || undefined,
              periodLabel: activeQuarterLabel || activeHalfLabel || undefined,
              filters: [
                { label: 'Owner', value: goal.owner || preparedBy },
                { label: 'Status', value: goal.status },
              ],
            });
          }}
          style={{ cursor: 'pointer', background: rowBg }}
        >
          <td style={{ ...tdStyle, paddingRight: 0, paddingLeft: 8 + indentPx }}>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); void toggleGoalExpand(goal.id); }}
              title={isExpanded ? 'Hide subgoals' : 'Show subgoals'}
              style={{
                background: 'transparent',
                border: 'none',
                cursor: 'pointer',
                padding: 2,
                color: TEXT_LABEL,
                display: 'inline-flex',
                alignItems: 'center',
              }}
            >
              {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
          </td>
          <td style={{ ...tdStyle, color: TEXT_LABEL, fontVariantNumeric: 'tabular-nums', fontSize: depth === 0 ? undefined : 10 }}>
            {depth === 0 ? indexLabel : '↳'}
          </td>
          <td style={tdStyle}>
            {goal.url ? (
              <a
                href={goal.url}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  color: TEXT_PRIMARY,
                  textDecoration: 'none',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontWeight: depth === 0 ? 500 : 400,
                }}
                onMouseEnter={e => { (e.currentTarget as HTMLElement).style.color = '#7cc8f0'; }}
                onMouseLeave={e => { (e.currentTarget as HTMLElement).style.color = TEXT_PRIMARY; }}
              >
                {goal.title}
                <ExternalLink size={depth === 0 ? 11 : 10} style={{ opacity: 0.55 }} />
              </a>
            ) : (
              <span style={{ color: TEXT_PRIMARY }}>{goal.title}</span>
            )}
            {typeof knownCount === 'number' && knownCount > 0 && (
              <span style={{
                marginLeft: 8,
                fontSize: 10,
                padding: '1px 7px',
                borderRadius: 999,
                background: 'rgba(124,200,240,0.12)',
                color: '#7cc8f0',
                fontWeight: 600,
                verticalAlign: 'middle',
              }}>
                {knownCount} subgoal{knownCount === 1 ? '' : 's'}
              </span>
            )}
          </td>
          <td style={{ ...tdStyle, color: TEXT_PRIMARY }}>{goal.owner}</td>
          <td style={tdStyle}>
            <Pill tone={statusTone(goal.status)}>{goal.status}</Pill>
          </td>
          <td style={{ ...tdStyle, color: TEXT_PRIMARY }}>
            {goal.timePeriod || <span style={{ color: TEXT_LABEL }}>—</span>}
          </td>
        </tr>
        {isExpanded && (
          subLoading ? (
            <tr>
              <td colSpan={6} style={{ ...tdStyle, paddingLeft: 32 + indentPx, color: TEXT_MUTED, fontSize: 11 }}>
                <Loader2 size={12} className="inline-block animate-spin" style={{ marginRight: 6 }} />
                Loading subgoals…
              </td>
            </tr>
          ) : (subRows && subRows.length > 0 ? (
            subRows.map((sub) => renderGoalRow(sub, depth + 1, ''))
          ) : (
            <tr>
              <td colSpan={6} style={{ ...tdStyle, paddingLeft: 32 + indentPx, color: TEXT_MUTED, fontSize: 11, fontStyle: 'italic' }}>
                No subgoals
              </td>
            </tr>
          ))
        )}
      </React.Fragment>
    );
  };

  return (
    <Card className="glass-module">
      <div style={{ padding: '16px 18px' }}>
        <SectionTitle prominent right={headerRight}>Goals</SectionTitle>
        <div style={{ fontSize: 11, color: TEXT_MUTED, marginBottom: 10 }}>
          Filtered by: <span style={{ color: TEXT_PRIMARY, fontWeight: 600 }}>{preparedBy}</span>
          {' · '}
          <span style={{ color: TEXT_PRIMARY }}>{activeQuarterLabel || '—'}</span>
          {' · '}
          <span style={{ color: TEXT_PRIMARY }}>{activeHalfLabel || '—'}</span>
          {activeOverride && (activeOverride.quarterLabel || activeOverride.halfLabel) && (
            <span style={{ marginLeft: 8, fontSize: 9, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: '#f0a45a' }}>
              · manual override
            </span>
          )}
        </div>
        {/* Document-style summary list — quiet, read-first presentation. */}
        {showSkeleton ? (
          <div className="qir-doc-list-empty">Loading goals…</div>
        ) : showEmpty ? (
          <div className="qir-doc-list-empty">No Asana Goals synced for this period.</div>
        ) : showFilteredEmpty ? (
          <div className="qir-doc-list-empty">No goals match the active period filter.</div>
        ) : (
          <div className="qir-doc-list">
            {visibleGoals.map((g) => (
              <div key={`sum-${g.id}`} className="qir-doc-list-row">
                {g.url ? (
                  <a href={g.url} target="_blank" rel="noopener noreferrer">{g.title}</a>
                ) : (
                  <span style={{ color: TEXT_PRIMARY, fontSize: 13.5 }}>{g.title}</span>
                )}
                <span className="qir-doc-list-owner">{g.owner || '—'}</span>
                <Pill tone={statusTone(g.status)}>{g.status}</Pill>
              </div>
            ))}
          </div>
        )}
        {/* Operational chrome demoted to a disclosure. */}
        <SourceDataDisclosure label="View source data">
          {filterEditorOpen && renderFilterEditor()}
          {error && renderError()}
          {showSkeleton ? renderSkeleton() : showEmpty ? renderEmpty() : showFilteredEmpty ? renderFilteredEmpty() : (
            <div style={{ overflowX: 'auto' }}>
            <SortGroupToolbar
              groupBy={goalsSG.groupBy}
              setGroupBy={goalsSG.setGroupBy}
              sortBy={goalsSG.sortBy}
              sortDir={goalsSG.sortDir}
              setSortBy={goalsSG.setSortBy}
              setSortDir={goalsSG.setSortDir}
              groupOptions={[
                { id: 'statusGroup', label: 'Status' },
                { id: 'owner', label: 'Owner' },
                { id: 'period', label: 'Time Period' },
              ]}
              sortOptions={[
                { id: 'title', label: 'Title' },
                { id: 'owner', label: 'Owner' },
                { id: 'status', label: 'Status' },
                { id: 'period', label: 'Time Period' },
              ]}
            />
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 720 }}>
              <thead>
                <tr>
                  <th style={{ ...thStyle, width: 28 }}></th>
                  <th style={{ ...thStyle, width: 36 }}>#</th>
                  <th style={{ ...thStyle, cursor: 'pointer' }} onClick={() => goalsSG.toggleSort('title')}>Title{goalsSG.indicator('title')}</th>
                  <th style={{ ...thStyle, width: 170, cursor: 'pointer' }} onClick={() => goalsSG.toggleSort('owner')}>Owner{goalsSG.indicator('owner')}</th>
                  <th style={{ ...thStyle, width: 110, cursor: 'pointer' }} onClick={() => goalsSG.toggleSort('status')}>Status{goalsSG.indicator('status')}</th>
                  <th style={{ ...thStyle, width: 120, cursor: 'pointer' }} onClick={() => goalsSG.toggleSort('period')}>Time Period{goalsSG.indicator('period')}</th>
                </tr>
              </thead>
              <tbody>
                {goalsSG.groups.map((group, gi) => (
                  <React.Fragment key={`g-${gi}-${group.key}`}>
                    {goalsSG.groupBy && (
                      <tr
                        onClick={() => setGoalsDrill({
                          sourceId: goalsSG.groupBy === 'statusGroup' ? `goals:status:${group.key}` : 'goals:all',
                          sourceLabel: `Goals · ${group.key}`,
                          selection: `${group.rows.length} goal${group.rows.length === 1 ? '' : 's'}`,
                          periodLabel: activeQuarterLabel || activeHalfLabel || undefined,
                          filters: [{ label: 'Owner', value: preparedBy }],
                        })}
                        style={{ cursor: 'pointer' }}
                      >
                        <td colSpan={6} style={{ padding: '10px 10px 4px', fontSize: 9, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: TEXT_LABEL, background: 'rgba(255,255,255,0.02)' }}>
                          {group.key} <span style={{ color: TEXT_MUTED, fontWeight: 500 }}>· {group.rows.length}</span>
                        </td>
                      </tr>
                    )}
                    {group.rows.map((goal: AsanaGoalRow, index: number) =>
                      renderGoalRow(goal, 0, String(index + 1)),
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </SourceDataDisclosure>
      </div>
      <InsightsDrilldownDrawer
        open={!!goalsDrill}
        context={goalsDrill}
        onClose={() => setGoalsDrill(null)}
        columns={goalsDrillColumns}
        rows={goalsDrillRows}
        rowHref={(g) => g.url || null}
        emptyHint="No goals match this selection for the active period and owner."
      />
    </Card>
  );
}

function ReportInitiativesSection({ s, set }: { s: ReportState; set: ReportSetState }) {
  const preparedBy = s.authors[0] || 'James Turner';
  // Initiatives sourced live from a user-selectable Asana Portfolio.
  // Portfolio GID is configured in src/config/insightsInitiatives.ts so it
  // can be updated without a code change to this component.
  const DEFAULT_PORTFOLIO_GID = INITIATIVES_DEFAULT_PORTFOLIO_GID;
  const LEGACY_PORTFOLIO_GIDS = INITIATIVES_LEGACY_PORTFOLIO_GIDS;
  const PORTFOLIO_PREF_KEY = INITIATIVES_PORTFOLIO_PREF_KEY;
  const [portfolioGid, setPortfolioGid] = useState<string>(() => {
    try {
      const stored = localStorage.getItem(PORTFOLIO_PREF_KEY);
      if (!stored || LEGACY_PORTFOLIO_GIDS.includes(stored)) return DEFAULT_PORTFOLIO_GID;
      return stored;
    } catch { return DEFAULT_PORTFOLIO_GID; }
  });
  useEffect(() => {
    try { localStorage.setItem(PORTFOLIO_PREF_KEY, portfolioGid); } catch { /* ignore */ }
  }, [portfolioGid]);
  const { portfolios: availablePortfolios, loading: portfoliosLoading } = useAsanaPortfolios();
  const { projects, loading, error, lastSyncedAt, configured, refresh } = useAsanaPortfolioProjects(portfolioGid);

  const normName = (v: string) => (v || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const normEmail = (v: string) => (v || '').trim().toLowerCase();
  // Known email aliases per Prepared By user. Lets us match initiatives whose
  // Asana owner field returns only an email or a slightly different display name.
  const PREPARED_BY_ALIASES: Record<string, { names: string[]; emails: string[] }> = {
    'james turner': {
      names: ['james turner', 'jturner', 'james t', 'james turner jr'],
      emails: ['james@5thline.com', 'jturner@5thline.com', 'james.turner@5thline.com', 'james@naitive.co', 'jturner@naitive.co'],
    },
    'john moffitt': { names: ['john moffitt', 'jmoffitt'], emails: ['john@5thline.com', 'john.moffitt@5thline.com'] },
    'scott williams': { names: ['scott williams'], emails: ['scott@5thline.com', 'scott.williams@5thline.com'] },
    'mckenzie clark': { names: ['mckenzie clark'], emails: ['mckenzie@5thline.com', 'mckenzie.clark@5thline.com'] },
  };
  const preparedByKey = normName(preparedBy);
  const aliases = PREPARED_BY_ALIASES[preparedByKey] || { names: [preparedByKey], emails: [] };
  const aliasNameSet = new Set([preparedByKey, ...aliases.names.map(normName)]);
  const aliasEmailSet = new Set(aliases.emails.map(normEmail));

  const projectMatchesPreparedBy = (p: AsanaPortfolioProjectRow): boolean => {
    const pool: Array<{ name: string | null; email: string | null }> = [
      { name: p.owner, email: p.ownerEmail },
      ...((p.ownerCandidates || []) as Array<{ name: string | null; email: string | null }>),
    ];
    for (const c of pool) {
      if (c.name && aliasNameSet.has(normName(c.name))) return true;
      if (c.email && aliasEmailSet.has(normEmail(c.email))) return true;
    }
    return false;
  };

  // Initiatives show ALL items in the selected Asana portfolio.
  // Owner is displayed per-row but is NOT used as an inclusion filter.
  const ownedProjects = projects;

  // Debug: surface owner mapping per project so we can audit James-Turner-owned
  // initiatives that aren't matching. View in browser console.
  useEffect(() => {
    if (!projects.length) return;
    // eslint-disable-next-line no-console
    console.debug('[Initiatives] portfolio=%s preparedBy=%s', portfolioGid, preparedBy,
      projects.map(p => ({
        name: p.name,
        owner: p.owner,
        ownerEmail: p.ownerEmail,
        ownerSource: p.ownerSource,
        candidates: p.ownerCandidates,
        matched: projectMatchesPreparedBy(p),
      })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects, preparedByKey, portfolioGid]);
  const counts = useMemo(() => ({
    onTrack: ownedProjects.filter(p => p.status === 'On Track').length,
    atRisk: ownedProjects.filter(p => p.status === 'At Risk').length,
    offTrack: ownedProjects.filter(p => p.status === 'Off Track').length,
  }), [ownedProjects]);

  const initStatusRank: Record<string, number> = { 'Off Track': 0, 'At Risk': 1, 'On Hold': 2, 'On Track': 3, 'Complete': 4, 'No Status': 5 };
  const initColumns: SortGroupColumn<AsanaPortfolioProjectRow>[] = [
    { id: 'name', label: 'Name', accessor: p => p.name?.toLowerCase() || '', sortable: true },
    { id: 'owner', label: 'Owner', accessor: p => p.owner || '', sortable: true, groupable: true },
    { id: 'statusSort', label: 'Status', accessor: p => initStatusRank[p.status] ?? 99, sortable: true },
    { id: 'status', label: 'Status', accessor: p => p.status || '—', groupable: true },
    { id: 'due', label: 'Due Date', accessor: p => p.dueOn || null, sortable: true },
    { id: 'source', label: 'Source', accessor: () => 'Asana', groupable: true },
  ];
  const initSG = useSortGroup<AsanaPortfolioProjectRow>({
    rows: ownedProjects,
    columns: initColumns,
    defaultSortBy: 'name',
    defaultSortDir: 'asc',
    defaultGroupBy: 'status',
  });

  const [initDrill, setInitDrill] = useState<DrilldownContext | null>(null);
  const initDrillRows = useMemo<AsanaPortfolioProjectRow[]>(() => {
    if (!initDrill) return [];
    if (initDrill.sourceId.startsWith('init:')) {
      const gid = initDrill.sourceId.slice('init:'.length);
      return ownedProjects.filter(p => p.gid === gid);
    }
    if (initDrill.sourceId.startsWith('init:status:')) {
      const status = initDrill.sourceId.slice('init:status:'.length);
      return ownedProjects.filter(p => p.status === status);
    }
    if (initDrill.sourceId === 'init:all') return ownedProjects;
    return [];
  }, [initDrill, ownedProjects]);
  const initDrillColumns: DrilldownColumn<AsanaPortfolioProjectRow>[] = [
    { key: 'name', label: 'Initiative', render: (p) => p.name },
    { key: 'owner', label: 'Owner', width: 140, render: (p) => p.owner || '—' },
    { key: 'status', label: 'Status', width: 120, render: (p) => <Pill tone={statusTone(p.status === 'Off Track' ? 'Off Track' : p.status === 'At Risk' ? 'At Risk' : p.status === 'On Track' ? 'On Track' : 'On Track')}>{p.status}</Pill> },
    { key: 'due', label: 'Due', width: 100, render: (p) => p.dueOn || '—' },
  ];

  const thStyle: React.CSSProperties = { textAlign: 'left', fontSize: 9, fontWeight: 700, color: 'rgba(140,175,200,0.5)', letterSpacing: '.08em', textTransform: 'uppercase', padding: '8px 10px', borderBottom: '1px solid rgba(255,255,255,0.06)' };
  const tdStyle: React.CSSProperties = { padding: '6px 8px', fontSize: 12, color: TEXT_PRIMARY, verticalAlign: 'middle', borderBottom: '1px solid rgba(255,255,255,0.04)' };

  return (
    <Card className="glass-module">
      <div style={{ padding: '16px 18px' }}>
        <SectionTitle right={(
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <select
              value={portfolioGid}
              onChange={(e) => setPortfolioGid(e.target.value)}
              style={{
                background: 'rgba(255,255,255,0.04)',
                color: TEXT_PRIMARY,
                border: '1px solid rgba(255,255,255,0.1)',
                borderRadius: 6,
                padding: '4px 8px',
                fontSize: 11,
                maxWidth: 220,
                colorScheme: 'dark',
              }}
              title="Asana portfolio source"
            >
              {!availablePortfolios.some(p => p.gid === portfolioGid) && (
                <option value={portfolioGid}>
                  {portfolioGid === DEFAULT_PORTFOLIO_GID ? 'Default portfolio' : `Portfolio ${portfolioGid}`}
                </option>
              )}
              {availablePortfolios.map(p => (
                <option key={p.gid} value={p.gid}>{p.name}</option>
              ))}
              {portfoliosLoading && availablePortfolios.length === 0 && (
                <option value={portfolioGid} disabled>Loading portfolios…</option>
              )}
            </select>
            {lastSyncedAt && (
              <span style={{ fontSize: 10, color: TEXT_LABEL }}>
                Synced {new Date(lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
            <Btn icon={RefreshCw} variant="ghost" onClick={() => { void refresh(); }}>
              {loading ? 'Syncing…' : 'Sync'}
            </Btn>
          </div>
        )} prominent>Initiatives</SectionTitle>

        <div style={{ fontSize: 11, color: TEXT_MUTED, marginBottom: 10 }}>
          Sourced from Asana portfolio · <span style={{ color: TEXT_PRIMARY, fontWeight: 600 }}>{ownedProjects.length} item{ownedProjects.length === 1 ? '' : 's'}</span>
          <span style={{ marginLeft: 8, display: 'inline-flex', gap: 6 }}>
            <span role="button" style={{ cursor: 'pointer' }} onClick={() => setInitDrill({ sourceId: 'init:status:On Track', sourceLabel: 'Initiatives · On Track', selection: `${counts.onTrack} initiative${counts.onTrack === 1 ? '' : 's'}`, filters: [] })}>
              <Pill tone="pos">On Track · {counts.onTrack}</Pill>
            </span>
            <span role="button" style={{ cursor: 'pointer' }} onClick={() => setInitDrill({ sourceId: 'init:status:At Risk', sourceLabel: 'Initiatives · At Risk', selection: `${counts.atRisk} initiative${counts.atRisk === 1 ? '' : 's'}`, filters: [] })}>
              <Pill tone="neu">At Risk · {counts.atRisk}</Pill>
            </span>
            <span role="button" style={{ cursor: 'pointer' }} onClick={() => setInitDrill({ sourceId: 'init:status:Off Track', sourceLabel: 'Initiatives · Off Track', selection: `${counts.offTrack} initiative${counts.offTrack === 1 ? '' : 's'}`, filters: [] })}>
              <Pill tone="neg">Off Track · {counts.offTrack}</Pill>
            </span>
          </span>
        </div>

        {error && (
          <div style={{ padding: '10px 12px', fontSize: 11, color: '#f08585', background: 'rgba(220,80,80,0.08)', border: '1px solid rgba(220,80,80,0.2)', borderRadius: 8, marginBottom: 10 }}>
            Unable to load initiatives. The Asana portfolio may have been renamed or deleted. Contact your admin to update the portfolio ID.
            <div style={{ marginTop: 4, fontSize: 10, color: 'rgba(240,133,133,0.7)' }}>Details: {error}</div>
          </div>
        )}

        {!configured && !loading ? (
          <div style={{ padding: '24px 18px', textAlign: 'center', color: TEXT_MUTED, fontSize: 12, border: '1px dashed rgba(120,170,255,0.18)', borderRadius: RADIUS, background: 'rgba(255,255,255,0.02)' }}>
            <div style={{ fontWeight: 600, color: TEXT_PRIMARY, marginBottom: 4 }}>Asana not connected</div>
            <div>Connect Asana to sync portfolio initiatives.</div>
          </div>
        ) : (
          <>
          {/* Document-style summary list of initiatives. */}
          <div className="qir-doc-list">
            {ownedProjects.length === 0 && !loading && (
              <div className="qir-doc-list-empty">No initiatives in the selected Asana portfolio.</div>
            )}
            {ownedProjects.map((p) => (
              <div
                key={`sum-${p.gid}`}
                className="qir-doc-list-row"
                data-comment-source="initiative"
                data-comment-source-id={p.gid}
                data-comment-source-label={`Initiative · ${p.name}`}
              >
                {p.permalink_url ? (
                  <a href={p.permalink_url} target="_blank" rel="noopener noreferrer">{p.name}</a>
                ) : (
                  <span style={{ color: TEXT_PRIMARY, fontSize: 13.5 }}>{p.name}</span>
                )}
                <span className="qir-doc-list-owner">
                  {p.owner || '—'}{p.dueOn ? ` · Due ${p.dueOn}` : ''}
                </span>
                <Pill tone={statusTone(p.status === 'Off Track' ? 'Off Track' : p.status === 'At Risk' ? 'At Risk' : 'On Track')}>{p.status}</Pill>
              </div>
            ))}
          </div>
          <SourceDataDisclosure label="View source data">
          <div style={{ overflowX: 'auto' }}>
            <SortGroupToolbar
              groupBy={initSG.groupBy}
              setGroupBy={initSG.setGroupBy}
              sortBy={initSG.sortBy}
              sortDir={initSG.sortDir}
              setSortBy={initSG.setSortBy}
              setSortDir={initSG.setSortDir}
              groupOptions={[
                { id: 'status', label: 'Status' },
                { id: 'owner', label: 'Owner' },
                { id: 'source', label: 'Source' },
              ]}
              sortOptions={[
                { id: 'name', label: 'Name' },
                { id: 'owner', label: 'Owner' },
                { id: 'statusSort', label: 'Status' },
                { id: 'due', label: 'Due Date' },
              ]}
            />
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 720 }}>
              <thead>
                <tr>
                  <th style={{ ...thStyle, width: 36 }}>#</th>
                  <th style={{ ...thStyle, cursor: 'pointer' }} onClick={() => initSG.toggleSort('name')}>Title{initSG.indicator('name')}</th>
                  <th style={{ ...thStyle, width: 130, cursor: 'pointer' }} onClick={() => initSG.toggleSort('statusSort')}>Status{initSG.indicator('statusSort')}</th>
                  <th style={{ ...thStyle, width: 170, cursor: 'pointer' }} onClick={() => initSG.toggleSort('owner')}>Owner{initSG.indicator('owner')}</th>
                  <th style={{ ...thStyle, width: 120, cursor: 'pointer' }} onClick={() => initSG.toggleSort('due')}>Due Date{initSG.indicator('due')}</th>
                  <th style={{ ...thStyle, width: 70 }}>Source</th>
                </tr>
              </thead>
              <tbody>
                {initSG.groups.map((group, gi) => (
                  <React.Fragment key={`ig-${gi}-${group.key}`}>
                    {initSG.groupBy && (
                      <tr
                        onClick={() => setInitDrill({
                          sourceId: initSG.groupBy === 'status' ? `init:status:${group.key}` : 'init:all',
                          sourceLabel: `Initiatives · ${group.key}`,
                          selection: `${group.rows.length} initiative${group.rows.length === 1 ? '' : 's'}`,
                          filters: [],
                        })}
                        style={{ cursor: 'pointer' }}
                      >
                        <td colSpan={6} style={{ padding: '10px 10px 4px', fontSize: 9, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: TEXT_LABEL, background: 'rgba(255,255,255,0.02)' }}>
                          {group.key} <span style={{ color: TEXT_MUTED, fontWeight: 500 }}>· {group.rows.length}</span>
                        </td>
                      </tr>
                    )}
                    {group.rows.map((p, idx) => (
                      <tr
                        key={p.gid}
                        onClick={(e) => {
                          if ((e.target as HTMLElement).closest('a, button')) return;
                          setInitDrill({
                            sourceId: `init:${p.gid}`,
                            sourceLabel: `Initiative · ${p.name}`,
                            selection: p.dueOn ? `Due ${p.dueOn}` : undefined,
                            filters: [
                              { label: 'Owner', value: p.owner || preparedBy },
                              { label: 'Status', value: p.status },
                            ],
                          });
                        }}
                        style={{ cursor: 'pointer' }}
                      >
                    <td style={{ ...tdStyle, color: TEXT_LABEL, fontVariantNumeric: 'tabular-nums' }}>{idx + 1}</td>
                    <td style={tdStyle}>
                      {p.permalink_url ? (
                        <a href={p.permalink_url} target="_blank" rel="noopener noreferrer"
                          style={{ color: TEXT_PRIMARY, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 500 }}
                          onMouseEnter={e => { (e.currentTarget as HTMLElement).style.color = '#7cc8f0'; }}
                          onMouseLeave={e => { (e.currentTarget as HTMLElement).style.color = TEXT_PRIMARY; }}>
                          {p.name}
                          <ExternalLink size={11} style={{ opacity: 0.55 }} />
                        </a>
                      ) : (
                        <span>{p.name}</span>
                      )}
                    </td>
                    <td style={tdStyle}>
                      <Pill tone={statusTone(p.status === 'Off Track' ? 'Off Track' : p.status === 'At Risk' ? 'At Risk' : p.status === 'On Track' ? 'On Track' : 'On Track')}>{p.status}</Pill>
                    </td>
                    <td style={{ ...tdStyle, color: TEXT_PRIMARY }}>{p.owner || <span style={{ color: TEXT_LABEL }}>—</span>}</td>
                    <td style={{ ...tdStyle, color: TEXT_PRIMARY, fontVariantNumeric: 'tabular-nums' }}>
                      {p.dueOn || <span style={{ color: TEXT_LABEL }}>—</span>}
                    </td>
                    <td style={tdStyle}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 9, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', padding: '2px 7px', borderRadius: RADIUS_PILL, color: '#f0a45a', background: 'rgba(240,140,40,0.10)', border: '1px solid rgba(240,140,40,0.22)' }}>
                        Asana
                      </span>
                    </td>
                  </tr>
                    ))}
                  </React.Fragment>
                ))}
                {ownedProjects.length === 0 && !loading && (
                  <tr>
                    <td colSpan={6} style={{ ...tdStyle, textAlign: 'center', color: TEXT_LABEL, padding: 20 }}>
                      No initiatives found in the selected Asana portfolio.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          </SourceDataDisclosure>
          </>
        )}
      </div>
      <InsightsDrilldownDrawer
        open={!!initDrill}
        context={initDrill}
        onClose={() => setInitDrill(null)}
        columns={initDrillColumns}
        rows={initDrillRows}
        rowHref={(p) => p.permalink_url || null}
        emptyHint="No initiatives match this selection in the active Asana portfolio."
      />
    </Card>
  );
}

function ReportRisksSection({ s, set, print }: { s: ReportState; set: ReportSetState; print: () => void }) {
  const updateRisk = (id: string, patch: Partial<Risk>) => set(prev => ({ ...prev, risks: prev.risks.map(risk => risk.id === id ? { ...risk, ...patch } : risk) }));
  const removeRisk = (id: string) => set(prev => ({ ...prev, risks: prev.risks.filter(risk => risk.id !== id) }));
  const addRisk = () => set(prev => ({ ...prev, risks: [...prev.risks, { id: uid(), description: '', mitigation: '' }] }));

  // (RiskProseBlock is defined at module scope below.)

  const [riskDrill, setRiskDrill] = useState<DrilldownContext | null>(null);
  const riskDrillRows = useMemo<Risk[]>(() => {
    if (!riskDrill) return [];
    if (riskDrill.sourceId.startsWith('risk:')) {
      const id = riskDrill.sourceId.slice('risk:'.length);
      return s.risks.filter(r => r.id === id);
    }
    return s.risks;
  }, [riskDrill, s.risks]);
  const riskDrillColumns: DrilldownColumn<Risk>[] = [
    { key: 'title', label: 'Title', render: (r) => r.title || <span style={{ color: TEXT_LABEL }}>—</span> },
    { key: 'description', label: 'Risk', render: (r) => goalHtmlIsEmpty(r.description) ? <span style={{ color: TEXT_LABEL }}>—</span> : <><style>{GOAL_RICH_CSS}</style><GoalRichView html={r.description} /></> },
    { key: 'mitigation', label: 'Mitigation', render: (r) => goalHtmlIsEmpty(r.mitigation) ? <span style={{ color: TEXT_LABEL }}>—</span> : <><style>{GOAL_RICH_CSS}</style><GoalRichView html={r.mitigation} /></> },
  ];

  const thStyle: React.CSSProperties = { textAlign: 'left', fontSize: 9, fontWeight: 700, color: 'rgba(140,175,200,0.5)', letterSpacing: '.08em', textTransform: 'uppercase', padding: '8px 10px', borderBottom: '1px solid rgba(255,255,255,0.06)' };
  const tdStyle: React.CSSProperties = { padding: '8px 10px', verticalAlign: 'top', borderBottom: '1px solid rgba(255,255,255,0.04)' };
  const taStyle: React.CSSProperties = { ...inputStyle, minHeight: 70, lineHeight: 1.5, padding: 10, resize: 'vertical', fontFamily: 'inherit' };

  return (
    <Card className="glass-module">
      <div style={{ padding: '16px 18px' }}>
        <SectionTitle prominent right={(
          <div style={{ display: 'flex', gap: 8 }}>
            <Btn icon={ExternalLink} variant="ghost" onClick={() => setRiskDrill({ sourceId: 'risks:all', sourceLabel: 'Open Risks · All', selection: `${s.risks.length} risk${s.risks.length === 1 ? '' : 's'}` })}>View All</Btn>
          </div>
        )}>
          Open Risks
        </SectionTitle>
        {s.risks.length === 0 ? (
          <div className="qir-doc-list-empty">No open risks recorded for this period.</div>
        ) : (
          <div>
            {s.risks.map(risk => (
              <RiskProseBlock
                key={risk.id}
                risk={risk}
                onChange={(patch) => updateRisk(risk.id, patch)}
                onRemove={() => removeRisk(risk.id)}
                onDrill={() => setRiskDrill({ sourceId: `risk:${risk.id}`, sourceLabel: `Risk · ${risk.title || goalPlainText(risk.description).slice(0, 60) || 'Untitled risk'}` })}
              />
            ))}
          </div>
        )}
        <button type="button" className="qir-doc-add-link qir-no-print" onClick={addRisk}>
          + Add risk
        </button>
      </div>
      <InsightsDrilldownDrawer
        open={!!riskDrill}
        context={riskDrill}
        onClose={() => setRiskDrill(null)}
        columns={riskDrillColumns}
        rows={riskDrillRows}
        emptyHint="No open risks recorded for this report."
      />
    </Card>
  );
}

function ReportFooterSection({ s, print }: { s: ReportState; print: () => void }) {
  return _ReportFooterSectionImpl({ s, print });
}

function RiskProseBlock({ risk, onChange, onRemove, onDrill }: {
  risk: Risk;
  onChange: (patch: Partial<Risk>) => void;
  onRemove: () => void;
  onDrill: () => void;
}) {
  const [editing, setEditing] = useState(!risk.title && goalHtmlIsEmpty(risk.description) && goalHtmlIsEmpty(risk.mitigation));
  const titleRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (editing && titleRef.current) {
      try { titleRef.current.focus(); } catch {}
    }
  }, [editing]);
  const handleBlur = (e: React.FocusEvent<HTMLDivElement>) => {
    const next = e.relatedTarget as Node | null;
    if (next && e.currentTarget.contains(next)) return;
    setEditing(false);
  };
  const box: React.CSSProperties = {
    width: '100%', padding: '8px 10px', borderRadius: 8,
    background: 'rgba(10,18,36,0.5)', color: TEXT_PRIMARY,
    border: '1px solid rgba(120,170,255,0.18)', outline: 'none',
    fontSize: 13.5, lineHeight: 1.55, fontFamily: 'inherit',
  };
  const label: React.CSSProperties = { fontSize: 10, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: TEXT_MUTED, marginBottom: 4 };
  const labelText = risk.title || goalPlainText(risk.description).slice(0, 40) || 'Untitled risk';
  return (
    <div
      className="qir-doc-risk qir-doc-editable-block"
      data-comment-source="risk"
      data-comment-source-id={risk.id}
      data-comment-source-label={`Risk · ${labelText}`}
      onBlur={handleBlur}
    >
      <style>{GOAL_RICH_CSS}</style>
      {editing ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <input
            ref={titleRef}
            value={risk.title ?? ''}
            onChange={(e) => onChange({ title: e.target.value })}
            placeholder="Risk title…"
            style={{ ...box, fontWeight: 600 }}
          />
          <div>
            <div style={label}>Description</div>
            <div style={box}>
              <GoalRichEditor value={risk.description} onChange={(html) => onChange({ description: html })} placeholder="Describe the risk…" />
            </div>
          </div>
          <div>
            <div style={label}>Mitigation</div>
            <div style={box}>
              <GoalRichEditor value={risk.mitigation} onChange={(html) => onChange({ mitigation: html })} placeholder="Mitigation plan…" />
            </div>
          </div>
        </div>
      ) : (
        <div
          role="button"
          tabIndex={0}
          onClick={() => setEditing(true)}
          onFocus={() => setEditing(true)}
          style={{ cursor: 'text' }}
        >
          {risk.title && <div className="qir-doc-risk-statement" style={{ fontWeight: 700, marginBottom: 4 }}>{risk.title}</div>}
          <div className="qir-doc-risk-statement" style={risk.title ? { fontWeight: 400 } : undefined}>
            {!goalHtmlIsEmpty(risk.description)
              ? <GoalRichView html={risk.description} />
              : <span style={{ color: TEXT_MUTED, fontStyle: 'italic', fontWeight: 400 }}>Describe the risk…</span>}
          </div>
          <div className="qir-doc-risk-mitigation">
            {!goalHtmlIsEmpty(risk.mitigation)
              ? <><strong>Mitigation:</strong><GoalRichView html={risk.mitigation} /></>
              : <span style={{ fontStyle: 'italic' }}>Add a mitigation plan…</span>}
          </div>
        </div>
      )}
      <div className="qir-doc-risk-actions qir-no-print">
        <button type="button" className="qir-doc-risk-link" onClick={onDrill}>Open</button>
        <button type="button" className="qir-doc-risk-link qir-doc-risk-link-danger" onClick={onRemove}>Remove</button>
      </div>
    </div>
  );
}

/** Same period options as the header: months + quarters, 2025–2027. */
function buildGoalPeriodOptions(): string[] {
  const opts: string[] = [];
  for (const y of [2025, 2026, 2027]) {
    for (let q = 1; q <= 4; q++) {
      opts.push(`Q${q} ${y}`);
      for (let m = (q - 1) * 3; m < q * 3; m++) opts.push(`${MONTH_NAMES[m]} ${y}`);
    }
  }
  return opts;
}
const GOAL_PERIOD_OPTIONS = buildGoalPeriodOptions();

function ReportGoalsPrioritiesSection({ s, set }: { s: ReportState; set: ReportSetState }) {
  const items = s.goalsPriorities ?? [];
  const defaultPeriod = s.period === 'monthly' ? s.month : s.quarter;
  const update = (id: string, patch: Partial<GoalPriority>) => set(prev => ({ ...prev, goalsPriorities: (prev.goalsPriorities ?? []).map(g => g.id === id ? { ...g, ...patch } : g) }));
  const remove = (id: string) => set(prev => ({ ...prev, goalsPriorities: (prev.goalsPriorities ?? []).filter(g => g.id !== id) }));
  const add = () => set(prev => ({ ...prev, goalsPriorities: [...(prev.goalsPriorities ?? []), { id: uid(), title: '', description: '', targetPeriod: defaultPeriod || '' }] }));
  const [drill, setDrill] = useState<DrilldownContext | null>(null);
  const drillRows = useMemo<GoalPriority[]>(() => {
    if (!drill) return [];
    if (drill.sourceId.startsWith('gp:')) return items.filter(g => g.id === drill.sourceId.slice(3));
    return items;
  }, [drill, items]);
  const columns: DrilldownColumn<GoalPriority>[] = [
    { key: 'title', label: 'Goal / Priority', render: (g) => g.title || <span style={{ color: TEXT_LABEL }}>—</span> },
    { key: 'description', label: 'Description', render: (g) => goalHtmlIsEmpty(g.description) ? <span style={{ color: TEXT_LABEL }}>—</span> : <GoalRichView html={g.description} /> },
    { key: 'targetPeriod', label: 'Target Period', width: 140, render: (g) => g.targetPeriod || '—' },
  ];
  const goalLabel = (g: GoalPriority) => (g.title || goalPlainText(g.description)).slice(0, 60) || 'Untitled';
  return (
    <Card className="glass-module">
      <style>{GOAL_RICH_CSS}</style>
      <div style={{ padding: '16px 18px' }}>
        <SectionTitle prominent right={(
          <Btn icon={ExternalLink} variant="ghost" onClick={() => setDrill({ sourceId: 'gp:all', sourceLabel: 'Goals & Priorities · All', selection: `${items.length} item${items.length === 1 ? '' : 's'}` })}>View All</Btn>
        )}>
          Goals &amp; Priorities
        </SectionTitle>
        {items.length === 0 ? (
          <div className="qir-doc-list-empty">No goals or priorities recorded for this period.</div>
        ) : (
          <div>
            {items.map(g => (
              <GoalPriorityBlock
                key={g.id}
                item={g}
                onChange={(patch) => update(g.id, patch)}
                onRemove={() => remove(g.id)}
                onDrill={() => setDrill({ sourceId: `gp:${g.id}`, sourceLabel: `Goal · ${goalLabel(g)}` })}
              />
            ))}
          </div>
        )}
        <button type="button" className="qir-doc-add-link qir-no-print" onClick={add}>
          + Add goal / priority
        </button>
      </div>
      <InsightsDrilldownDrawer
        open={!!drill}
        context={drill}
        onClose={() => setDrill(null)}
        columns={columns}
        rows={drillRows}
        emptyHint="No goals or priorities recorded for this report."
      />
    </Card>
  );
}

function GoalPriorityBlock({ item, onChange, onRemove, onDrill }: {
  item: GoalPriority;
  onChange: (patch: Partial<GoalPriority>) => void;
  onRemove: () => void;
  onDrill: () => void;
}) {
  const [editing, setEditing] = useState(!item.title && goalHtmlIsEmpty(item.description));
  const handleBlur = (e: React.FocusEvent<HTMLDivElement>) => {
    const next = e.relatedTarget as Node | null;
    if (next && e.currentTarget.contains(next)) return;
    setEditing(false);
  };
  const box: React.CSSProperties = {
    width: '100%', padding: '8px 10px', borderRadius: 8,
    background: 'rgba(10,18,36,0.5)', color: TEXT_PRIMARY,
    border: '1px solid rgba(120,170,255,0.18)', outline: 'none', fontFamily: 'inherit',
  };
  const titleStyle: React.CSSProperties = { fontSize: 14, fontWeight: 600, lineHeight: 1.45, color: TEXT_PRIMARY };
  const descColor = 'rgba(220,230,245,0.88)';
  const options = item.targetPeriod && !GOAL_PERIOD_OPTIONS.includes(item.targetPeriod)
    ? [item.targetPeriod, ...GOAL_PERIOD_OPTIONS] : GOAL_PERIOD_OPTIONS;
  const label = (item.title || goalPlainText(item.description)).slice(0, 40) || 'Untitled';
  return (
    <div
      className="qir-doc-risk qir-doc-editable-block"
      data-comment-source="goal-priority"
      data-comment-source-id={item.id}
      data-comment-source-label={`Goal · ${label}`}
      onBlur={handleBlur}
    >
      {editing ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <input
            autoFocus
            value={item.title ?? ''}
            onChange={(e) => onChange({ title: e.target.value })}
            placeholder="Title"
            style={{ ...box, ...titleStyle, height: 36 }}
          />
          <div style={{ ...box, color: descColor }}>
            <GoalRichEditor
              value={item.description}
              onChange={(html) => onChange({ description: html })}
              placeholder="Description"
            />
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: TEXT_MUTED }}>
            Target period
            <select
              value={item.targetPeriod}
              onChange={(e) => onChange({ targetPeriod: e.target.value })}
              style={{ ...selectStyle, width: 'auto', minWidth: 160, height: 28, padding: '2px 8px' }}
            >
              <option value="">Select period…</option>
              {options.map(o => <option key={o} value={o}>{o}</option>)}
            </select>
          </label>
        </div>
      ) : (
        <div role="button" tabIndex={0} onClick={() => setEditing(true)} onFocus={() => setEditing(true)} style={{ cursor: 'text' }}>
          <div style={titleStyle}>
            {item.title || <span style={{ color: TEXT_MUTED, fontStyle: 'italic', fontWeight: 400 }}>Untitled goal</span>}
          </div>
          {!goalHtmlIsEmpty(item.description) && (
            <div style={{ marginTop: 6, color: descColor }}>
              <GoalRichView html={item.description} />
            </div>
          )}
          <div className="qir-doc-risk-mitigation">
            {item.targetPeriod
              ? <><strong>Target:</strong>{item.targetPeriod}</>
              : <span style={{ fontStyle: 'italic' }}>Set a target period…</span>}
          </div>
        </div>
      )}
      <div className="qir-doc-risk-actions qir-no-print">
        <button type="button" className="qir-doc-risk-link" onClick={onDrill}>Open</button>
        <button type="button" className="qir-doc-risk-link qir-doc-risk-link-danger" onClick={onRemove}>Remove</button>
      </div>
    </div>
  );
}

function _ReportFooterSectionImpl({ s, print }: { s: ReportState; print: () => void }) {
  return (
    <Card className="glass-module">
      <div style={{ padding: '20px 22px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.12em', color: TEXT_LABEL }}>5th Line — {s.quarter}</div>
          <div style={{ fontSize: 13, fontWeight: 500, color: TEXT_PRIMARY, marginTop: 4 }}>April 28, 2026</div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ fontSize: 10, color: TEXT_MUTED, letterSpacing: '.08em', textTransform: 'uppercase' }}>Board-ready export</span>
          <Btn icon={Printer} onClick={print}>Print / Export</Btn>
        </div>
      </div>
    </Card>
  );
}

// NOTE: section IDs are stable storage keys (used by QirSectionNotes / comments).
// Labels here describe the section the anchor actually scrolls to — keep them
// aligned with the components rendered under each id in QuarterlyInsightsReportPage.
const AGENDA_SECTIONS: { id: string; label: string }[] = [
  { id: 'qir-section-summary', label: 'Executive Summary' },
  { id: 'qir-section-financials', label: 'Revenue & Financial Performance — KPIs' },
  { id: 'qir-section-pipeline', label: 'Goals' },
  { id: 'qir-section-metrics', label: 'Initiatives' },
  { id: 'qir-section-goals', label: 'Risks & Mitigation' },
  { id: 'qir-section-commentary', label: 'Commentary & Footer' },
];

function periodLabel(s: ReportState): string {
  if (s.period === 'monthly') {
    const valid = monthsForQuarter(s.quarter);
    return valid.includes(s.month) ? s.month : (valid[0] || s.quarter);
  }
  return s.quarter;
}

function defaultCoverTitle(s: ReportState): string {
  return s.period === 'monthly' ? 'Monthly Insights' : 'Quarterly Insights';
}

export function ReportCoverSection({ s, set }: { s: ReportState; set: ReportSetState }) {
  const { user } = useAuth();
  const { isAdmin } = useAdminRole();
  const insightsTf = useInsightsTimeframeOptional();
  const reportingPeriod = insightsTf?.reportingPeriod ?? null;
  // Derive cover title + period sub-label from the global header reporting
  // period when it's set, so the cover stays in sync with the user's choice.
  const effective = (() => {
    if (!reportingPeriod) {
      return { title: defaultCoverTitle(s), label: periodLabel(s) };
    }
    if (reportingPeriod.view === 'month') {
      const m = /^(\d{4})-(\d{2})$/.exec(reportingPeriod.period);
      let label = reportingPeriod.label;
      if (m) {
        const d = new Date(parseInt(m[1], 10), parseInt(m[2], 10) - 1, 1);
        label = d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
      }
      return { title: 'Monthly Insights', label };
    }
    return { title: 'Quarterly Insights', label: reportingPeriod.label };
  })();
  const preparedByName =
    s.authors[0] ||
    (user?.user_metadata as any)?.full_name ||
    (user?.user_metadata as any)?.name ||
    user?.email ||
    '—';
  const todayStr = new Date().toLocaleDateString('en-US', {
    month: 'long', day: 'numeric', year: 'numeric',
  });
  const periodKey = effective.label;
  const titleOverride =
    s.coverTitlesByPeriod?.[periodKey] ??
    // Fallback to legacy single field if present and no per-period value yet
    (s.coverTitlesByPeriod && periodKey in s.coverTitlesByPeriod ? '' : s.coverTitle ?? '');
  const title = titleOverride.trim() || effective.title;
  const updateTitle = (value: string) =>
    set(prev => ({
      ...prev,
      coverTitlesByPeriod: { ...(prev.coverTitlesByPeriod || {}), [periodKey]: value },
    }));
  return (
    <Card className="glass-module qir-page-break qir-cover-card">
      <div
        className="qir-cover-hero"
        style={{
          padding: '36px 36px 24px',
          display: 'flex',
          flexDirection: 'column',
          gap: 20,
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {isAdmin ? (
            <input
              value={titleOverride}
              placeholder={effective.title}
              onChange={e => updateTitle(e.target.value)}
              className="qir-no-print"
              style={{
                ...inputStyle,
                fontSize: 34,
                fontWeight: 700,
                padding: '8px 12px',
                background: 'transparent',
                border: '1px dashed rgba(120,170,255,0.18)',
                color: TEXT_PRIMARY,
                letterSpacing: '-.5px',
                width: '100%',
              }}
            />
          ) : null}
          {!isAdmin && (
            <div className="qir-cover-title" style={{ fontSize: 34, fontWeight: 700, color: TEXT_PRIMARY, letterSpacing: '-.5px', lineHeight: 1.1 }}>
              {title}
            </div>
          )}

          <div style={{ marginTop: 4, fontSize: 16, fontWeight: 600, color: '#7cc8f0', letterSpacing: '.05em' }}>
            {effective.label}
          </div>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
            gap: 14,
            paddingTop: 12,
            borderTop: '1px solid rgba(120,170,255,0.12)',
          }}
        >
          <div>
            <div style={{ fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.12em', color: TEXT_LABEL }}>Date Prepared</div>
            <div style={{ fontSize: 13, fontWeight: 500, color: TEXT_PRIMARY, marginTop: 4 }}>{todayStr}</div>
          </div>
          <div>
            <div style={{ fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.12em', color: TEXT_LABEL }}>Reporting Period</div>
            <div style={{ fontSize: 13, fontWeight: 500, color: TEXT_PRIMARY, marginTop: 4 }}>{periodLabel(s)}</div>
          </div>
        </div>

        <div
          style={{
            fontSize: 10,
            fontWeight: 600,
            textTransform: 'uppercase',
            letterSpacing: '.18em',
            color: 'rgba(240,140,40,0.85)',
            padding: '8px 12px',
            border: '1px solid rgba(240,140,40,0.22)',
            borderRadius: RADIUS,
            display: 'inline-block',
            alignSelf: 'flex-start',
            background: 'rgba(240,140,40,0.06)',
          }}
        >
          Confidential — For Internal Use Only
        </div>
      </div>
      <div style={{ height: 1, background: 'rgba(120,170,255,0.12)' }} />
      <ReportAgendaSection embedded />
    </Card>
  );
}

function ReportAgendaSection({ embedded = false }: { embedded?: boolean } = {}) {
  const STORAGE_KEY = 'qir.agenda.smoothScroll';
  const prefersReduced = typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [smooth, setSmooth] = React.useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    const v = window.localStorage.getItem(STORAGE_KEY);
    if (v === 'true') return true;
    if (v === 'false') return false;
    return !prefersReduced;
  });
  React.useEffect(() => {
    try { window.localStorage.setItem(STORAGE_KEY, String(smooth)); } catch {}
  }, [smooth]);
  const handleClick = (e: React.MouseEvent<HTMLAnchorElement>, id: string) => {
    e.preventDefault();
    jumpTo(id);
  };
  const linkRefs = React.useRef<Array<HTMLAnchorElement | null>>([]);
  const jumpTo = React.useCallback((id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
    // Move focus to the section heading for screen readers / keyboard users.
    const prevTabIndex = el.getAttribute('tabindex');
    if (prevTabIndex == null) el.setAttribute('tabindex', '-1');
    try { (el as HTMLElement).focus({ preventScroll: true }); } catch { (el as HTMLElement).focus(); }
    if (typeof history !== 'undefined' && history.replaceState) {
      try { history.replaceState(null, '', `#${id}`); } catch {}
    }
  }, [smooth]);
  const focusIdx = (idx: number) => {
    const total = AGENDA_SECTIONS.length;
    const next = ((idx % total) + total) % total;
    linkRefs.current[next]?.focus();
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLAnchorElement>, idx: number) => {
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowRight':
        e.preventDefault(); focusIdx(idx + 1); return;
      case 'ArrowUp':
      case 'ArrowLeft':
        e.preventDefault(); focusIdx(idx - 1); return;
      case 'Home':
        e.preventDefault(); focusIdx(0); return;
      case 'End':
        e.preventDefault(); focusIdx(AGENDA_SECTIONS.length - 1); return;
      case 'Enter':
      case ' ':
        e.preventDefault(); jumpTo(AGENDA_SECTIONS[idx].id); return;
      default: return;
    }
  };
  const inner = (
    <div className="qir-agenda-inner" style={{ padding: embedded ? '20px 36px 28px' : '32px 36px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <SectionTitle>Agenda</SectionTitle>
          <label
            className="qir-no-print"
            title={prefersReduced && smooth ? 'Your system prefers reduced motion' : 'Toggle smooth scrolling for agenda links'}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12,
              color: 'rgba(200,225,245,0.75)', cursor: 'pointer', userSelect: 'none',
            }}
          >
            <span>Smooth scroll</span>
            <span
              role="switch"
              aria-checked={smooth}
              tabIndex={0}
              onClick={() => setSmooth(s => !s)}
              onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); setSmooth(s => !s); } }}
              style={{
                position: 'relative', width: 32, height: 18, borderRadius: 9,
                background: smooth ? 'rgba(80,140,255,0.55)' : 'rgba(120,170,255,0.18)',
                border: '1px solid rgba(120,170,255,0.3)', transition: 'background .15s',
                display: 'inline-block',
              }}
            >
              <span style={{
                position: 'absolute', top: 1, left: smooth ? 15 : 1, width: 14, height: 14,
                borderRadius: 7, background: '#dde8f8', transition: 'left .15s',
              }} />
            </span>
          </label>
        </div>
        <ol
          role="list"
          aria-label="Report sections"
          style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 10 }}
        >
          {AGENDA_SECTIONS.map((item, idx) => (
            <li key={item.id}>
              <a
                href={`#${item.id}`}
                ref={el => { linkRefs.current[idx] = el; }}
                onClick={e => handleClick(e, item.id)}
                onKeyDown={e => onKeyDown(e, idx)}
                aria-label={`${idx + 1}. ${item.label}`}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 14,
                  padding: '10px 14px',
                  borderRadius: RADIUS,
                  background: 'rgba(255,255,255,0.02)',
                  border: '1px solid rgba(255,255,255,0.05)',
                  color: TEXT_PRIMARY,
                  textDecoration: 'none',
                  fontSize: 14,
                  fontWeight: 500,
                  transition: 'background .2s, border-color .2s',
                  outline: 'none',
                }}
                onMouseEnter={e => { e.currentTarget.style.background = 'rgba(40,90,150,0.18)'; }}
                onMouseLeave={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.02)'; }}
                onFocus={e => {
                  e.currentTarget.style.background = 'rgba(40,90,150,0.22)';
                  e.currentTarget.style.borderColor = 'rgba(124,200,240,0.55)';
                  e.currentTarget.style.boxShadow = '0 0 0 2px rgba(124,200,240,0.25)';
                }}
                onBlur={e => {
                  e.currentTarget.style.background = 'rgba(255,255,255,0.02)';
                  e.currentTarget.style.borderColor = 'rgba(255,255,255,0.05)';
                  e.currentTarget.style.boxShadow = 'none';
                }}
              >
                <span style={{ fontSize: 12, fontWeight: 700, color: '#7cc8f0', minWidth: 22, fontVariantNumeric: 'tabular-nums' }}>{idx + 1}.</span>
                <span>{item.label}</span>
              </a>
            </li>
          ))}
      </ol>
    </div>
  );
  if (embedded) return inner;
  return <Card className="glass-module qir-page-break">{inner}</Card>;
}

function CollapsibleReportSection({ title, children, defaultOpen = false }: { title: string; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          width: '100%',
          background: 'transparent',
          border: 'none',
          padding: '8px 0',
          cursor: 'pointer',
          color: 'inherit',
          font: 'inherit',
          textAlign: 'left',
        }}
        aria-expanded={open}
      >
        {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        <span style={{ fontSize: 18, fontWeight: 700 }}>{title}</span>
        {!open && (
          <span style={{ fontSize: 12, fontWeight: 400, opacity: 0.6, marginLeft: 6 }}>
            (collapsed — click to expand)
          </span>
        )}
      </button>
      {open && <div>{children}</div>}
    </div>
  );
}

export function QuarterlyInsightsReportPage({ s, set, reset, save, print, canEdit, reportKey, titlePrefix, ownerName, activeCompositeKey, fetchedCompositeKey, isDirty = false, isSaving = false, unsavedChangesWarning, autosaveRef }: {
  s: ReportState;
  set: ReportSetState;
  reset: () => void;
  save?: ReportSave;
  print: () => void;
  canEdit?: boolean;
  reportKey?: string;
  titlePrefix?: string;
  ownerName?: string;
  activeCompositeKey?: string;
  fetchedCompositeKey?: string | null;
  isDirty?: boolean;
  isSaving?: boolean;
  unsavedChangesWarning?: string | null;
  autosaveRef?: React.MutableRefObject<ReportAutosaveControl | null>;
}) {
  const rk = reportKey || 'naitive.quarterlyReport.adhoc';
  const { company: hdrCompany } = useCompany();
  const resetButtonGrayed = useGrayedOutControl('reportReset');
  const handleRestoreVersion = useCallback((content: any) => {
    if (!content || typeof content !== 'object') return;
    set(() => ({ ...content } as ReportState));
  }, [set]);
  // Collapse Goals / Initiatives for JM, JT, SW reports covering June 2026+
  // (monthly) or Q2 2026+ (quarterly). Users can still expand to view.
  // JT / JM / SW: hide Goals & Initiatives (data preserved) and show Goals & Priorities.
  const isGoalsPrioritiesOwner = ['john moffitt', 'james turner', 'scott williams']
    .some((n) => (ownerName || '').toLowerCase().includes(n));
  const shouldCollapseGoalsInitiatives = useMemo(() => {
    const name = (ownerName || '').toLowerCase();
    const isTargetOwner = ['john moffitt', 'james turner', 'scott williams']
      .some((n) => name.includes(n));
    if (!isTargetOwner) return false;
    if (s.period === 'monthly') {
      const MONTHS = ['january','february','march','april','may','june','july','august','september','october','november','december'];
      const [monthName, yearStr] = (s.month || '').toLowerCase().split(' ');
      const monthIdx = MONTHS.indexOf(monthName);
      const year = parseInt(yearStr || '', 10);
      if (monthIdx < 0 || !year) return false;
      return year > 2026 || (year === 2026 && monthIdx >= 5); // June = 5
    }
    const m = /^Q([1-4])\s+(\d{4})$/.exec(s.quarter || '');
    if (!m) return false;
    const q = parseInt(m[1], 10);
    const year = parseInt(m[2], 10);
    return year > 2026 || (year === 2026 && q >= 2);
  }, [ownerName, s.period, s.month, s.quarter]);
  // Single source of truth: the dashboard header's Reporting Period selector
  // drives s.period / s.quarter / s.month for every section/widget.
  const insightsTf = useInsightsTimeframeOptional();
  const reportingPeriod = insightsTf?.reportingPeriod ?? null;
  useEffect(() => {
    // Per-tab reports (JT/JM/SW) own their selection — they persist
    // period/quarter/month per (tab × period) and load their own blob.
    // Do NOT let the global dashboard reporting-period header overwrite
    // the loaded per-tab selection on mount, or we'd switch to a key
    // with no saved data and the form would appear blank after refresh.
    if (reportKey) return;
    if (!reportingPeriod) return;
    const MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December'];
    if (reportingPeriod.view === 'month') {
      const m = /^(\d{4})-(\d{2})$/.exec(reportingPeriod.period);
      if (!m) return;
      const year = parseInt(m[1], 10);
      const month1 = parseInt(m[2], 10);
      const monthLabel = `${MONTH_NAMES[month1 - 1]} ${year}`;
      const q = Math.floor((month1 - 1) / 3) + 1;
      const quarterLabel = `Q${q} ${year}`;
      set(prev => (prev.period === 'monthly' && prev.quarter === quarterLabel && prev.month === monthLabel)
        ? prev
        : { ...prev, period: 'monthly', quarter: quarterLabel, month: monthLabel });
    } else {
      const m = /^(\d{4})-Q([1-4])$/.exec(reportingPeriod.period);
      if (!m) return;
      const year = parseInt(m[1], 10);
      const q = parseInt(m[2], 10);
      const quarterLabel = `Q${q} ${year}`;
      const firstMonthLabel = `${MONTH_NAMES[(q - 1) * 3]} ${year}`;
      set(prev => (prev.period === 'quarterly' && prev.quarter === quarterLabel && prev.month === firstMonthLabel)
        ? prev
        : { ...prev, period: 'quarterly', quarter: quarterLabel, month: firstMonthLabel });
    }
  }, [reportingPeriod, set]);
  const planRevenue = useMemo(() => {
    const k = s.kpis.find(x => /revenue/i.test(x.label));
    const n = Number(k?.target);
    return Number.isFinite(n) ? n : 0;
  }, [s.kpis]);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const [justSaved, setJustSaved] = useState(false);
  const handleSaveClick = async () => {
    if (!save) return;
    const saved = await save();
    if (!saved) return;
    setJustSaved(true);
    window.setTimeout(() => setJustSaved(false), 1800);
  };
  const reportLabel = s.period === 'monthly'
    ? `Monthly Insights Report — ${s.month}`
    : `Quarterly Insights Report — ${s.quarter}`;
  return (
    <div ref={rootRef} className="qir-report-canvas" style={{ padding: '20px 16px', maxWidth: 1200, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 24, color: TEXT_PRIMARY }}>
      <DocStylesOnce />
      {unsavedChangesWarning && (
        <div style={{
          marginBottom: -4,
          padding: '10px 14px',
          borderRadius: 10,
          background: 'rgba(245, 158, 11, 0.10)',
          border: '1px solid rgba(245, 158, 11, 0.35)',
          color: 'rgb(252, 211, 77)',
          fontSize: 12,
          lineHeight: 1.5,
        }}>
          {unsavedChangesWarning}
        </div>
      )}
      {fetchedCompositeKey && activeCompositeKey && fetchedCompositeKey !== activeCompositeKey && (
        <div style={{
          marginBottom: -4,
          padding: '10px 14px',
          borderRadius: 10,
          background: 'rgba(245, 158, 11, 0.10)',
          border: '1px solid rgba(245, 158, 11, 0.35)',
          color: 'rgb(252, 211, 77)',
          fontSize: 12,
          lineHeight: 1.5,
        }}>
          Warning: fetched key <code>{fetchedCompositeKey}</code> differs from active key <code>{activeCompositeKey}</code>.
        </div>
      )}
      <Card className="popup-shell-surface qir-unified-report">
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div id="qir-section-header" className="qir-unified-section qir-unified-section--header" style={{ position: 'relative' }}>
            <ReportHeaderSection s={s} set={set} reset={reset} save={save} print={print} canEdit={canEdit} titlePrefix={titlePrefix} />
            {activeCompositeKey && hdrCompany?.id && (
              <div className="print:hidden" style={{ position: 'absolute', top: 12, right: 12, zIndex: 5 }}>
                <QirVersionHistoryButton
                  companyId={hdrCompany.id}
                  configKey={activeCompositeKey}
                  onRestore={handleRestoreVersion}
                />
              </div>
            )}
          </div>
          <div id="qir-section-summary" className="qir-unified-section">
            <ReportNarrativeSection
              s={s}
              set={set}
              scopeKey={activeCompositeKey || rk}
              save={save}
              isSaving={isSaving}
              reportLabel={reportLabel}
              readOnly={canEdit === false}
              autosaveRef={autosaveRef}
            />
          </div>
          <div id="qir-section-financials" className="qir-unified-section">
            <ReportKpisSection s={s} set={set} reportLabel={reportLabel} />
          </div>
          {isGoalsPrioritiesOwner ? (
            <div id="qir-section-pipeline" className="qir-unified-section">
              <ReportGoalsPrioritiesSection s={s} set={set} />
            </div>
          ) : (
            <>
              <div id="qir-section-pipeline" className="qir-unified-section">
                {shouldCollapseGoalsInitiatives ? (
                  <CollapsibleReportSection title="Goals">
                    <ReportGoalsSection s={s} set={set} ownerName={ownerName} />
                  </CollapsibleReportSection>
                ) : (
                  <ReportGoalsSection s={s} set={set} ownerName={ownerName} />
                )}
              </div>
              <div id="qir-section-metrics" className="qir-unified-section">
                {shouldCollapseGoalsInitiatives ? (
                  <CollapsibleReportSection title="Initiatives">
                    <ReportInitiativesSection s={s} set={set} />
                  </CollapsibleReportSection>
                ) : (
                  <ReportInitiativesSection s={s} set={set} />
                )}
              </div>
            </>
          )}
          <div id="qir-section-goals" className="qir-unified-section">
            <ReportRisksSection s={s} set={set} print={print} />
          </div>
        </div>
      </Card>
      <div className="qir-no-print" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4 }}>
        <GrayedOut when={resetButtonGrayed}>
          <Btn icon={RotateCcw} variant="ghost" onClick={reset}>Reset</Btn>
        </GrayedOut>
        <span title={canEdit === false ? 'You do not have permission to save' : 'Save report for everyone'}>
          <Btn
            icon={isSaving ? Loader2 : justSaved ? Check : SaveIcon}
            onClick={() => { void handleSaveClick(); }}
            variant={justSaved ? 'default' : 'default'}
          >
            {isSaving ? 'Saving…' : justSaved ? 'Saved' : isDirty ? 'Save changes' : 'Save'}
          </Btn>
        </span>
      </div>
      <QirContextualComments reportKey={rk} reportLabel={reportLabel} rootRef={rootRef} />
      <SurfaceSelectionBubble rootRef={rootRef} />
    </div>
  );
}

export function QuarterlyReportPrintStyles() {
  useEffect(() => {
    const id = 'qir-print-styles';
    if (document.getElementById(id)) return;
    const el = document.createElement('style');
    el.id = id;
    el.innerHTML = `
      [id^="qir-section-"] { scroll-margin-top: 96px; }
      @media (max-width: 700px) { .qir-resized-kpi { grid-column: auto !important; } }
      /* Report header — clean horizontal row on desktop, stacked on mobile. */
      .qir-report-header {
        padding: 22px 24px;
        display: flex;
        align-items: flex-end;
        justify-content: space-between;
        gap: 24px;
        flex-wrap: wrap;
      }
      .qir-report-header-title {
        display: flex;
        flex-direction: column;
        gap: 8px;
        min-width: 240px;
        flex: 1 1 320px;
      }
      .qir-report-header-meta {
        display: flex;
        gap: 16px;
        flex-wrap: wrap;
      }
      @media (max-width: 640px) {
        .qir-report-header { padding: 18px 18px; gap: 16px; }
        .qir-report-header-meta { width: 100%; }
        .qir-report-header-meta > div { flex: 1 1 140px; }
      }
      /* Unify subsections inside the single Monthly/Quarterly report card. */
      .qir-unified-report > div > .qir-unified-section + .qir-unified-section {
        border-top: 1px solid rgba(120,170,255,0.22);
      }
      /* Ensure report content is always text-selectable (and not blocked by
         anchor drag) so users can highlight Goals/Initiative rows, KPIs,
         and narrative for the right-click "Add to Queue" snippet. */
      .qir-report-canvas,
      .qir-report-canvas * {
        -webkit-user-select: text;
        -moz-user-select: text;
        -ms-user-select: text;
        user-select: text;
      }
      .qir-report-canvas a {
        -webkit-user-drag: none;
      }
      /* Uniform padding inside every unified section so narrative, KPIs,
         goals, initiatives, and risks share identical spacing. */
      .qir-unified-report .qir-unified-section .glass-module > div {
        padding: 24px 24px !important;
      }
      .qir-unified-report #qir-section-summary .glass-module > div {
        padding-top: 8px !important;
      }
      .qir-unified-report .qir-unified-section [class*="glass-module"],
      .qir-unified-report .qir-unified-section .glass-module {
        background: transparent !important;
        border: none !important;
        box-shadow: none !important;
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
        border-radius: 0 !important;
        overflow: visible !important;
      }
      .qir-unified-report .qir-unified-section .glass-module::before {
        display: none !important;
      }
      .qir-unified-report .qir-unified-section .glass-module > div[style*="position: absolute"],
      .qir-unified-report .qir-unified-section .glass-module > div:first-child[style*="inset"] {
        display: none !important;
      }
      @media print {
        body { background: #ffffff !important; }
        .qir-no-print { display: none !important; }
        .qir-page-break { page-break-after: always; break-after: page; }
        [id^="qir-section-"] { break-before: page; page-break-before: always; }
        [id="qir-section-summary"] { break-before: auto; page-break-before: auto; }
        /* 8 x 10 inch print target for the report front matter. */
        @page { size: 8in 10in; margin: 0.4in; }
        /* Combined Cover + Agenda must fit on a single 8x10 page. */
        .qir-cover-card { break-inside: avoid; page-break-inside: avoid; }
        .qir-cover-card .qir-cover-hero { padding: 0.15in 0.1in 0.1in !important; gap: 0.15in !important; }
        .qir-cover-card .qir-cover-title { font-size: 28pt !important; }
        .qir-cover-card .qir-agenda-inner { padding: 0.1in 0.1in 0.15in !important; }
        .qir-cover-card ol > li > a { padding: 6px 10px !important; font-size: 11pt !important; }
      }
    `;
    document.head.appendChild(el);
  }, []);
  return null;
}
