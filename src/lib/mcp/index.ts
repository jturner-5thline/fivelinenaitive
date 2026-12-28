import manageInsightsReportDraft from "./tools/manage-insights-report-draft";
import setInsightsMetricOverride from "./tools/set-insights-metric-override";
import setInsightsReportLock from "./tools/set-insights-report-lock";
import listInsightsReportVersions from "./tools/list-insights-report-versions";
import refreshInsightsData from "./tools/refresh-insights-data";
import manageInsightsFormula from "./tools/manage-insights-formula";
import manageInsightsPage from "./tools/manage-insights-page";
import getInsightsDashboardTab from "./tools/get-insights-dashboard-tab";
import updateInsightsDashboardTab from "./tools/update-insights-dashboard-tab";
import manageInsightsDashboardLayout from "./tools/manage-insights-dashboard-layout";
import listInsightsDashboardChanges from "./tools/list-insights-dashboard-changes";
import listDealMilestones from "./tools/list-deal-milestones";
import createDealMilestone from "./tools/create-deal-milestone";
import updateDealMilestone from "./tools/update-deal-milestone";
import deleteDealMilestone from "./tools/delete-deal-milestone";
import listStageMilestones from "./tools/list-stage-milestones";
import setStageMilestone from "./tools/set-stage-milestone";
import listMilestones from "./tools/list-milestones";
import listDefaultMilestones from "./tools/list-default-milestones";
import updateDealFees from './tools/update-deal-fees';
import getDealQualifiers from './tools/get-deal-qualifiers';
import upsertDealQualifiers from './tools/upsert-deal-qualifiers';
import logLenderEngagement from "./tools/log-lender-engagement";
import deleteLenderEngagement from "./tools/delete-lender-engagement";
import listLenderEngagements from "./tools/list-lender-engagements";
import listLenderMetStatus from "./tools/list-lender-met-status";
import addLenderDealHistory from "./tools/add-lender-deal-history";
import updateLenderDealHistory from "./tools/update-lender-deal-history";
import listLenderDealHistory from "./tools/list-lender-deal-history";
import addLenderIntroPath from "./tools/add-lender-intro-path";
import updateLenderIntroPath from "./tools/update-lender-intro-path";
import listLenderIntroPaths from "./tools/list-lender-intro-paths";
import addLenderCompanyOwner from "./tools/add-lender-company-owner";
import listLenderCompanyOwners from "./tools/list-lender-company-owners";
import listWorkspaceUsers from "./tools/list-workspace-users";
import listAllLenderCompanyOwners from "./tools/list-all-lender-company-owners";
import listLenderStageEvents from "./tools/list-lender-stage-events";
import upsertLenderPerformance from "./tools/upsert-lender-performance";
import listLenderPerformance from "./tools/list-lender-performance";
import addDealCalendarItem from "./tools/add-deal-calendar-item";
import updateDealCalendarItem from "./tools/update-deal-calendar-item";
import deleteDealCalendarItem from "./tools/delete-deal-calendar-item";
import listDealQualifiers from "./tools/list-deal-qualifiers";
import addDealQualifier from "./tools/add-deal-qualifier";
import updateDealQualifier from "./tools/update-deal-qualifier";
import deleteDealQualifier from "./tools/delete-deal-qualifier";
import deleteDealLender from "./tools/delete-deal-lender";
import bulkUpsertDealLenders from "./tools/bulk-upsert-deal-lenders";
import { auth, defineMcp } from "@lovable.dev/mcp-js";
import listDeals from "./tools/list-deals";
import getFinservClientMetrics from "./tools/get-finserv-client-metrics";
import getDashboardTileValues from "./tools/get-dashboard-tile-values";
import listCalendarMeetings from "./tools/list-calendar-meetings";
import listPipelines from "./tools/list-pipelines";
import getDeal from "./tools/get-deal";
import updateDeal from "./tools/update-deal";
import bulkSetDealTypes from "./tools/bulk-set-deal-types";
import createDeal from "./tools/create-deal";
import linkDealContact from "./tools/link-deal-contact";
import unlinkDealContact from "./tools/unlink-deal-contact";
import addDealAlias from "./tools/add-deal-alias";
import removeDealAlias from "./tools/remove-deal-alias";
import addDealStatusNote from "./tools/add-deal-status-note";
import listTasks from "./tools/list-tasks";
import createTask from "./tools/create-task";
import completeTask from "./tools/complete-task";
import searchContacts from "./tools/search-contacts";
import getContact from "./tools/get-contact";
import searchCompanies from "./tools/search-companies";
import getCompany from "./tools/get-company";
import createContact from "./tools/create-contact";
import createCompany from "./tools/create-company";
import searchLenders from "./tools/search-lenders";
import getLender from "./tools/get-lender";
import updateLender from "./tools/update-lender";
import upsertLenderContact from "./tools/upsert-lender-contact";
import createLender from "./tools/create-lender";
import deleteLenderContact from "./tools/delete-lender-contact";
import addLenderAttachment from "./tools/add-lender-attachment";
import listLenderAttachments from "./tools/list-lender-attachments";
import deleteLenderAttachment from "./tools/delete-lender-attachment";
import addLenderToDeal from "./tools/add-lender-to-deal";
import updateDealLender from "./tools/update-deal-lender";
import searchDealNotes from "./tools/search-deal-notes";
import addDealNoteEntry from "./tools/add-deal-note-entry";
import getDealNote from "./tools/get-deal-note";
import listDealActivity from "./tools/list-deal-activity";
import searchDealDocuments from "./tools/search-deal-documents";
import getDealDocument from "./tools/get-deal-document";
import searchDealEmails from "./tools/search-deal-emails";
import searchDealRecordings from "./tools/search-deal-recordings";
import listDealFundingSources from "./tools/list-deal-funding-sources";
import getDailyRundown from "./tools/get-daily-rundown";
import addDailyRundownItem from "./tools/add-daily-rundown-item";
import updateDailyRundownItem from "./tools/update-daily-rundown-item";
import completeDailyRundownItem from "./tools/complete-daily-rundown-item";
import reorderDailyRundownItems from "./tools/reorder-daily-rundown-items";
import listInsightsDashboards from "./tools/list-insights-dashboards";
import getPipelineMetrics from "./tools/get-pipeline-metrics";
import getFunnelVelocity from "./tools/get-funnel-velocity";
import getRevenueMetrics from "./tools/get-revenue-metrics";
import getLenderMetrics from "./tools/get-lender-metrics";
import getMetricTargets from "./tools/get-metric-targets";
import queryInsightsDataset from "./tools/query-insights-dataset";
import describeSchema from "./tools/describe-schema";
import listReferralPartners from "./tools/list-referral-partners";
import getSalesCallsWeekly from "./tools/get-sales-calls-weekly";
import getDealHoursFees from "./tools/get-deal-hours-fees";
import getDealHours from "./tools/get-deal-hours";
import writeDealHours from "./tools/write-deal-hours";
import deleteDealHours from "./tools/delete-deal-hours";
import logTaskTime from "./tools/log-task-time";
import deleteTaskTime from "./tools/delete-task-time";
import getWeeklyHoursSubmission from "./tools/get-weekly-hours-submission";
import updateWeeklyHoursSubmission from "./tools/update-weekly-hours-submission";
import recalculateDealHours from "./tools/recalculate-deal-hours";
import listDealsMissingHours from "./tools/list-deals-missing-hours";
import getCashflowMetrics from "./tools/get-cashflow-metrics";
import getHeadcount from "./tools/get-headcount";
import getCashBalanceByEntity from "./tools/get-cash-balance-by-entity";
import listInvoiceDealLinks from "./tools/list-invoice-deal-links";
import suggestInvoiceDealLinks from "./tools/suggest-invoice-deal-links";
import setInvoiceDealLink from "./tools/set-invoice-deal-link";
import getReferralPartnerReport from "./tools/get-referral-partner-report";
import getMasterPlan from "./tools/get-master-plan";
import upsertMasterPlanTargets from "./tools/upsert-master-plan-targets";
import upsertHeadcount from "./tools/upsert-headcount";
import getHarvestMetrics from "./tools/get-harvest-metrics";
import getPerHeadMetrics from "./tools/get-per-head-metrics";
import createLenderFitAttribute from "./tools/create-lender-fit-attribute";
import updateLenderFitAttribute from "./tools/update-lender-fit-attribute";
import deleteLenderFitAttribute from "./tools/delete-lender-fit-attribute";
import createLenderDisqualification from "./tools/create-lender-disqualification";
import updateLenderDisqualification from "./tools/update-lender-disqualification";
import deleteLenderDisqualification from "./tools/delete-lender-disqualification";
import createLenderDocFlag from "./tools/create-lender-doc-flag";
import updateLenderDocFlag from "./tools/update-lender-doc-flag";
import deleteLenderDocFlag from "./tools/delete-lender-doc-flag";
import createFundingSourceAcquisitionPlan from "./tools/create-funding-source-acquisition-plan";
import updateFundingSourceAcquisitionPlan from "./tools/update-funding-source-acquisition-plan";
import deleteFundingSourceAcquisitionPlan from "./tools/delete-funding-source-acquisition-plan";
import createLenderMatchRule from "./tools/create-lender-match-rule";
import updateLenderMatchRule from "./tools/update-lender-match-rule";
import deleteLenderMatchRule from "./tools/delete-lender-match-rule";
import createLenderPassDetection from "./tools/create-lender-pass-detection";
import updateLenderPassDetection from "./tools/update-lender-pass-detection";
import deleteLenderPassDetection from "./tools/delete-lender-pass-detection";
import createLenderPassPattern from "./tools/create-lender-pass-pattern";
import updateLenderPassPattern from "./tools/update-lender-pass-pattern";
import deleteLenderPassPattern from "./tools/delete-lender-pass-pattern";
import createLenderSyncRequest from "./tools/create-lender-sync-request";
import updateLenderSyncRequest from "./tools/update-lender-sync-request";
import deleteLenderSyncRequest from "./tools/delete-lender-sync-request";
import createLenderSyncRequestDecision from "./tools/create-lender-sync-request-decision";
import updateLenderSyncRequestDecision from "./tools/update-lender-sync-request-decision";
import deleteLenderSyncRequestDecision from "./tools/delete-lender-sync-request-decision";
import createLenderDuplicateDismissal from "./tools/create-lender-duplicate-dismissal";
import updateLenderDuplicateDismissal from "./tools/update-lender-duplicate-dismissal";
import deleteLenderDuplicateDismissal from "./tools/delete-lender-duplicate-dismissal";
import createLenderHistoryWarningDismissal from "./tools/create-lender-history-warning-dismissal";
import updateLenderHistoryWarningDismissal from "./tools/update-lender-history-warning-dismissal";
import deleteLenderHistoryWarningDismissal from "./tools/delete-lender-history-warning-dismissal";
import addLenderNote from "./tools/add-lender-note";
import updateLenderNote from "./tools/update-lender-note";
import deleteLenderNote from "./tools/delete-lender-note";
import updateLenderAttachment from "./tools/update-lender-attachment";
import deleteLender from "./tools/delete-lender";
import mergeLenders from "./tools/merge-lenders";
import mergeCompanies from "./tools/merge-companies";
import updateClaapMeetingDeal from "./tools/update-claap-meeting-deal";
import updateClaapMeetingMatch from "./tools/update-claap-meeting-match";
import listLenderClaapMeetings from "./tools/list-lender-claap-meetings";
import listOutstandingItems from "./tools/list-outstanding-items";
import createOutstandingItem from "./tools/create-outstanding-item";
import updateOutstandingItem from "./tools/update-outstanding-item";
import batchCreateOutstandingItems from "./tools/batch-create-outstanding-items";
import updateContact from "./tools/update-contact";
import updateCompany from "./tools/update-company";
import addContactNote from "./tools/add-contact-note";
import addCompanyNote from "./tools/add-company-note";
import addReferralPartner from "./tools/add-referral-partner";
import updateReferralPartner from "./tools/update-referral-partner";
import removeReferralPartner from "./tools/remove-referral-partner";
import listChannelPartners from "./tools/list-channel-partners";
import getChannelPartner from "./tools/get-channel-partner";
import getCrmLinkHealth from "./tools/get-crm-link-health";
import createChannelPartner from "./tools/create-channel-partner";
import updateChannelPartner from "./tools/update-channel-partner";
import setChannelPartnerContact from "./tools/set-channel-partner-contact";
import getChannelPartnerMetrics from "./tools/get-channel-partner-metrics";
import createAttachmentUploadUrl from "./tools/create-attachment-upload-url";
import completeAttachmentUpload from "./tools/complete-attachment-upload";
import addAttachmentFromGmail from "./tools/add-attachment-from-gmail";
import addAttachmentFromDrive from "./tools/add-attachment-from-drive";
import listLenderContacts from "./tools/list-lender-contacts";
import listFieldOptions from "./tools/list-field-options";
import listUnmatchedClaapMeetings from "./tools/list-unmatched-claap-meetings";
import linkClaapMeetingToLender from "./tools/link-claap-meeting-to-lender";

