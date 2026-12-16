import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { isAllowlistedEmail, memberIdByEmail } from './workspaceMembers';

const members = [
  { user_id: 'a6b48ccd-0f2a-4018-886e-241287208ea0', email: 'JTurner@5thline.co' },
  { user_id: 'niki', email: 'nheikali@5thline.co' },
  { user_id: 'no-email', email: null },
];

describe('workspace member lookup', () => {
  it('returns the member sign-in ID for an email, ignoring case and spaces', () => {
    expect(memberIdByEmail(members, ' jturner@5thline.co ')).toBe('a6b48ccd-0f2a-4018-886e-241287208ea0');
  });

  it('returns nothing when the person is not a member', () => {
    expect(memberIdByEmail(members, 'someone@else.co')).toBeUndefined();
    expect(memberIdByEmail(members, '')).toBeUndefined();
  });

  it('matches allowlisted emails only', () => {
    const allow = new Set(['jturner@5thline.co']);
    expect(isAllowlistedEmail(allow, 'JTURNER@5thline.co')).toBe(true);
    expect(isAllowlistedEmail(allow, 'other@5thline.co')).toBe(false);
    expect(isAllowlistedEmail(allow, null)).toBe(false);
  });
});

describe('no hardcoded user IDs', () => {
  const uuid = /['"][0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}['"]\s*,?\s*\/\/[^\n]*@|USER_ID\s*=\s*['"][0-9a-f]{8}-/i;
  it.each([
    'src/components/deals/CreateDealDialog.tsx',
    'src/components/cashflow/financeLiveSync.ts',
    'src/hooks/useDealMemoApproval.ts',
  ])('%s resolves people dynamically', (file) => {
    const source = readFileSync(file, 'utf8');
    expect(source).not.toContain('e3e13611-b7b7-4d2d-b52b-141434219e09');
    expect(source).not.toContain('a6b48ccd-0f2a-4018-886e-241287208ea0');
    expect(uuid.test(source)).toBe(false);
  });
});
