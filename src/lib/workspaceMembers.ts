/**
 * Resolve a workspace member's sign-in ID from the live member list.
 * User IDs are never hardcoded: a person is identified by email and the
 * ID is read from the current membership (company_members.user_id).
 */
export interface MemberLike {
  user_id: string;
  email?: string | null;
}

export function normalizeEmail(email: string | null | undefined): string {
  return (email ?? '').trim().toLowerCase();
}

export function memberIdByEmail(members: readonly MemberLike[], email: string): string | undefined {
  const wanted = normalizeEmail(email);
  if (!wanted) return undefined;
  return members.find((m) => normalizeEmail(m.email) === wanted)?.user_id;
}

export function isAllowlistedEmail(allowlist: ReadonlySet<string>, email: string | null | undefined): boolean {
  const e = normalizeEmail(email);
  return !!e && allowlist.has(e);
}
