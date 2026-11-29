# Insights report MCP

Four new tools extend the existing authenticated server; no new auth, backend, provider, or external service was enabled.

- `get_insights_dashboard_tab`: read `management-review` report content, visible KPIs/targets, sources, definition, section notes, lock state and raw saved fields. `tab`: jt, jm, sw, all, or custom-<slug>. `view`: month/quarter/custom. For custom dates provide `report_period` to select the saved widget configuration.
- `update_insights_dashboard_tab`: one field/source cell per transaction. `mode` defaults to preview; save requires `confirm:true`. Supply `expected_before` from `raw_report` or source data (null when absent). Targets include report fields, `manual:<metric_key>`, or `note:<section_key>`.
- `manage_insights_dashboard_layout`: replace ordered `layout.tabs`, rename/hide/remove or add `custom-<slug>` reports. Removal is non-destructive. James-only. Widget edits use `update_insights_dashboard_tab` target `kpis` / `narrativeKpis`; order is array order, labels rename, width 1–4 sets desktop grid-track span (mobile remains contained).
- `list_insights_dashboard_changes`: paginated MCP mutation history with actor, target, before/after, timestamp and reversal links. Supply `revert_change_id` to the original write tool; the transaction rejects stale reversals.

`get_dashboard_tile_values` also accepts `dashboard_id: management-review` and `tab`; custom date configurations use the dedicated getter. Dashboard discovery includes carousel tabs and maps the logical grid ID to its saved ID.

## Write boundaries
- Membership and workspace scoping are verified using the authenticated caller, not a user ID input or privileged key.
- The narrowly scoped database function uses the same company-member authorization as the existing `save_fpa_dashboard_config` RPC. Manual values and notes keep their existing member-write boundaries. Direct table access is not broadened. History is browser-read-only.
- Live/calculated KPI actuals cannot be overwritten. JM source workbook cells and SW utilization/hour source cells remain editable; these shared source edits can affect other dashboards.
- Master Plan targets remain available through the existing audited `upsert_master_plan_targets`; no calculated plan outputs are made writable.
- Report submissions/notifications are not actions of these tools; nothing sends emails or creates tasks.
- Narrative attachment references can be edited; binary upload handling is unchanged.
- Collaboration comment/thread mutations are not yet exposed by these four tools. New history covers MCP edits only; historical UI snapshots remain in `qir_report_versions`.
- Runtime-clock TTM templates, generic custom formulas and non-shared embedded widget resolvers may return null with an explicit reason. This is not a zero-revenue result or a claim of complete live resolver parity.

## Publication
Manifest extraction validates the local catalog, not hosted availability. Republish the app, then refresh/reconnect Claude to use the new revision.

## Verification
Focused rules and tool tests live in `src/lib/mcp/__tests__/insightsReports.test.ts`. The isolated transaction test (`sql/insights-reports.sql`) refuses every database except `insights_report_test`; do not run it against the shared application database. It covers save/read-back, audit, revert, stale changes, calculated rejection, confirmation, submission locks, unauthorized access and tenant isolation.

Executed: 217 connector tests passed before final TTM addition; focused rerun and final checks are recorded in the roadmap. Signed-in Q3 2026 JT/JM/SW KPI values matched the app. A live dry-run RPC returned preview without saving. Temporary PostgreSQL save/revert/lock/isolation assertions passed. Desktop 1530×845 and mobile 390×844 report navigation inspected; existing mobile app-header overlap remains. No production values or communications changed.
