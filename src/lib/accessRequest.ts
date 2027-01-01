import type { User } from '@supabase/supabase-js';

const FIRST_ACCESS_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** Saved on the account once admins have been told it is waiting for approval. */
export const ACCESS_REQUESTED_FLAG = 'access_requested';

/**
 * Whether a sign-in should still tell admins about a new account. Email sign-ups
 * have no session until the link is clicked, which can be long after the account
 * was created, so the window starts at confirmation.
 */
export function needsAccessNotice(
  user: Pick<User, 'created_at' | 'email_confirmed_at' | 'user_metadata'>,
  now: number = Date.now(),
): boolean {
  if (user.user_metadata?.[ACCESS_REQUESTED_FLAG]) return false;
  return now - Date.parse(user.email_confirmed_at ?? user.created_at) < FIRST_ACCESS_WINDOW_MS;
}
