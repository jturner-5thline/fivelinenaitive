/**
 * Channel Partner trend metrics (trailing 3 months vs the prior 3 months),
 * shared by the connector's get_channel_partner_metrics tool.
 */
export type PartnerHistoryEvent = { channel_partner_id: string; event_type?: string | null; from_stage?: string | null; to_stage: string | null; occurred_at: string };
export type PartnerDeal = { id: string; company: string | null; created_at: string; channel_partner_id: string | null };
export type MetricsWindow = { start: string; end: string };

/** Same rule as the dashboards: sample and test deals never count. */
export function isTestDealName(name: string | null | undefined): boolean {
  const n = (name || '').trim().toLowerCase();
  return n === "test-niki's store" || n === 'example deal' || n.startsWith('test ');
}

/** Subtract whole calendar months in UTC, clamping to the last day of a shorter month. */
export function subtractMonthsUtc(date: Date, months: number): Date {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() - months;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(date.getUTCDate(), lastDay), date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds(), date.getUTCMilliseconds()));
}

/**
 * Windows are [start, end): the trailing window ends at the end of the as-of
 * day and starts three calendar months earlier; the prior window is the three
 * months before that.
 */
export function partnerMetricWindows(asOf: string): { trailing: MetricsWindow; prior: MetricsWindow } {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(asOf);
  if (!m) throw new Error('as_of must be an ISO date (YYYY-MM-DD).');
  const end = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1));
  const start = subtractMonthsUtc(end, 3);
  const priorStart = subtractMonthsUtc(end, 6);
  return {
    trailing: { start: start.toISOString(), end: end.toISOString() },
    prior: { start: priorStart.toISOString(), end: start.toISOString() },
  };
}

/** Partner ids that held `stage` at any moment inside [start, end), from the stage history. */
export function partnersInStageDuring(events: PartnerHistoryEvent[], stage: string, window: MetricsWindow): string[] {
  const start = Date.parse(window.start);
  const end = Date.parse(window.end);
  const byPartner = new Map<string, PartnerHistoryEvent[]>();
  for (const e of events) {
    if (!e.to_stage || Number.isNaN(Date.parse(e.occurred_at))) continue;
    const list = byPartner.get(e.channel_partner_id) ?? [];
    list.push(e);
    byPartner.set(e.channel_partner_id, list);
  }
  const hits: string[] = [];
  for (const [partnerId, list] of byPartner) {
    list.sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at));
    const inStage = list.some((e, i) => {
      if (e.to_stage !== stage) return false;
      const from = Date.parse(e.occurred_at);
      const until = i + 1 < list.length ? Date.parse(list[i + 1].occurred_at) : Infinity;
      return from < end && until > start;
    });
    if (inStage) hits.push(partnerId);
  }
  return hits.sort();
}

export function dealsCreatedDuring<T extends PartnerDeal>(deals: T[], window: MetricsWindow): T[] {
  const start = Date.parse(window.start);
  const end = Date.parse(window.end);
  return deals.filter((d) => {
    if (!d.channel_partner_id || isTestDealName(d.company)) return false;
    const at = Date.parse(d.created_at);
    return at >= start && at < end;
  });
}

export function computeChannelPartnerMetrics<T extends PartnerDeal>(asOf: string, events: PartnerHistoryEvent[], deals: T[]) {
  const windows = partnerMetricWindows(asOf);
  const forWindow = (w: MetricsWindow) => {
    const trial = partnersInStageDuring(events, 'trial', w);
    const engaged = partnersInStageDuring(events, 'engaged', w);
    const created = dealsCreatedDuring(deals, w);
    return {
      window_start: w.start, window_end_exclusive: w.end,
      partners_in_trial: trial.length, trial_partner_ids: trial,
      partners_in_engaged: engaged.length, engaged_partner_ids: engaged,
      deals_created_with_partner: created.length, deals: created,
    };
  };
  return { as_of: asOf.slice(0, 10), trailing_3_months: forWindow(windows.trailing), prior_3_months: forWindow(windows.prior) };
}
