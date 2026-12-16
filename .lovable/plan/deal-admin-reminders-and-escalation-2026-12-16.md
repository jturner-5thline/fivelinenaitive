# Deal Admin reminders and escalation

## What I found (read-only checks, nothing changed)

**Where the old ID comes from.** `e3e13611-…` is not a retired account. It is the internal row number of James's profile; `a6b48ccd-…` is his real sign-in ID. Every one of the 26 profiles has two different IDs like this, so the same mix-up can hit anyone.

| Place | What happens today |
|---|---|
| Deal Admin activation list | Holds two rows for James: one under his real ID and one under the old ID (added 24 Jun). Niki Heikali has the same duplicate. |
| Deal Admin agent (`_shared/dealAdminAgentIntelligence.ts`, manager lookup) | Looks up activated people by the profile row number instead of the sign-in ID. Only the old-ID row matches, so James's deals resolve to the old ID and "Needs Tasks" cards are assigned to it. This is the cause of the wrong assignments. |
| `admin-agent-escalate` (daily, weekdays 13:00 UTC) | After 4 business days it moves the card away from the manager to one "admin", marks it urgent/high-risk and records the old ID as `escalated_from`. The admin it picks is the earliest platform admin (John Moffitt), who is not an account admin of 5th Line. |
| `CreateDealDialog.tsx` | Hardcodes the old ID for the 5th Line default owner/manager. It never matches, so the email fallback does the work. |
| `financeLiveSync.ts` | Hardcodes the old ID in the live-broadcast allowlist. It never matches; the email fallback does the work. |
| `useDealMemoApproval.ts` | Hardcodes James's current ID (correct today, but still hardcoded). |

No deal stores the old ID as its owner. How the duplicate activation rows were first created is not confirmed; step 1 of the build is to check the activation screen's save path and fix it if it is the source.

**Counts (as of now)**

