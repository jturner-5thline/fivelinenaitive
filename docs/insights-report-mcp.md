# Insights report MCP

## November 29 guarded-save update

James authorized live saves on the five tools below while keeping QuickBooks and Harvest immutable. His existing daily database backup was confirmed as **2026-11-29 04:04:14 UTC**; no new backup was created by the agent. Deployment changes only function definitions, not existing rows. No live write tests, provider pulls or communications are permitted during implementation.

- `manage_insights_report_draft`: preview/edit/finalize/discard and reverse each action. Complete audit snapshots preserve the draft content, base saved report and saved report together; reversals reject intervening edits. Historical incomplete audit entries are not rewritten or treated as complete reversible snapshots.
- `set_insights_metric_override`: preview/save/remove a separate flagged alternative for known non-provider sources only. QuickBooks, Harvest, mixed-source, formula/template and unknown-lineage tiles are blocked both in the MCP handler and the transaction, including on revert. Utilization is conservatively excluded because its source can be provider-derived. Brand Awareness inputs, Debt stage metrics and FinServ client count/MRR remain eligible.
- `set_insights_report_lock`: read/preview/save submitted/draft state and reverse it; James-only, no submission email.
- `manage_insights_formula`: preview/save/reverse definitions; nested AST validation allows source reads but no executable or provider-write nodes. Definitions referenced by submitted reports cannot change.
- `manage_insights_page`: read/preview/save/reverse Agenda and saved widget-grid layout. Duplicate grid IDs, fractional coordinates and out-of-bounds sizes are rejected.
- Each save requires explicit confirmation and `expected_before` from a read/preview (including explicit null for an absent value). Revert uses the original audit's expected state atomically. Save activation fails closed until the matching server guard revision is deployed.
- `refresh_insights_data` remains freshness-only. QuickBooks and Harvest refresh/re-pull requests fail even with confirmation. The shared MCP client rejects non-read Data API access to `quickbooks_*`, `qbo_*` and `harvest_*`, as well as provider-named function/RPC calls. No source record is editable through these tools.

### Verification
258 MCP tests passed, including 33 focused provider/save regressions; changed-file lint and automatic preview build passed. Isolated PostgreSQL tests against the exact applied functions exercise all five saves, read-back, audit/revert, preview, confirmation, stale input, invalid formulas/grids and denied identities without touching the application database. Before/after fingerprints match for company settings, submissions, formulas, Agenda, widget grids, manual inputs and report versions; live drafts, overrides and MCP audit rows remain zero. Signed-in 1580×845 browser verification confirmed installed guard revision, draft/lock/formula/Agenda dry-run responses and denied unknown-source overrides; all live writes/provider calls were blocked and no runtime errors occurred. No layout was changed, so mobile checks were not repeated. Hosted OAuth save execution is intentionally not tested against production data; publication remains a user action.

Reproduce the isolated SQL tests in a clean **insights_guard_test** database using `sql/insights-guard-fixture.sql`, then `sql/insights-guarded-saves.sql`. The fixture and assertions refuse other database names and should be run only on a local temporary PostgreSQL instance. Global authenticated/anon/service_role test roles must already exist.

## Previous November 29 expansion — historical read/preview state

James stopped further data-impacting work. No production reports, accounting figures, draft rows, overrides, formulas, locks or Agenda records were changed during verification; no provider sync or communications ran. Three additive database changes were applied before that instruction, adding empty draft/override stores, read-only unified history and narrow operation functions. The later repair migration was declined and was not executed. Automatic draft UI changes were removed; existing report UI behavior was restored. No new services or dependencies were enabled.

### New tools
- `list_insights_report_versions`: reads original retained snapshots by exact UI report key, including full content, author and date.
- `manage_insights_report_draft`: reads separate drafts and previews edits/finalization/discard; **live mutations are disabled**.
- `set_insights_report_lock`: reads submission status and previews lock changes; **live mutations are disabled**.
- `set_insights_metric_override`: previews alternatives for known non-accounting sources; **live mutations are disabled**, so no override flags have been enabled in the UI.
- `manage_insights_formula`: reads or previews app-formula definitions; **live mutations are disabled**.
- `manage_insights_page`: reads/previews Agenda editor JSON and existing widget-grid positions/sizes; **live mutations are disabled**.
- `refresh_insights_data`: reads freshness/history only; **provider refresh is disabled** because a pull changes local caches.

Existing tools remain available with their established confirmation/permissions. The shared OAuth Data API client now rejects any non-read request to `quickbooks_*` or `qbo_*` tables. Report validation checks old and new source bindings so an accounting tile cannot become manual by stripping its source metadata. Accounting and unknown-lineage overrides are not enabled. This is server-side enforcement, not only tool copy; it does not promise a completed audit of every possible indirect source dependency in the application.

