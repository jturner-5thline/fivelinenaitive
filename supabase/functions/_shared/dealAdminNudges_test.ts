import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {
  adminsToNotify,
  approvalFlags,
  approvalState,
  escalationReason,
  isApprovalWaitingTooLong,
  isExcludedDeal,
  isTaskOverdue,
  managerDigest,
  resolveDealManager,
  taskState,
  type NudgeItem,
} from './dealAdminNudges.ts';

const JAMES = 'a6b48ccd-0f2a-4018-886e-241287208ea0';
const STALE_PROFILE_ID = 'e3e13611-b7b7-4d2d-b52b-141434219e09';
const members = [
  { user_id: JAMES, names: ['James Turner'] },
  { user_id: 'niki', names: ['Niki Heikali'] },
];

const item = (over: Partial<NudgeItem> = {}): NudgeItem => ({
  item_type: 'approval', item_id: 'i1', deal_id: 'd1', deal_name: 'Paro', title: 'Paro Needs Tasks',
  manager_user_id: JAMES, state: 's', urgent: false, high_risk: false, ...over,
});

Deno.test('Deal Manager resolves to the member sign-in ID from the manager name', () => {
  assertEquals(resolveDealManager({ manager: ' james  turner ' }, members), JAMES);
});

Deno.test('an owner ID that is not a workspace member is never used', () => {
  assertEquals(resolveDealManager({ manager: null, deal_owner_user_id: STALE_PROFILE_ID }, members), null);
  assertEquals(resolveDealManager({ manager: 'Nobody', deal_owner_user_id: JAMES }, members), JAMES);
});

Deno.test('an ambiguous manager name resolves to nobody', () => {
  const dup = [...members, { user_id: 'other', names: ['James Turner'] }];
  assertEquals(resolveDealManager({ manager: 'James Turner' }, dup), null);
});

Deno.test('a task is overdue only when open and past its due date', () => {
  assertEquals(isTaskOverdue({ due_date: '2026-12-15', status: 'not_started' }, '2026-12-16'), true);
  assertEquals(isTaskOverdue({ due_date: '2026-12-16', status: 'not_started' }, '2026-12-16'), false);
  assertEquals(isTaskOverdue({ due_date: '2026-12-01', status: 'complete' }, '2026-12-16'), false);
  assertEquals(isTaskOverdue({ due_date: null, status: 'pending' }, '2026-12-16'), false);
  assertEquals(isTaskOverdue({ due_date: '2026-12-01', status: 'pending', completed_at: '2026-12-02T00:00:00Z' }, '2026-12-16'), false);
  assertEquals(isTaskOverdue({ due_date: '2026-12-01', status: 'pending', archived_at: '2026-12-02' }, '2026-12-16'), false);
});

Deno.test('an approval card is nudged only after more than 2 business days pending', () => {
  const now = new Date('2026-12-16T13:00:00Z'); // Wednesday
  assertEquals(isApprovalWaitingTooLong({ status: 'pending', created_at: '2026-12-14T13:00:00Z' }, now), false); // 2 BD
  assertEquals(isApprovalWaitingTooLong({ status: 'pending', created_at: '2026-12-11T13:00:00Z' }, now), true); // Fri → 3 BD
  assertEquals(isApprovalWaitingTooLong({ status: 'pending', created_at: '2026-12-12T13:00:00Z' }, now), true); // Sat → Mon,Tue,Wed
  assertEquals(isApprovalWaitingTooLong({ status: 'approved', created_at: '2026-12-01T13:00:00Z' }, now), false);
});

Deno.test('escalation waits for 3 nudges with no action', () => {
  assertEquals(escalationReason(item(), 0), null);
  assertEquals(escalationReason(item(), 2), null);
  assertEquals(escalationReason(item(), 3), 'three_nudges');
});

Deno.test('high-risk or urgent items escalate without waiting', () => {
  assertEquals(escalationReason(item({ high_risk: true }), 0), 'high_risk');
  assertEquals(escalationReason(item({ urgent: true }), 0), 'urgent');
  assertEquals(approvalFlags({ priority: 'urgent', risk_level: 'low' }), { urgent: true, high_risk: false });
  assertEquals(approvalFlags({ priority: 'normal', risk_level: 'high' }), { urgent: false, high_risk: true });
  assertEquals(approvalFlags({ priority: 'normal', risk_level: 'medium' }), { urgent: false, high_risk: false });
});

Deno.test('an action on the item changes its state so the nudge count restarts', () => {
  const t = { status: 'pending', due_date: '2026-12-01', assigned_to: JAMES };
  assertEquals(taskState(t) === taskState({ ...t }), true);
  assertEquals(taskState(t) === taskState({ ...t, due_date: '2026-12-20' }), false);
  assertEquals(taskState(t) === taskState({ ...t, assigned_to: 'niki' }), false);
  const c = { status: 'pending', assigned_to: JAMES };
  assertEquals(approvalState(c) === approvalState({ ...c, edited_before_approval: true }), false);
  assertEquals(approvalState(c) === approvalState({ ...c, reassigned_from: 'niki' }), false);
});

Deno.test('admins who are the Deal Manager are skipped', () => {
  assertEquals(adminsToNotify([JAMES, 'paz', 'flor', 'paz'], JAMES), ['paz', 'flor']);
  assertEquals(adminsToNotify([JAMES], JAMES), []);
});

Deno.test('test and archived deals are left out', () => {
  assertEquals(isExcludedDeal({ company: 'Example Deal' }), true);
  assertEquals(isExcludedDeal({ company: "Test-Niki's Store" }), true);
  assertEquals(isExcludedDeal({ company: 'test abc' }), true);
  assertEquals(isExcludedDeal({ company: 'Paro', status: 'archived' }), true);
  assertEquals(isExcludedDeal({ company: 'Paro', status: 'active' }), false);
});

Deno.test('the digest is one short advisory line', () => {
  const d = managerDigest([item({ item_type: 'task' }), item({ item_type: 'task', deal_name: 'Slab' }), item()]);
  assertEquals(d.title, '2 overdue tasks and 1 approval waiting on your deals');
  assertEquals(d.body, 'A quick reminder when you have a moment: Paro, Slab.');
});
