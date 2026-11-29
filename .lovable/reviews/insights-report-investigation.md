# Insights Dashboard: JT, JM, SW investigation

## Persistence
Reports already live in `company_settings.fpa_dashboard_config`, keyed by report and period:
`qir:report-1:monthly:november-2026`, `qir:report-2:quarterly:q3-2026`, etc. JT = report-1, JM = report-2, SW = report-3. No report-content migration is needed. Editor-open, smooth-scroll and the legacy Asana portfolio preference are browser preferences, not report values.

Tab definitions/order and section structure were code-defined. The separate Dashboard grid already lives in `dashboard_grid_layouts` under `insights-management-review-v20`, not the logical dashboard ID `management-review`.

## Current saved tile inventory (varies by period)
- **JT:** Deals on the Board, Dollars on the Board, Debt Deals Signed, Dollars Signed, Terms Signed, Terms Signed $. Stage-history-based calculations; targets are manual or fall back to Master Plan.
- **JM:** AI Search Readiness Score, LinkedIn Impressions, LinkedIn Interactions, Website Users, SEO Impressions, SEO Clicks; some July reports also contain Market Awareness Score/duplicate selected KPIs. Source: `metric_manual_inputs`. Scores average; other measures sum. Quarter cells win over month cells, including in month reports, matching current executable code.
- **SW:** Revenue, Gross Profit, Gross Margin %, Total OPEX, Utilization Rate, Avg. Revenue / Client; some historical reports also contain Revenue per Hour, Active Clients and the TTM Revenue / Deal Hour template. Financials use cached Accrual P&L; client counts use deal-stage history; utilization averages the entered Scott/Siddhi/Kris percentages; revenue/hour uses entered hour totals. Average revenue/client displays monthly breakdowns for quarters.
- No saved narrative widget embeds or narrative KPI arrays were found in the inspected report periods.

All three expose editable narrative, report metadata, KPI labels/targets/manual actuals, Goals & Priorities, risks, narrative attachments and separate section notes. Legacy goals/initiatives are retained but not normally visible for these owners. Comments live in separate collaboration tables.

## Permissions and limitations
Report saving follows company membership. Layout editing is James-only. Submitted reports are UI-locked; new MCP writes additionally enforce that lock server-side. Existing report versions are separate from new atomic MCP before/after history.

The TTM template currently anchors to the runtime clock, not the selected report period, and can sync QuickBooks from the UI. MCP must only read caches; a missing exact cache is reported, never fabricated or refreshed. Generic selectable source/template resolvers that are not shared server-side must explicitly return unavailable, not stored `actual: 0` placeholders. Custom dates have no existing saved report identity; reads require an explicit saved `report_period` and writes remain month/quarter-scoped.
