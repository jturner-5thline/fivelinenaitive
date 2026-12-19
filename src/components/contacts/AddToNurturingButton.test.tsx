import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ sourceRows: [] as Array<{ id: string }> }));

vi.mock('@/integrations/supabase/client', () => {
  type Builder = { select: () => Builder; eq: () => Builder; ilike: () => Builder; limit: () => Promise<unknown> };
  const builder: Builder = {
    select: () => builder,
    eq: () => builder,
    ilike: () => builder,
    limit: () => Promise.resolve({ data: state.sourceRows, error: null }),
  };
  return { supabase: { from: () => builder } };
});
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('@/hooks/useCompany', () => ({ useCompany: () => ({ company: { id: 'c1' } }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/ensureReferralSource', () => ({
  REFERRAL_SOURCE_TAG: 'Referral Source',
  hasReferralSourceTag: () => true,
  ensureReferralSourceForContact: vi.fn(async () => { state.sourceRows = [{ id: 'rs1' }]; }),
}));
vi.mock('@/components/email/TemplateEmailDialog', () => ({
  TemplateEmailDialog: ({ open }: { open: boolean }) => (open ? <div role="dialog">Follow-up email</div> : null),
}));

import { AddToNurturingButton } from './AddToNurturingButton';

const contact = { id: 'k1', first_name: 'Jane', last_name: 'Doe', email: 'jane@example.com', contact_type: 'Referral Source' };
const renderButton = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AddToNurturingButton contact={contact} />
  </QueryClientProvider>,
);

beforeEach(() => { state.sourceRows = []; });
afterEach(cleanup);

describe('AddToNurturingButton', () => {
  it('keeps the follow-up email dialog open after the referral source exists', async () => {
    renderButton();
    fireEvent.click(await screen.findByRole('button', { name: /Add to Nurturing/ }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Follow-up email');
    await waitFor(() => expect(screen.queryByRole('button', { name: /Add to Nurturing/ })).not.toBeInTheDocument());
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('shows neither the button nor a dialog for a contact already tracked', async () => {
    state.sourceRows = [{ id: 'rs1' }];
    renderButton();
    await waitFor(() => expect(state.sourceRows.length).toBe(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('button', { name: /Add to Nurturing/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