| | Count |
|---|---|
| Pending approval cards assigned to the old ID | 2 (Brynn's Fresh Market, definity) |
| Pending approval cards escalated away from the old ID, now sitting with John Moffitt | 12 (Anthros, Totango, Paro, Dover Capital, i-Genie, Dimagi, Phamily, Because Market, RevenueCat, Passport Technologies, Cosan Group, Phantom Space) |
| **Total to reassign to James** | **14** (no overlap; all "Needs Tasks" cards) |
| Already approved or dismissed cards tied to the old ID (left untouched) | 6 approved, 75 dismissed |
| All pending approval cards in the queue | 38 |

**Open tasks assigned to the old ID: 1**
- "Review Cartwheel Memo" — Cartwheel, due 30 Apr 2026, not started, assigned by Niki Heikali.

(Two more, for Theator and Global Knowledge, are already complete.) Separately, 31 open tasks are assigned to six IDs that belong to no profile at all; listed for awareness, not part of this work.

## Plan

### 1. Fix the ID mix-up (code only)
- Agent manager lookup: match activated people by sign-in ID, and ignore activation rows that do not belong to a real account.
- One shared lookup that finds a workspace member by email from the live member list; use it in `CreateDealDialog.tsx`, `financeLiveSync.ts` and `useDealMemoApproval.ts`, and delete all hardcoded IDs.
- Check the activation screen's save path and make it always store the sign-in ID.
- Tests: manager resolves to the sign-in ID when a duplicate activation row exists; member lookup by email; no hardcoded user IDs left in those three files.

### 2. Data clean-up (runs only after you approve this plan)
- Reassign the 14 pending cards to James (`a6b48ccd-…`), recording the previous assignee on each card and an audit entry.
- On the 12 escalated cards, put priority and risk back to the agent's original "normal / low" and keep the old escalation details as history. Otherwise rule 4 would escalate all 12 to admins on day one.
- Turn off the two duplicate activation rows (James's and Niki's old-ID rows); nothing is deleted.
- The "Review Cartwheel Memo" task is only listed, not changed, unless you say otherwise.
- Before and after counts reported back.

### 3. Daily weekday nudge
Runs inside the existing weekday 13:00 UTC job (no new schedule), for workspaces where Deal Admin is on.
- For each Deal Manager (resolved from the deal's manager, to a real member): gather
  - open tasks on their deals that are past due, and
  - approval cards on their deals pending more than 2 business days (US holidays respected, using the existing business-day helper).
- Send that manager **one** in-app notice per weekday, short and advisory in tone, e.g. "3 overdue tasks and 2 approvals waiting on your deals", linking to Tasks and the Approval Queue. No email, no Slack.
- Record every nudge: one row per item per day in a new nudge log (item, manager, date, the notice it went out in). A unique rule per item/day stops double counting if the job runs twice.
- Test deals ("Test-Niki's Store", "Example Deal", "test …") and archived deals are skipped.

### 4. Escalation to account admins
- Escalate an item when either:
  - it has had 3 nudges and is still open and unchanged (so it escalates on the 4th weekday), or
  - it is high-risk or urgent (card risk "high" or priority "urgent"; task priority "urgent") — these escalate on the first run.
- "Action" that resets the count: the card is approved, dismissed, edited or reassigned; the task is completed, re-dated or reassigned.
- Escalation never moves the item: the Deal Manager stays the assignee, and priority/risk are not rewritten.
- Admin visibility: each account admin (workspace owner or admin role) gets one in-app notice per day summarising newly escalated items, the card shows an "Escalated to admins" tag in the Approval Queue, and an escalation log row records who was given visibility and why.
- Admins who are also that item's Deal Manager are skipped. For James's deals in 5th Line that means Peter Pina, M. Clark, F. Fustinoni and J. Aritt are notified, not James.
- Each item escalates once; it is not re-sent daily.
- The old behaviour (reassign to one admin after 4 business days and force urgent/high) is removed.

### 5. Testing, and what "not published" means here
- The app's backend is shared by preview and the live site, so backend functions and database changes take effect for live as soon as they are applied, even though the app itself is not published. To keep this safe:
  - A new workspace switch "Nudges and escalation" ships **off**. While off, the daily job only reports what it would do and sends nothing. The old auto-reassign stops as soon as the new function is deployed.
  - Preview testing uses dry runs that return the digest and escalation lists without writing notices or log rows.
  - Rule checks (3-nudge threshold, urgent/high fast path, manager-is-admin skip, one digest per day, 2-business-day cut-off) run as automated tests and in a rolled-back database test.
  - One real nudge to James only, if you approve it at that point, to confirm the notice appears in the preview bell at desktop and mobile sizes.
- I will not publish the app or turn the switch on until you say so.

## Technical details
- Migration (additive): `deal_admin_nudges` (company_id, item_type `task|approval`, item_id, deal_id, manager_user_id, nudge_date, notification_id, item_state_hash; unique on item_type+item_id+nudge_date) and `deal_admin_escalations` (company_id, item_type, item_id, deal_id, manager_user_id, reason `three_nudges|high_risk|urgent`, admin_user_ids uuid[], created_at; unique on item_type+item_id). RLS: same-workspace members read; writes by the service role only. New boolean `admin_agent_settings.nudges_enabled default false`.
- `item_state_hash` (status, assignee, due date, updated edit markers) decides "no action": only nudges with the current hash count toward 3.
- `supabase/functions/admin-agent-escalate/index.ts` is rewritten around a pure module `_shared/dealAdminNudges.ts` (selection, thresholds, admin list, digest text) with Deno tests; accepts `{ dry_run, company_id, only_manager_user_id }`. Keeps `requireInternal` auth and the existing schedule `admin-agent-escalate-daily`.
- Notices are `notification_instances` rows with `channel_type = 'in_app'`, trigger keys `admin_agent.manager_nudge` and `admin_agent.admin_escalation`.
- Account admins come from `company_members.role in ('owner','admin')`, not `user_roles`.
- Queue UI: `ActionQueuePanel` reads the escalation log for the tag; existing `payload.escalated_at` grouping is kept for history only.
- Data fix runs as guarded updates keyed on the 14 listed card IDs with `status = 'pending'`, writing `reassigned_from` and `approval_queue_audit`.

## Decisions I made that you can change
- Priority/risk on the 12 previously escalated cards goes back to normal/low.
- "Account admins" means workspace owners and admins.
- Only managers who have Deal Admin activated get nudges (same gate the agent uses today).
