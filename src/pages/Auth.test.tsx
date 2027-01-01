import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Auth from './Auth';

const { signUp, signInWithPassword, invoke, success, failure } = vi.hoisted(() => ({
  signUp: vi.fn(), signInWithPassword: vi.fn(), invoke: vi.fn(), success: vi.fn(), failure: vi.fn(),
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    functions: { invoke },
    auth: {
      signUp,
      signInWithPassword,
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
  },
}));
vi.mock('@/integrations/lovable/index', () => ({ lovable: { auth: {} } }));
vi.mock('sonner', () => ({ toast: { success, error: failure } }));

const CHECK_EMAIL = 'Check your email and click the link to confirm your account.';

function open(url = '/auth') {
  render(<HelmetProvider><MemoryRouter initialEntries={[url]}><Auth /></MemoryRouter></HelmetProvider>);
}
function submit(button: 'Login' | 'Sign Up') {
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'new@example-corp.com' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'a-long-password' } });
  fireEvent.click(screen.getByRole('button', { name: button, exact: true } as never));
}

describe('Sign-up with email confirmation', () => {
  afterEach(cleanup);
  beforeEach(() => {
    // The "Remember me" checkbox measures itself, which jsdom cannot do.
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    [signUp, signInWithPassword, invoke, success, failure].forEach((m) => m.mockReset());
  });

  it('asks an invited person to check their email and keeps the invitation in the link', async () => {
    signUp.mockResolvedValue({ data: { session: null, user: { identities: [{}] } }, error: null });
    open(`/auth?redirect=${encodeURIComponent('/accept-invite?token=abc')}`);
    fireEvent.click(screen.getByRole('button', { name: 'Sign up' }));
    submit('Sign Up');
    await waitFor(() => expect(success).toHaveBeenCalledWith(CHECK_EMAIL, { duration: 10000 }));
    expect(signUp.mock.calls[0][0].options.emailRedirectTo).toBe(`${window.location.origin}/accept-invite?token=abc`);
    expect(success).not.toHaveBeenCalledWith('Account created successfully!');
    expect(await screen.findByRole('button', { name: 'Login' })).toBeInTheDocument();
  });

  it('does not promise an email to an address that already has an account', async () => {
    signUp.mockResolvedValue({ data: { session: null, user: { identities: [] } }, error: null });
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Sign up' }));
    submit('Sign Up');
    await waitFor(() => expect(failure).toHaveBeenCalledWith('This email is already registered. Please login instead.'));
    expect(success).not.toHaveBeenCalled();
  });

  it('says to confirm first when signing in too early', async () => {
    signInWithPassword.mockResolvedValue({ data: {}, error: new Error('Email not confirmed') });
    open();
    submit('Login');
    await waitFor(() => expect(failure).toHaveBeenCalledWith(expect.stringMatching(/^Please confirm your email first/), { duration: 10000 }));
  });

  it('does not seed or welcome a demo account that has no login yet', async () => {
    signInWithPassword.mockResolvedValue({ error: new Error('Invalid login credentials') });
    signUp.mockResolvedValue({ data: { session: null, user: { identities: [{}] } }, error: null });
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Try Demo' }));
    await waitFor(() => expect(failure).toHaveBeenCalledWith("The demo isn't available right now."));
    expect(success).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });
});
