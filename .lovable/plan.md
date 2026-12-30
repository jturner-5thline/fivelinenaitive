# Master Plan: Brand Awareness tab

## What you will get

A new "Brand Awareness" tab at the end of the Master Plan, in the 5th Line workspace only. One plan, no Operating/Reach switch. All targets start blank. No existing tab, row or value changes.

## Rows

| Row | Format | Cadence | Rollup |
|---|---|---|---|
| Contacts added to sequences | number | monthly | sum |
| Blog posts published | number | monthly | sum |
| SEO clicks | number | monthly | sum |
| AI search readiness score | number | monthly | last value |
| Referrals added | number | monthly | sum |
| Email open rate | percent | quarterly | none |
| Email clickthrough rate | percent | quarterly | none |
| Email Campaign deals on the board | number | quarterly | sum |
| Inbound deals on the board | number | quarterly | sum |
| LinkedIn followers | number | quarterly | last value |
| Market Awareness Score | 2 decimals | quarterly | last value |
| Industry & research reports | number | quarterly | sum |
| Brand perception | number | semiannual | last value |
| Deal announcements | number | annual | sum |

## How the tab works

One year at a time (2026, 2027, 2028), with every period type in one grid. The Monthly/Quarterly switch is hidden on this tab.

```text
Row          Jan Feb Mar | Q1 | Apr May Jun | Q2 | H1 | ... | H2 | Year
monthly sum  [ ] [ ] [ ] |  = | [ ] [ ] [ ] |  = |  = |     |  = |  =
quarterly     -   -   -  | [ ]|  -   -   -  | [ ]|  = |     |  = |  =
semiannual    -   -   -  |  - |  -   -   -  |  - | [ ]|     | [ ]|  =
annual        -   -   -  |  - |  -   -   -  |  - |  - |     |  - | [ ]

[ ] you type    = calculated, read-only    - shows "–"
```

- You can type only in periods that match the row's cadence.
- Periods shorter than the cadence show "–".
- Longer periods show the row's rollup, read-only. A row with no rollup shows "–".
- **Sum** adds the values entered. With none entered it shows "–", never 0.
- **Last value** takes the final period inside the longer one (Q1 shows March; the year shows Q4). If that one is blank, it shows "–". This matches how Ending Cash Balance works today.
- Scores, rates and follower counts are never added or averaged.
- Each row has a cadence dropdown.
- Changing a cadence never deletes or converts saved values. Values from the old cadence are kept but not shown or counted, and reappear if you switch back.
- Edits save with the Save button, with the usual unsaved-changes warning.

## Permissions and audit log

- The same three editors (you, John, F. Fustinoni) can change targets and cadences.
- Changes made through Claude are recorded in the permanent audit log, as today.
- Cadence changes are also recorded when made on screen.
- Values typed on screen behave like the Financials tab today: saved, with no permanent audit record.

## Claude connector

- **get_master_plan**: returns the new tab with each row's cadence and rollup, and monthly, quarterly, semiannual and annual periods.
- **get_metric_targets**: returns saved Brand Awareness targets with their cadence; a month range includes any quarter, half or year that overlaps it.
- **upsert_master_plan_targets**: writes values and changes cadences. It refuses periods that do not match the cadence, and keeps preview-first and confirm-to-save.

## Files and tables that change

Database:

| Item | Change |
|---|---|
| `master_plan_row_settings` (new table) | Holds each row's cadence; seeded with the 14 defaults |
| `insights_metric_targets` | No column changes. A new check applies to Brand Awareness rows only |
| `master_plan_mcp_audit` | Also accepts cadence-change records |
| `mcp_write_master_plan` (save rule) | Accepts the new rows and half-year and year periods |

The database is shared by preview and the live app, so these database changes take effect as soon as they are built. No targets are written.

Files:

| File | Change |
|---|---|
| `src/components/metrics/dashboards/plans/brandAwarenessPlan.ts` (new) | Rows, periods, cadence and rollup rules |
| `src/components/metrics/dashboards/plans/BrandAwarenessPlanGrid.tsx` (new) | The grid |
| `src/components/metrics/dashboards/plans/MasterPlanDialog.tsx` | Adds the tab |
| `src/components/metrics/dashboards/plans/PlanPeriodToggles.tsx` | Year buttons only on this tab |
| `src/lib/mcp/masterPlan.ts` | Connector rows, periods and validation |
| `src/lib/mcp/tools/get-master-plan.ts` | Read the new tab |
| `src/lib/mcp/tools/get-metric-targets.ts` | Cadence and longer periods |
| `src/lib/mcp/tools/upsert-master-plan-targets.ts` | Write values and cadence |
| `src/lib/mcp/index.ts` | Connector version number |
| `src/hooks/useInsightsTargets.ts` | Leaves Brand Awareness rows out of the general targets list, so they do not crowd out existing figures in AI summaries and forecasts |
| Test files (new and updated), `plans/AGENTS.md`, `roadmap.md` | Tests and project notes |

The connector's generated files and the database type file update automatically.

## Testing

- Automated tests: cadence editability, each rollup type, "–" versus 0, no adding of rates, scores or followers, and the three connector tools.
- Save rules and permissions on a throwaway database.
- Preview check on desktop and phone with saves intercepted, so no targets are written. A real save will not be exercised.
- Not published. Claude sees the changes only after you publish and refresh the connector.

## Technical details

- Keys: `plan:brand-awareness:<row-key>`, for example `plan:brand-awareness:seo-clicks`.
- Period values: `2027-03`, `2027-Q1`, `2027-H1`, `2027`. Half-year and year periods are accepted for Brand Awareness keys only.
- Rows are stored with `scenario = operating`; the existing database rule already blocks a Reach copy.
- `master_plan_row_settings`: workspace members read, the three editors write. A trigger records each cadence change.
- A trigger on `insights_metric_targets`, limited to `plan:brand-awareness:` keys, enforces the period/cadence match, non-negative values, percent at most 100 and at most 2 decimals on Market Awareness Score.
- `get_master_plan` adds `semiannual` and `annual` to `period_type`; output for existing tabs stays the same.
