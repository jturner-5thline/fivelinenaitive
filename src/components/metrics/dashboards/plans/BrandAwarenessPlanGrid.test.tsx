import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrandAwarenessPlanGrid, type BrandAwarenessPlanGridHandle } from './BrandAwarenessPlanGrid';

const writes: { table: string; op: string; payload?: unknown }[] = [];
let saved: { metric_key: string; period_month: string; target_value: number }[] = [];
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'editor' } }) }));
vi.mock('@/hooks/useCompany', () => { const company = { id: 'workspace' }; return { useCompany: () => ({ company }) }; });
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      let writing = false;
      const q: Record<string, unknown> = {
        select: () => (writing ? Promise.resolve({ data: [{ metric_key: 'x' }], error: null }) : q),
        eq: () => q,
        like: () => q,
        gte: () => q,
        order: () => q,
        range: async (from: number) => ({ data: from === 0 ? saved : [], error: null }),
        update: (payload: unknown) => { writing = true; writes.push({ table, op: 'update', payload }); return q; },
        upsert: async (payload: unknown) => { writes.push({ table, op: 'upsert', payload }); return { error: null }; },
        then: (resolve: (v: unknown) => void) => resolve({ data: [], error: null }),
      };
      return q;
    },
  },
}));

beforeEach(() => { writes.length = 0; saved = [{ metric_key: 'plan:brand-awareness:seo-clicks', period_month: '2027-01', target_value: 100 }]; });
afterEach(cleanup);

const cell = (name: string) => screen.getByRole('textbox', { name });

describe('Brand Awareness grid', () => {
  it('is editable only at each row cadence, shows a dash elsewhere and totals longer periods', async () => {
    render(<BrandAwarenessPlanGrid canEdit year={2027} />);
    await screen.findByRole('textbox', { name: 'SEO clicks Jan-27' });
    expect(cell('SEO clicks Jan-27')).not.toHaveAttribute('readonly');
    expect(cell('SEO clicks Jan-27')).toHaveValue('100');
    expect(cell('SEO clicks Q1 2027')).toHaveAttribute('readonly');
    expect(cell('SEO clicks Q1 2027')).toHaveValue('100');
    expect(cell('SEO clicks Q2 2027')).toHaveValue('–');
    expect(cell('Email open rate Jan-27')).toHaveValue('–');
    expect(cell('Email open rate Q1 2027')).not.toHaveAttribute('readonly');
    expect(cell('Email open rate Q1 2027')).toHaveValue('');
    expect(cell('Email open rate H1 2027')).toHaveValue('–');
    expect(cell('Deal announcements FY 2027')).not.toHaveAttribute('readonly');
    expect(cell('Brand perception H1 2027')).not.toHaveAttribute('readonly');
    expect(cell('Brand perception Q1 2027')).toHaveValue('–');
  });

  it('saves typed cells under the row key with the single plan, only when asked', async () => {
    const ref = createRef<BrandAwarenessPlanGridHandle>();
    render(<BrandAwarenessPlanGrid ref={ref} canEdit year={2027} />);
    await screen.findByRole('textbox', { name: 'SEO clicks Jan-27' });
    fireEvent.change(cell('Email open rate Q1 2027'), { target: { value: '22.5%' } });
    expect(writes).toHaveLength(0);
    await waitFor(() => expect(ref.current!.isDirty()).toBe(true));
    await ref.current!.save();
    expect(writes).toEqual([{ table: 'insights_metric_targets', op: 'upsert', payload: [expect.objectContaining({ metric_key: 'plan:brand-awareness:email-open-rate', period_month: '2027-Q1', target_value: 22.5, scenario: 'operating', company_id: 'workspace' })] }]);
  });

  it('refuses to save an out-of-range value', async () => {
    const ref = createRef<BrandAwarenessPlanGridHandle>();
    render(<BrandAwarenessPlanGrid ref={ref} canEdit year={2027} />);
    await screen.findByRole('textbox', { name: 'SEO clicks Jan-27' });
    fireEvent.change(cell('Email open rate Q1 2027'), { target: { value: '140' } });
    await screen.findByText('Percent must be 100 or less');
    expect(await ref.current!.save()).toBe(false);
    expect(writes).toHaveLength(0);
  });
});