// The OAuth issuer MUST be the direct Supabase host (see cloud-auth-oauth-server).
// SUPABASE_URL on Lovable Cloud is a `.lovable.cloud` proxy; the token issuer is
// `https://<ref>.supabase.co/auth/v1`. VITE_SUPABASE_PROJECT_ID is inlined at
// build time so this stays import-safe (no runtime env read at module scope).
const projectRef = import.meta.env.VITE_SUPABASE_PROJECT_ID ?? "project-ref-unset";

export default defineMcp({
  name: "naitive",
  title: "naitive",
  version: "0.14.0",
  instructions:
    "Referrals and partners: get_referral_partner_report returns the Sales & BD Referrals & Partners numbers (firm view by year and one row per referrer or channel partner firm, period_months 12 or 24). A deal is referral-credited when counted_as_referral is true, or when it is null and Sourced Via is Referral or Channel Partner; read it on list_deals / get_deal (referral_credit) and set it with update_deal counted_as_referral. Invoiced revenue comes only from confirmed invoice links: suggest_invoice_deal_links proposes a deal per QuickBooks invoice, list_invoice_deal_links shows them and set_invoice_deal_link confirms, rejects or resets one; QuickBooks data itself is never changed. Distressed Debt deals: value is Total Claim; dd_sale_type is a list (array, a single string is accepted); the fee (total_fee / expected_fee) is Our Fee x dd_expected_price, else dd_credit_bid, never value, and is null with expected_fee_tbd=true when neither is set. Deal hours: read everything with get_deal_hours; add or edit your own weekly entries with write_deal_hours and remove them with delete_deal_hours; log or delete task time with log_task_time / delete_task_time; use list_deals_missing_hours, get_weekly_hours_submission and update_weekly_hours_submission for the weekly submission; recalculate_deal_hours realigns stored totals. All hours writes preview by default (dry_run=true), deletes also need confirm=true, only your own hours can be changed, and Harvest is read-only. For deals or Deals & Dollars on the Board by lead source (e.g. Inbound), pass sourced_via to list_deals, get_pipeline_metrics or get_dashboard_tile_values (consolidated-debt-pipeline). Debt Advisory deal tiles (get_dashboard_tile_values, consolidated-debt-pipeline, plus Avg. New Deal on Board on sales-dashboard-v2) can also be filtered by Deal Type with deal_type (id or label, or \"(none)\") and deal_type_match (any | primary), or broken down for every Deal Type in one call with breakdown=\"deal_type\" (details.by_deal_type); get_pipeline_metrics by_type reports one row per individual Deal Type. To tag an existing deal, pass deal_type (ids or labels from list_field_options deals.deal_type; deal_type_mode replace | add) to update_deal; for many deals use bulk_set_deal_types (up to 200, dry_run=true by default), or, when that tool is not in your tool list, pass the same items as deal_type_updates to update_deal (dry_run=true by default, compact result); both only accept existing workspace Deal Types and log old and new values to the deal activity and audit log. QuickBooks-sourced figures are strictly read-only for Claude everywhere; never write, overwrite, or override them. Use refresh_insights_data only for an explicitly confirmed provider pull. Report drafts are separate from saved reports; inspect provenance before editing. Tools for the naitive deal-management platform. Callers act as the signed-in naitive user; all reads and writes respect the user's company scoping and access. Use `list_deals`/`get_deal` to inspect deals — `list_deals` applies NO implicit pipeline/owner/stage filter and returns deals from every pipeline the caller can see, with `total_count`/`next_offset`/`has_more` for full pagination and a `pipeline_breakdown`; pair it with `list_pipelines` (all pipelines, their stages and deal counts) to confirm coverage across pipelines — `create_deal` to add a NEW deal like the Create Deal form (dry run first, duplicate check, idempotency_key), `update_deal` to move stage, set the deal status (a status change needs a fresh notes value in the same call) or edit fields, `add_deal_status_note` to add or replace the status note on a deal (the Status Note box on the deal page), `list_tasks`/`create_task`/`complete_task` for task work, `search_contacts`/`search_companies`/`create_contact`/`create_company` for CRM lookups (both searches are paginated and accept fields=* for every column), `get_contact` for one contact's complete record plus linked company, deals, logged activities, field-level change history, AI field suggestions, attachments and funding-source/partner links, `get_company` for one CRM company's complete record plus its contacts, deals, full activity history, attachments, team, contact-match history, parent/child companies, linked funding sources and tasks, `search_lenders` (paginated directory search, fields=* returns every master_lenders column), `get_lender` (one funding source's complete record plus contacts, notes, attachments, change history and linked deals), `update_lender` (partial write to master_lenders columns — criteria, deal size, industries, geographies, referral terms and the LEGACY single contact_name/contact_title/contact_phone columns — audited per field), `upsert_lender_contact` (add or update one entry in the SEPARATE multi-contact `lender_contacts` list, with automatic single-primary enforcement; not interchangeable with `update_lender`), `create_lender` (add a NEW funding source; rejects duplicate names — use `update_lender` for existing ones), `delete_lender_contact` (remove a duplicate/wrong lender_contacts row, confirm required), `add_lender_attachment`/`list_lender_attachments`/`delete_lender_attachment` (funding-source documents such as NDAs, one-pagers and referral agreements) and `add_lender_to_deal` for the funding-source directory, `list_deal_funding_sources` to read the lenders attached to a specific deal (matches the deal's Funding Sources tab), and — for deep deal context — `search_deal_notes`, `get_deal_note` (read one note's full content), `add_deal_note_entry` (prepend/append an entry to a Deal Space note such as \"Q&A Notes\", creating it if missing, with idempotency_key dedupe — never overwrites), `list_deal_activity`, `search_deal_documents`, `get_deal_document`, `search_deal_emails`, and `search_deal_recordings` to retrieve notes, timeline events, files, email history, and meeting transcripts scoped to a specific deal. Daily rundown tools (`get_daily_rundown`, `add_daily_rundown_item`, `update_daily_rundown_item`, `complete_daily_rundown_item`, `reorder_daily_rundown_items`) manage the personal dashboard rundown — access is restricted to jturner@5thline.co and enforced at the database (RLS) and edge-function layers. Insights analytics tools give full read access to everything on the Insights page: `list_insights_dashboards` enumerates dashboards, saved widget layouts, and custom formula metrics; `get_pipeline_metrics` returns deal-pipeline aggregates (value, fees, counts) broken down by stage, status, type, manager, owner, pipeline, and month for any timeframe; `get_funnel_velocity` returns stage conversion and time-in-stage analytics; `get_revenue_metrics` returns QuickBooks invoiced revenue by month/customer/entity plus P&L snapshots; `get_lender_metrics` returns funding-source funnel analytics; lender email responsiveness by period is get_dashboard_tile_values dashboard lender-intelligence (tiles avg_lender_response_time, lender_reply_rate; stored emails only, pct_backfilled says how much is back-filled), and list_lender_performance returns current scorecards with structured responsiveness fields, or past ones with as_of (scorecard responsiveness was loaded from outside naitive and is not recomputed from those email events); `get_metric_targets` returns Master Plan targets and manual inputs for plan-vs-actual comparisons; and `query_insights_dataset` is a read-only, fully paginated escape hatch over every underlying dataset (including deal write-ups, memos, checklists, attachments, financials and ownership). Use `describe_schema` first to discover exact column names and allowed enum values, then `list_deals` with fields=* to extract complete deal records in bulk across all pipelines. `list_referral_partners` (read-only) returns the contacts in the Referral Source pipeline (Nurturing, Tier 3, Tier 2, Tier 1) with name, email, title, company, stage, stage-entered date, last updated and owner, plus per-stage counts and a missing-email count — use it to build email lists. `get_sales_calls_weekly` returns the weekly Sales Calls count (Debt or FinServ) shown on the Sales Dashboard. `get_deal_hours_fees` returns Hours & Fees per deal (retainer, milestone, success fee %, closing fee, total fee, pre/post-signing hours, revenue per hour, optional weekly logged hours) with per-pipeline and overall rollups. `get_headcount` returns monthly headcount by entity plus firm total; `get_cash_balance_by_entity` returns month-end cash per QuickBooks entity (Total Bank Accounts on the stored balance sheet, Jan 2025 onward, current month as month-to-date, no estimates); `get_harvest_metrics` returns Harvest hours, utilization, and FinServ revenue/gross-profit/profit per billable hour; `get_per_head_metrics` returns rolling TTM revenue and gross profit per head (debt, finserv or firm); `get_finserv_client_metrics` returns point-in-time FinServ Active Clients and Total MRR per month/quarter/year matching the dashboard. All of them apply the same global test-deal exclusions and RLS scoping as the UI. Deal funding-source history: `add_lender_to_deal` accepts per-lender `lenders` with status_date; `update_deal_lender` can set status timestamps, selected_contact_id and preserve_timestamps; `delete_deal_lender` (confirm + reason) removes a deal link; `bulk_upsert_deal_lenders` loads up to 500 rows with dry_run (default true). Agreement terms: `update_deal_fees` partially edits fees and contract dates (null clears; dry_run defaults true; optimistic concurrency and audit); `get_deal_qualifiers` reads the agreement; `upsert_deal_qualifiers` atomically replaces agreement settings and criteria (verbatim text, optional is_met, dry_run defaults true, expected_updated_at). Never write derived total or closing fees. Always obtain explicit approval before writes. Deal Qualifiers (agreement requirements that trigger the milestone fee): `list_deal_qualifiers`, `add_deal_qualifier`, `update_deal_qualifier` (edit text, check/uncheck via is_met, reorder), `delete_deal_qualifier` (confirm required); writes require explicit user approval. Open Items: `list_outstanding_items`, `create_outstanding_item`, `update_outstanding_item`, and `batch_create_outstanding_items` manage the Deal Space widget. Status inputs are requested (Requested, default), received (Received), submitted (Submitted); priorities normal (default), high, urgent. open_only means incomplete (not both received and submitted), unlike the item-type UI tab. lender_id is deal_lenders.id, not master_lenders.id. assigned_to is opaque text, currently unused in the widget. Writes require explicit user approval. Metadata idempotency keys cannot be changed; archived duplicates return existing rows. Append notes preserves history; no delete tool or email action. Use offset for listing pagination. CRM edits: `update_contact`/`update_company` (partial, audited, dry_run, expected_updated_at, append/prepend for description/notes) and `add_contact_note`/`add_company_note` (idempotency_key prevents duplicates). Referral Source pipeline: `add_referral_partner`/`update_referral_partner`/`remove_referral_partner` (contacts enter at Nurturing; Tier 3/2/1 are computed from referred deals), and `list_referral_partners` now includes sources without email (has_email:false). Channel Partners (BD page, separate from referral sources): `list_channel_partners`, `get_channel_partner`, `create_channel_partner`, `update_channel_partner`. Files: `create_attachment_upload_url` + `complete_attachment_upload` for real files up to 20 MB on a lender, deal, contact or company, or `add_attachment_from_gmail` / `add_attachment_from_drive` to fetch server-side; duplicates (same name and size) are skipped. `list_lender_contacts` returns lender_contacts row ids; `upsert_lender_contact` updates a same-email/same-name contact instead of duplicating (force_create overrides) and only checks the CRM company when crm_contact_id changes. `list_field_options` returns allowed dropdown values; `create_lender`/`update_lender` reject unknown option values unless allow_new_options:true, and `update_lender` supports array_mode add/remove. Claap: `list_unmatched_claap_meetings`, `link_claap_meeting_to_lender`, batch `update_claap_meeting_match` (updates[] up to 25), `update_claap_meeting_deal` (change or clear a meeting's deal link), and `list_lender_claap_meetings` match_status confirmed/suggested/none. `merge_lenders` supports dry_run. `merge_companies` merges duplicate CRM companies into one kept company (keep_company_id plus up to 50 duplicate company ids): dry_run defaults to true and returns what would move plus conflicts; the real merge needs dry_run:false and confirm:true, is audited and cannot be undone. `query_insights_dataset` returns compact columns on wide tables by default (columns=\"*\" for all) and supports or_groups. Deal Calendar: `add_deal_calendar_item` (idempotency_key dedupe, created flag), `update_deal_calendar_item`, `delete_deal_calendar_item` (confirm required). Funding-source relationship data (writes are caller-scoped, audited and accept an optional idempotency_key): `log_lender_engagement` upserts lender_engagements by (source, external_ref, lender_id) and needs lender_id, activity_type, occurred_at, source and external_ref (pass contact_id to show it on a contact page); `delete_lender_engagement` permanently removes a wrongly logged lender_engagements row (engagement_id, or engagement_ids for up to 50 all-or-nothing; confirm:true required; author or admin only; the full deleted row is kept in lender_audit_logs with source and change_reason); `list_lender_engagements` and `list_lender_met_status` read the log and met summary; `add_lender_deal_history` writes outside deals and needs borrower_name, source_type, source_ref and evidence_grade (duplicates return the existing row), `update_lender_deal_history` edits or confirms/rejects one, `list_lender_deal_history` reads them; `add_lender_intro_path` needs path_type, evidence_type, evidence_ref (unless manual) and one from_* value, `update_lender_intro_path` edits or confirms/rejects, `list_lender_intro_paths` reads; `add_lender_company_owner` inserts only crm_company_team rows for the lender's CRM company (needs lender_id and a workspace user_id) and `list_lender_company_owners` reads them with the read-only relationship_owners note. No tool writes contact owners. Channel partners: get_channel_partner returns Next check-in (next_activity_at, from open tasks), last contact, contacts with primary/newsletter flags, open tasks and linked deals; link a task with create_task channel_partner_id and a deal with create_deal/update_deal channel_partner_id (list_deals filters by it); set_channel_partner_contact sets the primary contact and newsletter flag; get_channel_partner_metrics gives Trial/Engaged partner counts and partner-sourced deals for the trailing and prior 3 months.",
  auth: auth.oauth.issuer({
    issuer: `https://${projectRef}.supabase.co/auth/v1`,
    acceptedAudiences: "authenticated",
  }),
  tools: [
    createDeal, manageInsightsReportDraft, setInsightsMetricOverride, setInsightsReportLock, listInsightsReportVersions, refreshInsightsData, manageInsightsFormula, manageInsightsPage, getInsightsDashboardTab, updateInsightsDashboardTab, manageInsightsDashboardLayout, listInsightsDashboardChanges, updateDealFees, getDealQualifiers, upsertDealQualifiers, logLenderEngagement, deleteLenderEngagement, listLenderEngagements, listLenderMetStatus, addLenderDealHistory, updateLenderDealHistory, listLenderDealHistory, addLenderIntroPath, updateLenderIntroPath, listLenderIntroPaths, addLenderCompanyOwner, listLenderCompanyOwners, listWorkspaceUsers, listAllLenderCompanyOwners, listLenderStageEvents, upsertLenderPerformance, listLenderPerformance,
    getMasterPlan,
    upsertMasterPlanTargets,
    upsertHeadcount,
    listDeals,
    getDashboardTileValues,
    listCalendarMeetings,
    listPipelines,
    getDeal,
    updateDeal,
    bulkSetDealTypes,
    linkDealContact,
    unlinkDealContact,
    addDealAlias,
    removeDealAlias,
    addDealStatusNote,
    listTasks,
    createTask,
    completeTask,
    searchContacts,
    getContact,
    searchCompanies,
    getCompany,
    createContact,
    createCompany,
    searchLenders,
    getLender,
    updateLender,
    upsertLenderContact,
    createLender,
    deleteLenderContact,
    addLenderAttachment,
    listLenderAttachments,
    deleteLenderAttachment,
    addLenderToDeal,
    updateDealLender,
    searchDealNotes,
    addDealNoteEntry,
    getDealNote,
    listDealActivity,
    searchDealDocuments,
    getDealDocument,
    searchDealEmails,
    searchDealRecordings,
    listDealFundingSources,
    getDailyRundown,
    addDailyRundownItem,
    updateDailyRundownItem,
    completeDailyRundownItem,
    reorderDailyRundownItems,
    listInsightsDashboards,
    getPipelineMetrics,
    getFunnelVelocity,
    getRevenueMetrics,
    getLenderMetrics,
    getMetricTargets,
    queryInsightsDataset,
    describeSchema,
    listReferralPartners,
    getSalesCallsWeekly,
    getDealHoursFees,
    getDealHours,
    writeDealHours,
    deleteDealHours,
    logTaskTime,
    deleteTaskTime,
    getWeeklyHoursSubmission,
    updateWeeklyHoursSubmission,
    recalculateDealHours,
    listDealsMissingHours,
    getCashflowMetrics,
    getHeadcount,
    getCashBalanceByEntity,
    listInvoiceDealLinks, suggestInvoiceDealLinks, setInvoiceDealLink, getReferralPartnerReport,
    getHarvestMetrics,
    getPerHeadMetrics,
    getFinservClientMetrics,
    createLenderFitAttribute,
    updateLenderFitAttribute,
    deleteLenderFitAttribute,
    createLenderDisqualification,
    updateLenderDisqualification,
    deleteLenderDisqualification,
    createLenderDocFlag,
    updateLenderDocFlag,
    deleteLenderDocFlag,
    createFundingSourceAcquisitionPlan,
    updateFundingSourceAcquisitionPlan,
    deleteFundingSourceAcquisitionPlan,
    createLenderMatchRule,
    updateLenderMatchRule,
    deleteLenderMatchRule,
    createLenderPassDetection,
    updateLenderPassDetection,
    deleteLenderPassDetection,
    createLenderPassPattern,
    updateLenderPassPattern,
    deleteLenderPassPattern,
    createLenderSyncRequest,
    updateLenderSyncRequest,
    deleteLenderSyncRequest,
    createLenderSyncRequestDecision,
    updateLenderSyncRequestDecision,
    deleteLenderSyncRequestDecision,
    createLenderDuplicateDismissal,
    updateLenderDuplicateDismissal,
    deleteLenderDuplicateDismissal,
    createLenderHistoryWarningDismissal,
    updateLenderHistoryWarningDismissal,
    deleteLenderHistoryWarningDismissal,
    addLenderNote,
    updateLenderNote,
    deleteLenderNote,
    updateLenderAttachment,
    deleteLender,
    mergeLenders,
    mergeCompanies,
    updateClaapMeetingMatch,
    updateClaapMeetingDeal,
    listLenderClaapMeetings,
    listOutstandingItems,
    createOutstandingItem,
    updateOutstandingItem,
    batchCreateOutstandingItems,
    updateContact,
    updateCompany,
    addContactNote,
    addCompanyNote,
    addReferralPartner,
    updateReferralPartner,
    removeReferralPartner,
    listChannelPartners,
    getChannelPartner,
    getCrmLinkHealth,
    createChannelPartner,
    updateChannelPartner,
    setChannelPartnerContact,
    getChannelPartnerMetrics,
    createAttachmentUploadUrl,
    completeAttachmentUpload,
    addAttachmentFromGmail,
    addAttachmentFromDrive,
    listLenderContacts,
    listFieldOptions,
    listUnmatchedClaapMeetings,
    linkClaapMeetingToLender,
    addDealCalendarItem,
    updateDealCalendarItem,
    deleteDealCalendarItem,
    listDealMilestones, createDealMilestone, updateDealMilestone, deleteDealMilestone, listStageMilestones, setStageMilestone, listMilestones, listDefaultMilestones,
    listDealQualifiers,
    addDealQualifier,
    updateDealQualifier,
    deleteDealQualifier,
    deleteDealLender,
    bulkUpsertDealLenders,
  ],
});