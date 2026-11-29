type PlanMap = { widget: string; agg: 'sum' | 'avg'; dashboards?: string[] };
const DA_DASH = ['consolidated-debt-pipeline', 'sales-dashboard-v2'];
export const FINSERV_SOURCE_TO_PLAN: Record<string, PlanMap> = {
  // Debt Advisory metrics → Master Plan (consolidated pipeline, falling back to Sales dashboard per month)
  'da-deals-on-board-count': { widget: 'deals-on-board', agg: 'sum', dashboards: DA_DASH },
  'da-deals-on-board-dollars': { widget: 'deals-on-board-value', agg: 'sum', dashboards: DA_DASH },
  'da-proposals-issued-count': { widget: 'proposals-issued', agg: 'sum', dashboards: DA_DASH },
  'da-proposals-issued-dollars': { widget: 'dollars-proposed', agg: 'sum', dashboards: DA_DASH },
  'da-debt-deals-signed-count': { widget: 'deals-signed', agg: 'sum', dashboards: DA_DASH },
  'da-debt-deals-signed-dollars': { widget: 'dollars-signed', agg: 'sum', dashboards: DA_DASH },
  'da-terms-issued-count': { widget: 'terms-issued', agg: 'sum', dashboards: DA_DASH },
  'da-terms-issued-dollars': { widget: 'dollars-terms-issued', agg: 'sum', dashboards: DA_DASH },
  'da-terms-signed-count': { widget: 'terms-signed', agg: 'sum', dashboards: DA_DASH },
  'da-terms-signed-dollars': { widget: 'volume-of-terms-signed', agg: 'sum', dashboards: DA_DASH },
  'da-deals-closed-count': { widget: 'deals-closed', agg: 'sum', dashboards: DA_DASH },
  'da-deals-closed-dollars': { widget: 'dollars-funded', agg: 'sum', dashboards: DA_DASH },
  'finserv-total-revenue': { widget: 'total-revenue', agg: 'sum' },
  'finserv-gross-profit': { widget: 'gross-profit', agg: 'sum' },
  'finserv-gross-margin': { widget: 'gross-margin', agg: 'avg' },
  'finserv-utilization': { widget: 'utilization', agg: 'avg' },
  'finserv-total-opex': { widget: 'total-opex', agg: 'sum' },
  'finserv-avg-revenue-per-client': { widget: 'avg-rev-per-client', agg: 'avg' },
};

