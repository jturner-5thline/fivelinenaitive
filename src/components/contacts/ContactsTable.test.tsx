import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ComponentType, ReactNode } from 'react';
import type { Contact } from '@/hooks/useContacts';

vi.mock('react-virtuoso', () => ({
  TableVirtuoso: ({ data, components, fixedHeaderContent, itemContent }: {
    data: Array<{ id: string }>;
    components: Record<'Table' | 'TableHead' | 'TableBody' | 'TableRow', ComponentType<Record<string, unknown>>>;
    fixedHeaderContent: () => ReactNode;
    itemContent: (index: number, item: { id: string }) => ReactNode;
  }) => {
    const { Table, TableHead, TableBody, TableRow } = components;
    return (
      <Table>
        <TableHead>{fixedHeaderContent()}</TableHead>
        <TableBody>
          {data.map((item, i) => (
            <TableRow key={item.id} data-item-index={i}>{itemContent(i, item)}</TableRow>
          ))}
        </TableBody>
      </Table>
    );
  },
}));
vi.mock('@/hooks/useContacts', async (orig) => ({
  ...(await orig<typeof import('@/hooks/useContacts')>()),
  useDeleteContact: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),
  useUpdateContact: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/useTeamMembers', () => ({ useTeamMembers: () => [] }));
vi.mock('@/hooks/useContactTypes', () => ({ useContactTypes: () => ({ data: [] }) }));
vi.mock('@/hooks/useCrmLinks', () => ({
  useAllDeals: () => ({ data: [] }),
  useLinkContactToCompany: () => ({ mutate: vi.fn(), isPending: false }),
  useLinkContactToDeal: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/useCrmTableColumns', () => ({
  useCrmTableColumns: () => ({
    order: ['first_name', 'email', 'company'], visibleOrder: ['first_name', 'email', 'company'], hidden: [],
    setColumnOrder: vi.fn(), toggleColumn: vi.fn(), showAll: vi.fn(), reset: vi.fn(),
  }),
}));
vi.mock('@/components/crm/CrmColumnControls', () => ({
  ColumnSettingsButton: () => null,
  SortableHeaderContext: ({ children }: { children: ReactNode }) => <>{children}</>,
  SortableTh: ({ children }: { children: ReactNode }) => <th>{children}</th>,
}));
vi.mock('@/components/crm/CompanySearchModal', () => ({ CompanySearchModal: () => null }));
vi.mock('@/components/crm/EntitySearchModal', () => ({ EntitySearchModal: () => null }));

import { ContactsTable } from './ContactsTable';

const contacts = [
  { id: 'a', first_name: 'Ann', email: 'ann@example.com', crm_company_id: 'co1', crm_company: { name: 'Acme' } },
  { id: 'b', first_name: 'Bob', email: null },
] as unknown as Contact[];
function Where() { return <div data-testid="where">{useLocation().pathname}</div>; }
function setup(props: Record<string, unknown> = {}) {
  const ui = (p: Record<string, unknown>) => (
    <MemoryRouter initialEntries={['/contacts']}>
      <Where />
      <Routes><Route path="*" element={<ContactsTable contacts={contacts} search="" onSearchChange={() => {}} {...p} />} /></Routes>
    </MemoryRouter>
  );
  const view = render(ui(props));
  return { rerender: (p: Record<string, unknown>) => view.rerender(ui(p)) };
}
const row = (name: string) => screen.getByText(name).closest('tr') as HTMLElement;
const where = () => screen.getByTestId('where').textContent;

afterEach(cleanup);

describe('Contacts list buttons and links', () => {
  it('opens the contact from the keyboard only when the row itself has focus', () => {
    setup();
    fireEvent.keyDown(within(row('Ann')).getByRole('checkbox'), { key: ' ' });
    fireEvent.keyDown(within(row('Ann')).getByRole('link', { name: 'ann@example.com' }), { key: 'Enter' });
    fireEvent.keyDown(within(row('Ann')).getByRole('link', { name: 'Acme' }), { key: 'Enter' });
    expect(where()).toBe('/contacts');
    fireEvent.keyDown(row('Ann'), { key: 'Enter' });
    expect(where()).toBe('/contacts/a');
  });

  it('links the company name to the company page without opening the contact', () => {
    setup();
    const link = within(row('Ann')).getByRole('link', { name: 'Acme' });
    expect(link).toHaveAttribute('href', '/crm-companies/co1');
    fireEvent.click(link);
    expect(where()).toBe('/crm-companies/co1');
  });

  it('makes Send Email a mailto link, disabled without an email, and has no Log Call', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(within(row('Ann')).getAllByRole('button').at(-1)!);
    expect(await screen.findByRole('menuitem', { name: 'Send Email' })).toHaveAttribute('href', 'mailto:ann@example.com');
    expect(screen.queryByRole('menuitem', { name: 'Log Call' })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(within(row('Bob')).getAllByRole('button').at(-1)!);
    const disabled = await screen.findByRole('menuitem', { name: 'Send Email' });
    expect(disabled).toHaveAttribute('aria-disabled', 'true');
    expect(disabled).not.toHaveAttribute('href');
  });

  it('offers only Assign Owner and Delete as bulk actions', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(within(row('Ann')).getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: /Bulk Actions \(1\)/ }));
    const items = (await screen.findAllByRole('menuitem')).map((i) => i.textContent?.trim());
    expect(items).toEqual(['Assign Owner', 'Delete']);
  });

  it('clears the selection when the page or filters change', async () => {
    const user = userEvent.setup();
    const { rerender } = setup({ selectionResetKey: 'p0' });
    await user.click(within(row('Ann')).getByRole('checkbox'));
    expect(screen.getByRole('button', { name: /Bulk Actions \(1\)/ })).toBeInTheDocument();
    rerender({ selectionResetKey: 'p0' });
    expect(screen.getByRole('button', { name: /Bulk Actions \(1\)/ })).toBeInTheDocument();
    rerender({ selectionResetKey: 'p1' });
    expect(screen.queryByRole('button', { name: /Bulk Actions/ })).not.toBeInTheDocument();
    await user.click(within(row('Ann')).getByRole('checkbox'));
    rerender({ selectionResetKey: 'p1', search: 'an' });
    expect(screen.queryByRole('button', { name: /Bulk Actions/ })).not.toBeInTheDocument();
  });
});
