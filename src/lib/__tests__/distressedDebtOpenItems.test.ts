import { describe, expect, it } from 'vitest';
import { applyDistressedDebtOpenItemsWith, buildDistressedOpenItems, openItemGroup } from '../distressedDebtOpenItems';
type Row = Record<string, unknown>;
type Sb = Parameters<typeof applyDistressedDebtOpenItemsWith>[0];
import { applyDefaultChecklistToOutstandingItemsWith } from '../deals/dealCreationDefaults';

/** Minimal in-memory stand-in for the two tables the starting-items logic touches. */
function fakeDb(deal: { deal_class: string; created_at: string }) {
  const items: Row[] = [];
  const touched: string[] = [];
  const sb = {
    from(table: string) {
      touched.push(table);
      const q: Record<string, unknown> = {
        select: () => q,
        eq: () => q,
        order: () => q,
        maybeSingle: async () => ({ data: table === 'deals' ? deal : null, error: null }),
        insert: async (rows: Row[]) => { items.push(...rows); return { error: null }; },
        then: (resolve: (v: unknown) => void) => resolve({ data: table === 'outstanding_items' ? items : [], error: null }),
      };
      return q;
    },
  };
  return { sb: sb as unknown as Sb, items, touched };
}

describe('Distressed Debt starting open items', () => {
  it('builds 12 Needs List items then 14 Q&A items, in order', () => {
    const list = buildDistressedOpenItems(new Date(2026, 5, 1));
    expect(list.map((i) => i.group)).toEqual([...Array(12).fill('Needs List'), ...Array(14).fill('Q&A')]);
    expect(list[0].label).toBe('Pitch Deck or Executive Summary');
    expect(list[11].label).toBe('Debt Schedule (all debt, including insider loans)');
    expect(list[12].label).toBe('Maturity date of the loan?');
    expect(list[22].label).toBe('Is there a sales agent / intermediary (e.g. Resolute)? Who?');
    expect(list.slice(23).map((i) => [i.key, i.label])).toEqual([
      ['qa-credit-bid', 'Will the lender credit bid at an auction, and up to what amount?'],
      ['qa-bid-process', 'Sale process: bid deadlines, auction date, deposit requirements and closing date?'],
      ['qa-other-secured-claims', 'Any other secured obligations in the claim (warrant puts, fees, prepayment penalties)?'],
    ]);
    expect(new Set(list.map((i) => i.key)).size).toBe(26);
  });

  it('adds only the three new Q&A items to a deal that already has the earlier 23', async () => {
    const { sb, items } = fakeDb({ deal_class: 'distressed', created_at: '2026-06-01T12:00:00Z' });
    await applyDistressedDebtOpenItemsWith(sb, 'deal-1', 'user-1', new Date(2026, 5, 1));
    const added = ['qa-credit-bid', 'qa-bid-process', 'qa-other-secured-claims'];
    const kept = items.filter((i) => !added.includes(String((i.source_metadata as Record<string, unknown>).source_item_key)));
    items.splice(0, items.length, ...kept);
    expect(items).toHaveLength(23);
    const r = await applyDistressedDebtOpenItemsWith(sb, 'deal-1', 'user-1', new Date(2026, 5, 1));
    expect(r).toEqual({ inserted: 3, skipped: 23, error: null });
    expect(items.slice(23).map((i) => (i.source_metadata as Record<string, unknown>).source_item_key)).toEqual(added);
    expect(items.slice(23).map((i) => i.position)).toEqual([23, 24, 25]);
  });

  it('fills the two prior years from the creation date', () => {
    expect(buildDistressedOpenItems(new Date(2026, 5, 1))[4].label).toBe('2024 & 2025 Financials (Monthly P&L and BS)');
    expect(buildDistressedOpenItems(new Date(2027, 0, 2))[4].label).toBe('2025 & 2026 Financials (Monthly P&L and BS)');
  });

  it('creates open items with no due date or assignee, tagged with their list', async () => {
    const { sb, items } = fakeDb({ deal_class: 'distressed', created_at: '2026-06-01T12:00:00Z' });
    const r = await applyDistressedDebtOpenItemsWith(sb, 'deal-1', 'user-1', new Date(2026, 5, 1));
    expect(r).toEqual({ inserted: 26, skipped: 0, error: null });
    expect(items.map((i) => i.position)).toEqual([...Array(26).keys()]);
    for (const i of items) {
      expect(JSON.parse(String(i.status))).toMatchObject({ received: false, approved: false });
      expect(i.due_date).toBeUndefined();
      expect(i.eta).toBeUndefined();
      expect(i.assigned_to).toBeUndefined();
    }
    expect(openItemGroup(items[0].source_metadata)).toBe('Needs List');
    expect(openItemGroup(items[22].source_metadata)).toBe('Q&A');
    expect(openItemGroup(null)).toBeNull();
  });

  it('does not duplicate items when run again, even in a later year', async () => {
    const { sb, items } = fakeDb({ deal_class: 'distressed', created_at: '2026-06-01T12:00:00Z' });
    await applyDistressedDebtOpenItemsWith(sb, 'deal-1', 'user-1', new Date(2026, 5, 1));
    const again = await applyDistressedDebtOpenItemsWith(sb, 'deal-1', 'user-1', new Date(2027, 5, 1));
    expect(again).toEqual({ inserted: 0, skipped: 26, error: null });
    expect(items).toHaveLength(26);
  });

  it('gives a Distressed Debt deal only these lists, never the standard checklist', async () => {
    const { sb, items, touched } = fakeDb({ deal_class: 'distressed', created_at: '2026-06-01T12:00:00Z' });
    const r = await applyDefaultChecklistToOutstandingItemsWith(sb, 'deal-1', ['Growth Capital'], 'co-1', 'user-1');
    expect(r.inserted).toBe(26);
    expect(items).toHaveLength(26);
    expect(touched).not.toContain('data_room_checklist_items');
    expect(touched).not.toContain('company_settings');
    const phase2 = await applyDefaultChecklistToOutstandingItemsWith(sb, 'deal-1', [], 'co-1', 'user-1', 2);
    expect(phase2.inserted).toBe(0);
    expect(items).toHaveLength(26);
  });

  it('leaves other pipelines on their existing checklist', async () => {
    const { sb, items, touched } = fakeDb({ deal_class: 'standard', created_at: '2026-06-01T12:00:00Z' });
    await applyDefaultChecklistToOutstandingItemsWith(sb, 'deal-2', [], 'co-1', 'user-1');
    expect(touched).toContain('data_room_checklist_items');
    expect(items).toHaveLength(0);
  });
});