### JT missing-period finding
UI and connector use identical keys in `company_settings.fpa_dashboard_config`. October 2026, November 2026 and Q4 2026 have no saved JT blob and are also empty in the signed-in preview. Q3 2026 is populated and locked; the actual caller-scoped connector reader returned 2,908 narrative characters and six KPI values: 18, 3, $92,000,000, $15,500,000, 2, $9,800,000. The UI displayed its saved narrative. No prior period was copied into a missing period. In-memory edits are inaccessible to remote MCP until a separate draft store is safely enabled.

### Remaining gaps / blockers
- Automatic draft UI saving and override UI flags remain outside this update. The five MCP save tools above are now authorized; production write tests remain prohibited and provider pulls remain disabled.
- Embedded full dashboards/charts and generic QuickBooks/HubSpot tile sources still require canonical server fetch/compute extraction; missing caches or unsupported sources remain explicit null with a reason, never fabricated zero. Both specialized templates now have readers (TTM and Sales & Clients); deal scalar/chart reductions and report formula reads were extended.
- Formula source/widget references and deal fields can be resolved; raw accounting field formulas without an exact shared resolver are explicitly unavailable. Formula tile rendering in the existing UI has not been redesigned.
- Forecasts/Key Metrics and other code-defined tabs/widgets cannot yet be added/removed/renamed via the grid store. Grid IDs are reconciled with code-defined widget inventories. Collaboration comments remain separate and unsupported for edits.
- Custom-range report reads use their own exact key; `report_period` optionally borrows a saved configuration. Custom-range editing/UI selection is not fully implemented or verified.
- The existing published MCP revision is unchanged until republish and connector refresh. No publish was run.

### Verification in this expansion
234 connector tests passed, including 16 new no-write/provenance/date/formula regression tests; the final 31-test report/guard rerun passed. The broader application suite was cancelled before completion and has no reported result. Changed-file lint and automatic type/build passed. Signed-in preview checked at 1530×845 and 390×844 with browser write requests blocked; November/Q4 empty, Q3 populated/locked, no runtime errors. Mobile app header overlap is pre-existing. Production readback confirmed zero new draft/override/audit rows. The first new transaction definitions compiled in an isolated PostgreSQL database before application; later live mutation/revert/tenant flows were not exercised after the stop instruction. This expansion is **implemented partially, not fully verified or complete**.

Four new tools extend the existing authenticated server; no new auth, backend, provider, or external service was enabled.

- `get_insights_dashboard_tab`: read `management-review` report content, visible KPIs/targets, sources, definition, section notes, lock state and raw saved fields. `tab`: jt, jm, sw, all, or custom-<slug>. `view`: month/quarter/custom. For custom dates provide `report_period` to select the saved widget configuration.
- `update_insights_dashboard_tab`: one field/source cell per transaction. `mode` defaults to preview; save requires `confirm:true`. Supply `expected_before` from `raw_report` or source data (null when absent). Targets include report fields, `manual:<metric_key>`, or `note:<section_key>`.
- `manage_insights_dashboard_layout`: replace ordered `layout.tabs`, rename/hide/remove or add `custom-<slug>` reports. Removal is non-destructive. James-only. Widget edits use `update_insights_dashboard_tab` target `kpis` / `narrativeKpis`; order is array order, labels rename, width 1–4 sets desktop grid-track span (mobile remains contained).
- `list_insights_dashboard_changes`: paginated MCP mutation history with actor, target, before/after, timestamp and reversal links. Supply `revert_change_id` to the original write tool; the transaction rejects stale reversals.

`get_dashboard_tile_values` also accepts `dashboard_id: management-review` and `tab`; custom date configurations use the dedicated getter. Dashboard discovery includes carousel tabs and maps the logical grid ID to its saved ID.

### Dashboard tile sections (December 2 update)
- Every tile now carries `section` (`sales`, `other-metrics`, `kpis`, `sales-model`). Ratio tiles return `numerator` and `denominator` in `details`; null values carry `no_data_reason`. All three views (month, quarter, custom from/to) are supported.
- `consolidated-debt-pipeline` adds the Other Metrics section: Signed to Submission, Signed to Terms Issued, Signed to Terms Signed, Submission to Terms Signed, Submission to Closed (trailing 12 months, deal-count basis, $ basis in details), Total Revenue Opportunity (live snapshot, same for every period), Terms Conversion Rate and Avg. Term Sheets / Deal (period cohort, America/Chicago day bounds).
- `lender-intelligence` returns Active Lenders (distinct funding sources for the whole requested period, so a custom range is one de-duplicated count) and New Qualified Lenders (label as shown on the page; the dashboard's `get_new_qualified_lenders` RPC, which ignores bulk-import batches). Period bounds use America/Chicago.
- Calculations are shared with the dashboards in `src/lib/dashboardTiles/` (`debtConversion.ts`, `termsConversion.ts`, `lenderIntelligence.ts`). The Lender Intelligence page previously read only its first 1,000 funding-source and deal rows; it now pages through all rows via the shared loader, so the page and the connector show the same counts.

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
