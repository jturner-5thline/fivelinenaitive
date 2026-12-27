# Finance > Cash Flow

- Cash Flow per-account balances, default accounts and transfers live in pure `src/components/cashflow/accountBreakdown.ts`, shared by the page and `get_cashflow_metrics`; transfers are single rows in `scheduled_account_transfers` and never enter `buildFinanceWeeklyBalance` — why: page and connector must agree and the combined forecast must not move.
