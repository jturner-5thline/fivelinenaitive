import { describe, it, expect } from 'vitest';
import { VISIBLE_ENTRIES, ytdRowFor } from './masterPlanTabs';

const labels = (k: string) => VISIBLE_ENTRIES.find(([d]) => d === k)![1].widgets.map((w) => w.label);

describe('Master Plan KPI rows', () => {
  it('Debt Advisory shows Deals Closed and Dollars Funded, no FinServ rows', () => {
    const l = labels('consolidated-debt-pipeline');
    expect(l).toContain('Deals Closed');
    expect(l).toContain('Dollars Funded');
    expect(l.some((x) => x.includes('FinServ'))).toBe(false);
  });
  it('Debt Advisory keeps Terms Issued and Terms Issued $ and drops unlisted rows', () => {
    const l = labels('consolidated-debt-pipeline');
    expect(l).toContain('Terms Issued');
    expect(l).toContain('Terms Issued $');
    expect(l).not.toContain('Clients Receiving Terms');
    for (const gone of ['Total Revenue', 'Total Revenue Opportunity', 'NDA Sent', 'Closed-Won Fees']) expect(l).not.toContain(gone);
    expect(l).toHaveLength(37);
    expect(l[l.indexOf('Fee Revenue') + 1]).toBe('Channel Revenue (net of partner share)');
  });
  it('FinServ shows only the four listed metrics', () => {
    expect(labels('finserv-financial-metrics')).toEqual(['Active Clients', 'New Clients', 'MRR', 'Revenue Run Rate']);
  });
});

describe('Sales Dashboard YTD rows', () => {
  const ytd = (k: string) => VISIBLE_ENTRIES.find(([d]) => d === k)![1].widgets.flatMap((w) => { const y = ytdRowFor(k, w); return y ? [y.label] : []; });
  it('exist only for the 13 Debt Advisory flow rows and FinServ New Clients', () => {
    expect(ytd('consolidated-debt-pipeline')).toEqual(['Deals on Board', 'Dollars on Board', 'Proposals Issued #', 'Dollars Proposed', 'Deals Signed', 'Dollars Signed', 'Terms Signed', 'Deals Closed', 'Dollars Funded', 'Retainer Revenue', 'Consulting / Milestone Revenue', 'Fee Revenue', 'Channel Revenue (net of partner share)'].map((l) => `YTD ${l}`));
    expect(ytd('finserv-financial-metrics')).toEqual(['YTD New Clients']);
    expect(ytdRowFor('consolidated-debt-pipeline', { key: 'deals-signed', label: 'Deals Signed' })?.key).toBe('ytd-sum-deals-signed');
  });
  it('are never added to excluded rows or other tabs', () => {
    for (const key of ['sales-calls', 'clients-receiving-terms', 'dollars-terms-issued', 'volume-of-terms-signed', 'conv-days-onboard-proposal', 'conv-rate-terms-funded', 'proposals-pending', 'agreements-pending-value', 'active-deals', 'revenue-in-diligence'])
      expect(ytdRowFor('consolidated-debt-pipeline', { key, label: key })).toBeNull();
    for (const key of ['active-clients', 'total-mrr', 'revenue-run-rate']) expect(ytdRowFor('finserv-financial-metrics', { key, label: key })).toBeNull();
    expect(ytdRowFor('sales-bd-roi', { key: 'deals-signed', label: 'Deals Signed' })).toBeNull();
  });
});
