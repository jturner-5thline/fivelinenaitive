# Roadmap

## QuickBooks corrections
- [x] Weekly P&L history refresh, complete paging and deletion checks are live (backend only); 2026 P&L re-fetched; removal switched off.
- [ ] James to approve the dry-run list of rows to remove. Parent bills (21) and Debt bills (45) exceed the safety stop, so they need an approved one-time removal.
- [ ] Found, not changed (needs James's yes): journal entries, credit memos, deposits, transfers, purchase orders and estimates copy only on manual Sync; deletions of other record types are not detected; some screens and assistant answers read only the first 1,000 rows; finance P&L table date ranges fetch once; stored balance sheet and cash flow months are never re-fetched.

## Deal page lost work
- [x] Deal Memo, calendar edit, starred contact and open notes no longer overwrite saved work. Mocked tests pass; no real record edited.
- [ ] Publish so the live site gets the fix — James will publish.
- [ ] Same problem seen in Deal write-up autosave, call Q&A redraft, email-suggested note updates, memo approval after a failed save — needs James's decision.

## Insights report Submit
- [x] Submit / Resubmit saves unsaved changes first and locks only if the save worked. Tests with mocked saving and email pass; no real Submit or Save clicked.
- [ ] Publish so the live site gets the fix — James will publish.

## Grayed-out controls (5th Line)
- [x] 12 controls inactive for 5th Line only, switches in src/lib/grayedOutControls.ts. Tests and preview with saves and syncs blocked pass.
- [ ] Publish so the live site shows them grayed — James will publish.
- [ ] "Published on FLEx" switch on Write Up is still active (not on the list) — needs James's decision.

## Master Plan Debt Schedule
- [x] Debt Schedule under OPEX & Partner Comp (per plan), Debt Service calculated with manual override, connector 0.16.0, save rules live (0154); saved Debt Service rows unchanged. Tests, throwaway-database checks and preview at 1280x1800 and 390x844 with saves intercepted pass. No real save or live Claude request made.
- [ ] Publish and refresh the Claude connector — James will publish.
- [x] Plan targets now need workspace membership for every write and cannot be moved between workspaces (0155, live); 0 rows showed misuse. Test: supabase/tests/insights_metric_targets_workspace_access.sql.

## Workspace access gaps found, not changed
- [x] Self-add to another workspace closed (0156, live): only the creator of a memberless workspace can add themselves, as owner. Test: supabase/tests/company_members_self_add.sql.
- [x] Step 1: new password sign-ups must confirm their email (live setting); sign-up and sign-in messages and the late-confirmation admin notice updated in the app.
- [ ] Publish so the live site shows the new messages and notifies admins of late confirmations — James will publish.
- [ ] Step 2: several rules still trust any `@5thline.co` address; base them on 5th Line membership — needs James's yes, not started.
- [ ] Add the Try Demo button back to the login page later (removed temporarily at James's request; it was in src/pages/Auth.tsx up to commit e81657918).
- [ ] Other tables whose write rules check only the user, not the workspace (listed to James) — needs James's yes.

## Master Plan Brand Awareness tab
- [x] Single-plan tab with 14 rows, editable cadence, rollups; connector read/write (0.15.0); cadence table and save rules live (0153). Tests, throwaway-database checks and preview at 1280x1800 and 390x844 with saves blocked pass; no targets written.
- [ ] Publish and refresh the Claude connector — James will publish.

## Master Plan cash balance and channel revenue rows
- [x] Adjusted Free Cash Balance (Consolidated), editable Ending Cash Balance, Channel Revenue (net of partner share) with YTD; screen, connector (0.14.2), save rules live (0152). 543 plan/connector tests, 11 throwaway-database checks and preview at 1280x1800 with saves intercepted pass; saved figures unchanged. No real save or live connector call made.
- [ ] Publish and refresh the Claude connector — James will check the preview and publish.

## Debt Advisory first-ever closing
- [x] Shared lifetime first closing for Deals Closed, Dollars Funded, averages, trends, report values and connector; all history paginated and synthetic dates only for missing history. No stored data changes.
- [x] Read-only Jan 2025–Dec 2026 comparison and signed-in desktop YTD count/date drilldown verified.

## Weekly Cash Flow expand/collapse controls
- [x] Separate top-right Expand All and Collapse All buttons cover both main sections and nested groups, using existing styling and wrapping on phones. All 51 Cash Flow tests, new-test lint, automatic compilation and diff checks pass; signed-in 1280×1800 and 390×844 preview interactions pass with unchanged Ending Cash. Existing unrelated lender-note read errors remain; no financial records changed, no dependencies removed, no publication performed.

## Cash Flow forward range
- [x] Restore the selected Weeks Future range up to 12 weeks and generate missing future weeks. All 53 Cash Flow/connector tests pass, including horizon, existing-week parity and range interaction regressions; automatic build OK. Signed-in preview checks at 1280×1800 and 390×844 verify 0/3/8/12 weeks and the cap; original Beginning Cash, Net Change and Ending Cash cells match. No financial records changed; published site unchecked. New/updated tests lint clean; existing production-file lint failures match the original versions.

## Cash Flow by bank account and transfers
- [x] By bank account table, category default accounts, one-record planned transfers, connector include_account_breakdown (0.12.0). Combined weekly figures identical before and after on live data; 17 scheduled cash-in rows moved to 5LFS 0661 / 5LCA 2681.
- [ ] Saving a real transfer in the preview was not exercised (saves were intercepted to protect live finance data).
- [ ] Publish and refresh the Claude connector — needs the user to publish.

## Lender responsiveness history
- [x] Email event history, deal-lender timing, dated scorecard copies and monthly figures (backfilled, append-only); two Lender Intelligence tiles with admin rebuild; connector tiles and as_of (0.11.0). Scorecards and existing rows unchanged (fingerprints match); Dec 7 benchmark reproduced from dated copies.
- [ ] Publish and refresh the Claude connector — needs the user to publish.
- [x] Automatic Sent saving deployed through the existing signed webhook for connected 5th Line mailboxes, independent of deal matching; inserts only, preserving existing emails. Six Deno regressions, isolated function compilation, new-file lint, automatic build and four deployed authentication/preflight checks pass. Existing webhook lint errors remain; real provider delivery has not been exercised, and no messages or historical import were initiated.
- [x] James confirmed that any later reply in the same thread counts, including after 30 days; existing matching rule retained.

## Collected invoice cash cap
- [x] Cap payment cash per invoice against its synced total less balance and noncash applications; retain payment dates, noncash and all other deal calculations without changing source records.
- [x] Live read-only checks confirm TNT invoice 1264 = $10,000 and deal collected = $103,000 ($12,500 reduction); nine SQL regressions and sixteen existing collected-revenue tests pass; automatic build OK. No browser check or publication performed; no source financial rows changed.

## Referral & channel partner tracking
- [x] Backend: `deals.counted_as_referral` (admin-only, audited), shared referral-credit definition, `invoice_deal_links` + matcher + review routines, `referral_partner_report`. Rolled-back database test passed (permission, audit, confirm / pick another / reject / reset, other-workspace isolation).
- [x] Screens: Sales & BD tabs Overview / Referrals & Partners / Invoice links; Unlinked partner deals under the Channel Partner pipeline; deal page searchable partner picker and Counted as referral. Signed-in preview checked at 1280x1800 and 390x844 with every save intercepted.
- [x] Connector: get_referral_partner_report, list_invoice_deal_links, suggest_invoice_deal_links, set_invoice_deal_link; counted_as_referral on update_deal / list_deals / get_deal; server 0.10.0, 197 tools.
- [x] Matcher run once for 5th Line: 335 suggestions, 245 unmatched, nothing confirmed.
- [ ] James / John to confirm invoice links (revenue is $0 until then) and backfill Counted as referral — needs their review.
- [ ] Publish and refresh the Claude connector — needs the user to publish.
- [ ] 5th Line has no synced calendar events, so BD hours come from Claap recordings only — needs calendars synced into naitive to add calendar meetings.
- [ ] Existing phone layout: the "Owners" button overlaps the Referral Sources / Channel Partners toggle at 390px — not changed in this request.

## Insights report-link navigation
- [x] Reproduced delayed settings resetting Forecasts to JT; apply each linked tab once and preserve the unsaved-change guard, including custom tabs.
- [x] Five interaction regressions pass; automatic build OK. Signed-in preview at 1530×845 and 390×844 preserves navigation with delayed, intercepted settings reads; no saved data or communications changed. Broader suite: 1203 passed, 19 unrelated failures; existing carousel lint errors remain. Published deployment not checked.

## Deal hours connector
- [x] Nine hours tools (get_deal_hours, write_deal_hours, delete_deal_hours, log_task_time, delete_task_time, get_weekly_hours_submission, update_weekly_hours_submission, recalculate_deal_hours, list_deals_missing_hours); weekly_time_entries added to describe_schema. No notes field (James's choice); missing hours = open Active Pipeline deals.
- [x] Isolated database assertions (preview, own-entry-only, other workspace, idempotent retry, legacy-total guard, all-or-nothing) and connector unit tests.
- [ ] Publish the app and refresh the Claude connector — requires user publication; hosted tools and a saved write on a real test deal are unverified (5th Line has no test deal, and saving hours emails the deal owner).
- [ ] Not supported (app has no such action): editing a task time entry, typing pre/post-signing totals directly, changing another person's hours.

## Dashboard tile connector: Other Metrics and Lender Intelligence
- [x] get_dashboard_tile_values returns the Debt Advisory Other Metrics section and a lender-intelligence dashboard (Active Lenders, New Qualified Lenders), with section on every tile; shared calculations with the pages.
- [x] Lender Intelligence page now reads all rows (was capped at 1,000): 2026 YTD Active Lenders 16 → 105, Deals Sent 3 → 17; connector and page match in the signed-in preview.
- [ ] Awaiting James's answer on keeping the Lender Intelligence page fix (built with "Fix the page too").
- [ ] Publish and refresh the Claude connector to serve the new tiles.

## Insights guarded saves and source protection
- [x] Enabled five guarded save tools and server-side QuickBooks/Harvest source protections, including complete reversible draft/finalization/discard snapshots; preview-only descriptions removed.
- [x] 258 MCP tests passed (33 focused regressions), changed-file lint and automatic build passed; exact applied functions passed all-five-save/audit/revert/isolation SQL tests. Signed-in 1580×845 read-only previews verified draft/lock/formula/page and denied unknown overrides/provider operations; no runtime errors. No live save, data migration, sync or communication ran.
- [x] User confirmed newest database backup: November 29, 2026, 04:04:14 UTC; no new backup was created by tools.
- [x] Applied function-only safeguards after isolated tests; seven live-store fingerprints unchanged and zero draft/override/audit rows verified afterward. No existing application rows changed; no new services/dependencies.
- [ ] Publish MCP revision and refresh Claude connector — app publication requires user action; new hosted MCP catalog and production save execution not verified.

## Complete Insights Claude access
- [x] Confirmed exact JT storage matches UI: Oct/Nov/Q4 missing, Q3 populated/locked; no guessed period fallback or data changes.
- [x] Added OAuth accounting-table write rejection and old/new calculated-binding checks; 234 connector tests and modified-file lint/automatic build passed.
- [x] Added seven tools in read/preview-only mode, original snapshots unified into read-only history, Sales & Clients/deal/formula readers; 176-tool manifest generated.
- [x] Removed unfinished automatic draft UI writes after James's stop; existing UI behavior restored. Zero new live draft/override/audit rows; no sync/communications. Signed-in 1530×845 and 390×844 read-only preview checked; existing phone header overlap remains.
- [ ] Persistent draft autosave and override UI flags remain outside this request; five MCP saves are newly authorized with safeguards. QuickBooks/Harvest provider refresh must remain disabled.
- [ ] Complete embedded/generic provider resolvers, all code-defined tab/widget editing, custom-range UI and collaboration edits — incomplete, additional implementation/verification requires renewed authorization for data-dependent work. Details in docs/insights-report-mcp.md.
- [ ] Publish MCP revision and refresh Claude connector — user action required; not published.

## Insights report MCP
- [x] Investigated/report findings before implementation: existing per-period database reports, dynamic KPI inventory, manual source cells and code-defined tabs.
- [x] Added four caller-scoped tools, preview/confirmed edits, tab layout and widget width/order edits, transactional audit/revert and submission locks; existing values unchanged.
- [x] Extended discovery/tile reads; 218 connector tests passed (232 total with related report tests, one pre-existing PeriodPicker assertion failed). New-file lint, automatic type/build, diff check and 169-tool manifest passed. Isolated PostgreSQL save/audit/revert/lock/isolation passed; signed-in Q3 JT/JM/SW values matched at 1530×845; 390×844 tiles checked, existing mobile header overlap remains. Live dry-run only; zero live report changes.
- [ ] Complete unsupported generic/custom/embedded-widget resolvers and collaboration-comment editing; not implemented in this pass, requires additional scoped implementation. Default/current report KPI sources are covered; missing exact TTM cache returns null without sync. Tab-layout save/reopen was not exercised against live records.
- [ ] Publish updated MCP revision and refresh Claude connector (requires user publishing).

## Master Plan TTM row placement
- [x] Remove the five calculated TTM sum rows from every KPIs & Metrics group and its MCP catalog; retain Financials calculations and all saved figures.
- [x] 208 tests passed, including an all-group placement regression; automatic build OK and diff check passed. Signed-in 1198×726 and 390×844 preview confirmed KPI efficiency rows and retained Financials sums without writes. Two existing Financials grid lint errors and existing mobile control clipping remain; published app not checked.

## BD meeting/referral correlation
- [x] Add NDA-dated referrals, unique meeting counts, meetings per referral and pair-weighted average lag to Revenue per BD Hour; deduplicate parent pairs and allow ascending/descending sorting.
- [x] 18 focused tests, affected-file lint, preview build and diff checks passed. Signed-in preview expansion/sorting and 1198×726/390×844 layouts verified without live writes; no page errors. Calculations use selected-period calendar data, not causal attribution. Published app and broader suite not checked; no dependencies removed.

## Master Plan Claude MCP
- [x] Share visible tab/row metadata with the dialog; expose all monthly/quarterly cells and derived Headcount values.
- [x] Add caller-scoped, audited batch target/headcount writes with dry-run defaults and null clears.
- [x] 223 tests passed; isolated real saves, audit, atomicity and permissions verified; signed-in local reads and backend dry run, preview tabs at 1280×1800/390×844, new-file lint, automatic type/build checks and 157-tool manifest passed. No live figures changed; existing mobile year-control clipping remains. Details in docs/master-plan-mcp.md.
- [ ] Hosted Claude revision requires republish and connector refresh; no production test writes.

## MCP extension (CRM edits, partners, uploads, lender contacts, options, Claap, fixes)
- [x] 19 new tools and 9 updated tools; 125-tool manifest extracted. New audit table and RPCs; lender-contact CRM check only on link changes.
- [x] 23 new/updated unit tests (148 MCP tests pass); rolled-back SQL run as James verified contact/company edits, lender-contact edit/delete/relink and merge preview. Claap matcher functions deployed.
- [ ] Live Claude use requires republish + connector refresh. Real merges are blocked for everyone by an existing lender_match_rules policy that reads auth.users (not changed; needs approval).

## Contact CSV generated-name fix
- [x] Prevent Full Name writes while retaining full-name-only import and existing Record ID matching.
- [x] Eight regression tests passed; signed-in 1280x1800 preview intercepted 18 existing-contact updates with no generated-name payloads and showed success. Automatic build and new-test/schema lint passed; existing affected-file lint errors remain. No live writes or dependency removals; published app, mobile and real persistence unverified.

## Harvest FinServ integration
- [x] Connect Harvest securely and verify read access.
- [x] Add tenant-scoped January 2024 onward sync, status and manual refresh; 11,746 entries imported and status persisted after refresh.
- [x] Wire FinServ billable-hours ratios, monthly tracking, details and logged-hour team utilization; remove placeholder Harvest chart data.
- [x] Eight Vitest and two Deno tests passed; new-file lint and automatic build passed. Signed-in desktop/phone charts and entry drawer verified; broader suite retains 18 unrelated failures and existing affected-file lint errors. No communications or unrelated records changed. Manual refresh only; published app and cross-tenant live sessions unverified. Details in docs/harvest-finserv.md.

## Monthly entity headcount
- [x] Add tenant-scoped monthly unit headcount storage and Insights editor with year navigation, totals, save/discard and fractional values.
- [x] Verified calculations, editor access boundaries and save/failure interactions with automated tests; signed-in 1280x1800 and 390x844 preview checked save, refresh/reopen and year navigation using intercepted writes only. Database schema/policies verified read-only; no live records changed.
- [ ] Live persistence verification requires approved test records; published UI and unauthorized database writes remain untested.

## MCP deal contacts, companies and aliases
- [x] Add caller-scoped, transactional and idempotent contact/alias tools with deal activity attribution; extend company updates and deal reads without changing omitted-field behavior.
- [x] 22 new / 116 MCP tests and isolated SQL assertions passed; focused lint and automatic preview type/build passed, with three existing unrelated get_deal lint errors. Extracted 100-tool catalog with all fields; no live records changed or services newly enabled. Details in docs/mcp-deal-relationships.md.
- [ ] Hosted new-tool verification requires app republishing and Claude connector refresh; managed MCP cannot deploy individually.

## TTM revenue per deal hour
- [x] Added period-aligned monthly/quarterly rolling TTM bars using Capital Advisors invoice totals and Active/In Development deal hours, with matching deal drilldowns.
- [x] 17 new calculation, pagination, isolation and interaction tests passed; new-file lint passed, dashboard lint has only two existing warnings, automatic preview build passed. Signed-in 1280x1800 and 390x844 preview verified bars, period controls, detail closing/reopening and refresh without writes; Q3 2026 reconciled to $697,750 / 347.3 hours = $2,009/hr. No runtime errors or failed metric reads; published site not checked.

## Funding source quick type filters
- [x] Add clean single-select type buttons above the directory using shared options and filter state; All or re-click clears only types.
- [x] Six new interaction tests and five spreadsheet tests passed; new-file lint and automatic preview build passed. Signed-in 1280x1800 and 390x844 preview verified type switching, reset and sheet synchronization without record writes. Existing affected-file lint errors and mobile header/list clipping remain unrelated; published site not checked.

## MCP deal pipeline moves
- [x] Extend update_deal with target-pipeline stage validation and transactional pipeline/stage/history/activity changes, preserving the omitted-pipeline path.
- [x] Eight new tests/all 87 MCP tests, isolated permission/atomicity checks, targeted lint and automatic build passed; regenerated 96-tool manifest without live deal writes. Verification details in docs/mcp-deal-pipeline-moves.md.

## Open Items MCP writes
- [x] Confirmed and reported JSON status, completion semantics, supported priorities, unused assignment text, active-list ordering and activity_logs behavior; lender_id references deal_lenders.
- [x] Added caller-scoped list/create/update/batch tools, transactional metadata/idempotency/note handling and activity attribution without changing the table; Requested/Received/Submitted inputs and incomplete-only filter confirmed by user.
- [x] 23 new / 76 MCP tests, isolated SQL isolation/audit assertions, focused lint and automatic type/build passed. Odie linked/unlinked creation, retry, completion, notes and archive persisted in signed-in 1280x1800 preview; all four test items archived, no communications. Full suite 571 passed/18 existing failures; full lint retains existing errors. Details in docs/open-items-mcp.md.
- [ ] Hosted MCP OAuth acceptance requires republish and Claude connection refresh; 95-tool manifest generated with strict schemas. Existing Cloud/OAuth reused, SDK upgraded for required strict validation; no dependencies removed.

## Funding-source refresh MCP additions
- [x] Expand criteria confidence values without changing existing criteria.
- [x] Add caller-scoped, audited manual Claap meeting matching and paginated meeting discovery; database support applied and verified.
- [x] 14 new tests / 60 targeted MCP tests, isolated permissions/audit rollback checks, focused lint and automatic build passed; signed-in discovery and confidence dry runs verified at 1280px. Manifest contains 91 tools. Full suite: 548 passed, 18 existing failures.
- [ ] Hosted OAuth match-write acceptance — requires republish and approved test records; no live match writes or communications performed. Existing Cloud/auth reused; no services enabled or dependencies removed.

## MCP lender additions
- [x] Fixed nonexistent created_by/lender_id/status writes; use canonical tenant lender name/master_lender_id, on-deck/active defaults, timestamps, UI and deal activity feeds, explicit overrides and unique-race no-op handling.
- [x] Eleven new regression tests passed (21 targeted total); targeted lint and automatic preview build passed; extracted 49-tool catalog. Full suite: 510 passed, 18 unrelated failures; full lint retains existing widespread failures. No dependencies removed or new services enabled.
- [x] Real caller-scoped LAGO handler returned already_on_deal; signed-in 1280px Funding Sources tab inspected; database confirmed seven rows, one LAGO and zero shortlist test rows.
- [ ] Verify live SaaS Capital/Revtek adds and cleanup — blocked by email, agent and webhook insert/delete side effects in the shared production database. Mocked requested three-lender acceptance passed; no live writes performed. Hosted revised MCP requires republishing and has not been verified through an OAuth client.

## Contact company linking
- [x] Search the full tenant company directory by name and domain from both contact link entry points with pagination, loading and retry.
- [x] Add Bank of America Corporation's alternate domains and link Jason Stone only; preserve all other contacts.
- [x] Nine new regression tests and targeted lint passed; automatic type/build checks passed. Signed-in preview verified name/domain search, selection, empty results and cancel at 1280px/390px; Jason's company association persisted after refresh. No extra test writes or communications. Full suite: 496 passed, 18 unrelated failures; full lint has existing errors. Published frontend not verified.

## Claap funding-source tagging and four-year backfill
- [x] Automatically link recordings and calendar attendees to tenant-scoped funding sources and contacts, preserving manual decisions and existing deal links.
- [x] Add controlled resumable four-year discovery and quota-aware summary/transcript hydration, with start/pause/resume controls and the existing hourly wake-up.
- [x] Four Deno tests, seven isolated SQL assertions and three UI interaction tests passed; focused lint, worker check and full TypeScript check passed; signed-in status and desktop/390px controls checked without starting imports.
- [ ] Execute and verify historical import/content persistence — awaiting approval to run the production backfill; provider coverage before May 2025 remains unverified.

## Channel partner activity history
- [x] Record pipeline additions and stage moves with tenant-isolated, read-only history; backfilled eight known addition dates without changing partners or inventing prior moves.
- [x] Show dated history in partner details. Six Vitest tests, nine isolated PostgreSQL assertions, targeted lint and automatic build passed; signed-in preview opening/reopening checked at 1280px/1194px and pop-up layout at 390px, with no page errors.
- [ ] Verify a live drag/drop produces persisted history — requires approved test-record writes or an isolated hosted environment; production partner stages were not changed during testing.

## Funding Sources spreadsheet design
- [x] Match Companies/Contacts table primitives, headers, rows, selection, links and shared surface styles without changing records.
- [x] Five interaction tests passed; signed-in preview sorting, selection, detail opening and horizontal/vertical scrolling checked at 1280px, plus layouts at 1198/1920/390px. Targeted lint and automatic build passed; no records changed. Existing phone header overlap and unavailable logo asset remain outside scope.

## Header logo replacement
- [x] Replace public and workspace header logos with the supplied wordmark and matching browser icon.
- [x] Verified public and signed-in header logos at 1280px and public header at 390px; login stays in the same tab, no phone overflow, targeted lint and preview build passed. Local CDN image serving was intercepted with the uploaded asset during screenshot checks.

## Invitation approval access
- [x] Confirm invitation approval gap and reproduce denial redirect with simulated preview responses; all five Blount members currently approved.
- [x] Apply transactional invitation approval with verified-recipient, inviter/company, reuse and revocation safeguards; show retry on approval-check errors; no existing records rewritten.
- [x] Eight frontend tests and 24 isolated PostgreSQL assertions passed; desktop/phone preview checked at 1280/390px with intercepted acceptance and reopen; targeted lint and automatic build passed. Broader suite: 419 passed, 18 unrelated failures.
- [ ] Verify real invitation acceptance persistence — requires approved test records or an isolated hosted environment; production invitation writes were not exercised.

## Homepage rebuild
- [x] Update lifecycle sequence from uploaded brief; verified three ordered steps, 15px dots and desktop track endpoints at 1280/1198/820/390px; targeted lint and preview build passed.
- [x] Apply uploaded Platform brief; removed embedded pipeline preview, verified five cards and navigation at 1280/1138/820/390px, targeted lint and five existing tests passed; preview build OK.
- [x] Rebuild public homepage using the uploaded operating-system brief and shared demo modal; optional notes included in deployed enquiry email template.
- [x] Verify homepage and demo interactions at 1280px, 1139px and 390px without sending real communications; five form tests, targeted lint and preview build passed.
- [x] Replace testimonial monogram with supplied Greg Blount photo and intersected fade mask; verified at 1280/820/658/390px, lint and preview build passed. Local asset serving required hosted-image proxy during browser verification; hosted image returns successfully.
- [ ] Verify real demo email delivery — requires approval to send a test communication; intercepted requests verified instead.

- [x] Fix smart-email-ai duplicate declaration; deployed, preflight and authenticated synthetic analysis returned 200, startup/auth regression test passed; existing function lint errors remain.
- [x] Restore Open Items editor, bulk/checklist management, status and reorder controls in merged Tasks; regression tests and desktop/mobile read-only preview checked.
- [ ] Verify Open Items saves against approved test records — blocked by shared production data; no live records changed during verification.

- [x] Ensure both funding-source CSV imports create or reuse company-scoped CRM contacts and link them; 12 regression tests and build passed, CSV preview checked without live writes.
- [ ] Verify an actual import and persisted Contacts entry — blocked by shared production data; requires an approved test environment or test-record writes.

- [x] Source Deal Activity client meetings from all connected same-company calendars; verified live client meeting read, Daily chart, isolation and duplicate-counting tests.

- [x] End of Day: clicking a meeting no longer opens a follow-up task automatically
- [x] Apply the navy-to-blue app backdrop to Contacts, Deals and Queue pages
- [x] Wire Queue approval actions to real deal status changes (pending -> approved -> closed)

## Funding source matching

- [x] Phase 1 — structured matching criteria (sweet spot, geographies, financial thresholds) + backfill
- [x] Phase 2 — historical track record scoring, hard eligibility gates, visible match explanations
- [x] Phase 3 — outcome feedback loop tuning (weight calibration from recommendation outcomes)

## Calendar ingestion

- [x] Calendar is authoritative for referral meetings, with optional Claap recording/transcript enrichment.
- [x] Restrict referral calendar ingestion to the requested team-owner allowlist.
- [x] Exclude meetings with funding-source or client attendee domains, including all linked client contacts and company URLs.
- [x] Include Claap-matched client companies and all affiliated CRM contacts across every deal pipeline.

- [x] Exclude calendar events with no attendees and titles "Block"/"Blocked" from referral meeting counts

## Complete funding-source MCP editing
- [x] Expand master lender edits with atomic text modes, batches, concurrency, dry-run and provenance.
- [x] Add audited notes and related-record write tools, CRM contact linking and attachment metadata edits; preserve existing RLS limitations.
- [x] Add confirmed soft archive and atomic merge; refuse conflicts and unsupported references.
- [x] 39 MCP tests, isolated SQL permissions/rollback assertions, focused lint and automatic build passed; signed-in dry-run + 17-table schema discovery checked, 89-tool manifest extracted. Full suite 534 passed/18 existing failures; details and limitations in docs/lender-mcp-editing.md.
- [ ] Hosted OAuth write/merge acceptance — requires republish plus an isolated hosted test environment or explicit approval for consequential live test writes; no production records changed.

## Agreement terms MCP and app
- [x] Add minimum success fees, transactional audited fee tool and shared calculation.
- [x] Extend existing qualifier storage/widget with agreement metadata and atomic read/upsert tools.
- [x] 198 focused tests, isolated PostgreSQL assertions, focused lint and automatic type/build passed; signed-in desktop/phone checks used intercepted saves. 154-tool catalog extracted; schemas and verification in docs/mcp-agreement-terms.md. Full suite retains 18 unrelated failures and full lint existing errors.
- [ ] Hosted agreement-tool revision requires republish and Claude connector refresh; real OAuth write acceptance remains unverified.

## Qualifier counts and groups
- [x] Add validated counts/groups, preserve atomic saves and fix empty-before audit.
- [x] Extend widget/MCP; 206 tests, isolated PostgreSQL rollback checks, focused lint and automatic build passed; signed-in desktop/mobile saves intercepted.
- [ ] Republish, then set Lango count to 3; Censys/iunu unchanged.

## Deal-by-deal Terms Conversion Rate
- [x] Switch shared Insights/MCP calculation to equal-weight deal averages; preserve cohort, exclusions, and Avg. Term Sheets / Deal.
- [x] Updated per-deal drilldown; 313 MCP tests passed (three added regressions), automatic build/typecheck passed, changed-file lint had no errors and two existing dashboard warnings. Signed-in 1198×726 and 390×844 preview math/open/close/reopen and mobile horizontal scroll verified: 6.1% across 19 deals, no relevant request/runtime errors; no data writes, sync or communications.
- [ ] Publish the app and refresh Claude connector for hosted parity — requires user publication; published application and hosted MCP are not verified.

## Eligible-deal Average Term Sheets
- [x] Average per-deal term-sheet counts over the same eligible deals as Terms Conversion Rate; update drilldown and MCP without data writes.
- [x] 314 MCP tests passed, including eligible denominator/count/pagination regressions; changed-code lint passed with two existing dashboard warnings, automatic build passed. Signed-in 1198×726 and 390×844 preview reconciled 12 term-sheet lenders / 19 eligible deals = 0.6, with identical conversion cohort; open/close/reopen and mobile scrolling passed without relevant runtime/request failures. No records changed or dependencies removed.
- [ ] Publish and refresh Claude connector for hosted parity — requires user publication; published app/hosted MCP not verified.

## Trailing-12-month terms metrics
- [x] Terms Conversion Rate and Avg. Term Sheets / Deal use the trailing 12 calendar months ending at the selected period's end month (capped at the current month) on Insights and MCP; drilldown header shows the window.
- [ ] Publish the app and refresh the Claude connector for hosted parity — requires user publication.

## Connector: engagement delete + duplicate-dismissal lookup
- [x] `delete_lender_engagement` (single or up to 50, all-or-nothing, full-row audit) and record_id-based update/delete for "not duplicate" markings; isolated database assertions and connector tests pass.
- [ ] Publish the app and refresh the Claude connector, then delete the six Censys engagements on Collective Capital Ventures through the new tool — requires user publication.

## Lender BD meeting counts
- [x] Include non-deal lender calls in the shared calculation and Claude count, with categorized drilldowns.
- [x] 408 connector/meeting/drilldown tests passed. Signed-in 1280×1800 and 390×844 preview filters/counts/reopen verified with calendar and lender fixtures; no production writes. Modified utilities/tests lint clean; existing channel-file lint errors and unrelated preview read errors remain.
- [ ] Publish and refresh Claude for hosted parity; published app and actual live meeting counts were not verified.

## Connector calendar failures (401 Invalid token)
- [x] calendar-meetings-all verifies the token signature (deployed); connector errors now carry the real status and message. Tests pass.
- [ ] Publish and retry from Claude: confirm list_calendar_meetings and the meetings tile for 2026-08..11, then report old vs new totals for 2026-08..10 — needs a connector sign-in, not available here.

## CRM referral-company follow-up
- [x] Add validated nullable connector referral-company fields and shared form/trigger defaults.
- [x] Extend link-health reporting and backfill 2 deals (Slab, Dandelion Energy), with automatic audit rows and no outbound notices. Zero eligible deals remain; the 16 open health findings have contacts with no company.
- [x] 437 connector/form-mapping tests and rolled-back authenticated database assertions passed; desktop 1280×1800 and phone 390×844 selection/reload verified with intercepted saves. Catalog regenerated (192 tools), automatic build and connector lint passed; form lint counts unchanged from HEAD (306 errors, 21 warnings).
- [x] Broader suite: 1252 passed, 19 failures in untouched files (same pre-existing failures); no dependencies or code removed.
- [ ] Publish updated MCP schema and form changes — requires user publication; published UI and real connector writes remain unverified.

## Deal Admin reminders and escalation
- [x] Old user ID fixed at the source; 14 pending cards reassigned to James; duplicate activation rows switched off.
- [x] Daily job rewritten: one in-app digest per Deal Manager, nudge log, admin visibility after 3 nudges or urgent/high-risk. Switch ships off.
- [x] Reminders show in the header "Today" icon (badge count + list at the top of its Queue view) instead of a pop-up — user's choice.
- [ ] Turn the switch on and publish — waits for the user's go-ahead.

## Master Plan scenarios (Conservative / Operating / Reach)
- [x] Scenario column on plan targets (2,562 existing rows = conservative, values untouched), scoped uniqueness, save RPC + audit record the scenario.
- [x] Financials and Sales Dashboard tabs each have their own toggle and badge; every other reader defaults to Conservative; live Sales Dashboard switch; connector tools take `scenario` (server 0.7.0).
- [x] Plan reads are paged (the old single read stopped at 1,000 rows and hid 79 saved Financials cells in the editor).
- [x] Published at 74d1bc83a; unlock migration applied (lock constraint and both three-column unique indexes dropped). One real Operating cell saved from the preview grid, read back, cleared in the grid; conservative 2,562 rows and fingerprint unchanged. Live connector checked by dry run only (Operating accepted); a real connector save and the published UI were not exercised.

## Remove Conservative Master Plan
- [x] Moved all 2,562 figures to Operating; preservation fingerprint matches; all 1,899 historical audit records unchanged.
- [x] Scenario controls, shared readers and connector now use Operating / Reach; default Operating; shared firm rows remain shared.
- [x] Migration verified; 76 focused regressions and build pass. Read-only preview checked at 1280×1800 and 390×844. Full suite: 1,340 pass, 19 existing unrelated failures; same 23 changed-file lint errors as HEAD. Existing invalid-cell notice, mobile year clipping and unrelated lender-note request failures remain.
- [ ] Publish updated app and refresh Claude connector — requires user publication; published site and live connector not checked.

## Master Plan Sales calls
- [x] Add the Master Plan-only Sales calls row above Deals on Board, whole-number monthly entries, derived read-only quarters, separate Operating/Reach values and connector read/write support.
- [x] 80 focused tests passed; changed helper/API/test lint and automatic build passed. Signed-in 1280x1800 preview verified blank editable months and read-only quarters (Operating 9 / Reach 90 from intercepted sample months). No live figures saved; real persistence and published Claude discovery not checked.

## Qualified Referral Sources
- [x] Sales & BD tile beside New Referral Sources Added: sources added in the selected period that referred a deal on the board within 60 days of being added; list of sources behind it. Shared calculation with the connector tile `qualified_referral_sources` (server 0.10.4). 8 rule tests; signed-in preview at 1280x1800 and 390x844 with writes blocked.
- [ ] Publish and refresh the Claude connector to serve the new tile — needs the user to publish.

## Qualified Referral Sources: first deal / 90 days
- [x] Update shared page/connector calculation, labels and saved rule: first deal creation within 90 days, counted in qualification month. No existing deal/source rows changed.
- [x] 24 rule/connector tests passed; manifest regenerated (197 tools), automatic build OK. Signed-in tile/drilldown verified at 1280x1800 and 390x844 without live writes. Focused helper/connector lint passed; 7 pre-existing lint errors in screen files remain. Published site/hosted Claude not checked.

## Qualified Referral Sources: deal must reach the board
- [x] Qualifying deal must have gone on the board (NDA / Needs List Sent or later); still sent within 90 days of addition and counted in the month it was sent. Shared page/connector calculation, labels and saved rule updated (server 0.10.6).
- [ ] Publish and refresh the Claude connector — needs the user to publish.

## Off Track deal defaults (Active Deals)
- [x] Date clearing trigger, closing-date exemption and prompt, Cash Flow exclusion, Gabb Wireless cleanup (no notification), connector 0.13.0; database tests and 142 focused tests pass.
- [ ] Preview check of the status dialog, edit drawer and Cash Flow page, and the full test suite — not run (credits ran out).
- [ ] Publish and refresh the Claude connector — needs the user to publish.
- [x] Fee entries naming several deals (i-Genie, Dover Capital FinServ twins) now narrow to the one Active Deals match; none or several stays in Cash Flow. Shared by page, Insights forecast and connector.

## Master Plan Net Cashflow (James: keep for later)
- [ ] Not started. New row below Cashflow from Ops, above Ending Cash Balance: manual monthly entry, quarters sum the months, Operating and Reach, all four units. A YTD companion row is undecided.

## Claude connector: set deal status
- [x] `status` on update_deal (fresh note required, saved together, closing-date rule, app follow-up steps), connector 0.14.0; database and focused tests pass; full suite has only the 19 older failures.
- [ ] Publish (this is what deploys the connector), then refresh it in Claude — needs the user.
- [x] "Follow Up on …" task fixed for app and connector (owner name resolved, one open follow-up, failures shown, sent to Asana), connector 0.14.1; tests and a preview check with saving blocked pass.
- [ ] Publish to make the follow-up fix live — needs the user.
- [ ] James to decide whether to backfill the 192 On Hold / Archived deals with no follow-up (list in Files).
