/**
 * Controls switched off (grayed out, not removed) for the 5th Line workspace only.
 * Set a flag to `false` to switch that control back on. Every place reads these
 * through `useGrayedOutControl`; other workspaces are never affected.
 */
export const GRAYED_OUT_CONTROLS = {
  /** 1. Lender Follow Up email button. */
  lenderFollowUpEmail: true,
  /** 2. Status Report: button, command palette, Ask AI button, link/event and deals list row button. */
  statusReport: true,
  /** 3. Write Up: "Generate Complete Write-Up" and "Generate AI Memo". */
  writeUpAiGeneration: true,
  /** 4. Deal page Analysis tab. */
  analysisTab: true,
  /** 5. AI draft of the status note. */
  aiStatusNoteDraft: true,
  /** 6. Quarterly report "Reset". */
  reportReset: true,
  /** 7. Quarterly report "Version history". */
  reportVersionHistory: true,
  /** 8. Master Plan row menu "Copy full year → next year". */
  masterPlanCopyFullYear: true,
  /** 9. Sales Model "Edit Forecast". */
  salesModelEditForecast: true,
  /** 10. Everything that edits on the BD ROI page. */
  bdRoiEditing: true,
  /** 11. Push / Update / Re-publish / Unpublish to FLEx (Write Up and data rooms). */
  pushToFlex: true,
  /** 12. Timeframe picker on the Weekly Rundown only. */
  weeklyRundownTimeframe: true,
} as const;

export type GrayedOutControlName = keyof typeof GRAYED_OUT_CONTROLS;

export const GRAYED_OUT_TOOLTIP = 'Not in use';
