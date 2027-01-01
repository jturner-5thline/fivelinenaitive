import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIFTH_LINE_COMPANY_ID } from '@/hooks/useNaitivePipelineAccess';
import { useGrayedOutControl } from '@/hooks/useGrayedOutControl';
import { GRAYED_OUT_CONTROLS, type GrayedOutControlName } from '@/lib/grayedOutControls';
import { LenderFollowUpPopover } from '@/components/deal/LenderFollowUpPopover';
import { DealCommandPalette } from '@/components/deal/DealCommandPalette';
import { BDAmexTab } from '@/components/fpa/bd-roi/BDAmexTab';
import { InsightsTimeframePicker } from '@/components/metrics/InsightsTimeframePicker';
import { InsightsTimeframeProvider } from '@/contexts/InsightsTimeframeContext';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { GrayedOut } from './GrayedOut';

const company = vi.hoisted(() => ({ id: '' }));
vi.mock('@/hooks/useCompany', () => ({ useCompany: () => ({ company: { id: company.id }, isLoading: false }) }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => {
      const query: Record<string, unknown> = {
        select: () => query, eq: () => query, ilike: () => query, order: () => query, limit: () => query,
        maybeSingle: async () => ({ data: null, error: null }),
      };
      return query;
    },
    functions: { invoke: vi.fn(async () => ({ data: null, error: null })) },
  },
}));

const as5thLine = () => { company.id = FIFTH_LINE_COMPANY_ID; };
const asOtherCompany = () => { company.id = 'another-company'; };

beforeEach(() => {
  asOtherCompany();
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

const controls = Object.keys(GRAYED_OUT_CONTROLS) as GrayedOutControlName[];

describe('grayed-out switches', () => {
  it('has one switch for each of the 12 controls', () => {
    expect(controls).toHaveLength(12);
  });

  it('grays out only for the 5th Line workspace', () => {
    for (const control of controls) {
      asOtherCompany();
      expect(renderHook(() => useGrayedOutControl(control)).result.current).toBe(false);
      as5thLine();
      expect(renderHook(() => useGrayedOutControl(control)).result.current).toBe(GRAYED_OUT_CONTROLS[control]);
    }
  });
});

describe('GrayedOut', () => {
  it('disables the control, swallows parent clicks and says "Not in use"', async () => {
    const onControl = vi.fn();
    const onCard = vi.fn();
    render(
      <div onClick={onCard} onPointerDown={onCard}>
        <GrayedOut when><button onClick={onControl} title="Old tip">Go</button></GrayedOut>
      </div>,
    );
    const button = screen.getByRole('button', { name: 'Go' });
    expect(button).toBeDisabled();
    expect(button).not.toHaveAttribute('title');
    fireEvent.click(button.parentElement!);
    fireEvent.pointerDown(button.parentElement!);
    expect(onControl).not.toHaveBeenCalled();
    expect(onCard).not.toHaveBeenCalled();
    fireEvent.pointerMove(button.parentElement!, { pointerType: 'mouse' });
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Not in use');
  });

  it('leaves the control exactly as written when off', () => {
    const onControl = vi.fn();
    const { container } = render(<GrayedOut when={false}><button onClick={onControl}>Go</button></GrayedOut>);
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    expect(onControl).toHaveBeenCalledOnce();
    expect(container.innerHTML).toBe('<button>Go</button>');
  });
});

const followUp = (
  <LenderFollowUpPopover
    dealId="d1" dealName="Acme" company="Acme" dealLenderId="l1" lenderName="Lender Co" lenderStage="Review"
    className="h-8 w-8 hover:bg-muted"
  />
);

describe('Lender Follow Up', () => {
  it('cannot be opened in 5th Line and ignores the passed-in hover style', () => {
    as5thLine();
    render(followUp);
    const button = screen.getByRole('button', { name: 'Follow Up' });
    expect(button).toBeDisabled();
    expect(button.className).not.toContain('hover:');
    fireEvent.click(button);
    expect(screen.queryByText('Follow up · Lender Co')).not.toBeInTheDocument();
  });

  it('still opens for other workspaces', () => {
    render(followUp);
    fireEvent.click(screen.getByRole('button', { name: 'Follow Up' }));
    expect(screen.getByText('Follow up · Lender Co')).toBeInTheDocument();
  });
});

describe('Export Status Report in the command palette', () => {
  const open = () => {
    const onAction = vi.fn();
    render(<DealCommandPalette isOpen onOpenChange={() => {}} onNavigateTab={() => {}} onAction={onAction} />);
    fireEvent.click(screen.getByText('Export Status Report'));
    return onAction;
  };

  it('does nothing in 5th Line', () => {
    as5thLine();
    expect(open()).not.toHaveBeenCalled();
  });

  it('still runs for other workspaces', () => {
    expect(open()).toHaveBeenCalledWith('export-report');
  });
});

describe('BD ROI fields', () => {
  it('are read-only in 5th Line and editable elsewhere', () => {
    as5thLine();
    const { container, unmount } = render(<BDAmexTab />);
    const inputs = () => Array.from(document.querySelectorAll('input'));
    expect(inputs().length).toBeGreaterThan(0);
    expect(inputs().every(i => i.disabled)).toBe(true);
    unmount();
    asOtherCompany();
    render(<BDAmexTab />);
    expect(inputs().every(i => !i.disabled)).toBe(true);
    expect(container).toBeTruthy();
  });
});

describe('Timeframe picker', () => {
  const show = (disabled: boolean) => render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <InsightsTimeframeProvider>
          <InsightsTimeframePicker disabled={disabled} />
        </InsightsTimeframeProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );

  it('keeps showing the chosen timeframe but cannot be opened when disabled', () => {
    const { unmount } = show(false);
    const chosen = screen.getByRole('button', { name: 'Dashboard timeframe' }).textContent;
    unmount();
    show(true);
    const button = screen.getByRole('button', { name: 'Dashboard timeframe' });
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent(chosen!);
    fireEvent.click(button);
    expect(screen.queryByText('Quick presets')).not.toBeInTheDocument();
  });
});
