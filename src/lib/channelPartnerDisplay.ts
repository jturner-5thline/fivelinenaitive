import { format } from 'date-fns';

/** True when a deal's Sourced Via value means "Channel Partner". */
export const isChannelPartnerSource = (sourcedVia: string | null | undefined) =>
  (sourcedVia || '').trim().toLowerCase() === 'channel partner';

const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Parse a date-only value (YYYY-MM-DD) as a local calendar day so it never shifts by timezone. */
function parseDay(day: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

/** Next check-in label: a due date before today is overdue (shown in amber). Due today is not overdue. */
export function nextCheckInLabel(dueDate: string | null | undefined, now: Date = new Date()): { text: string; overdue: boolean } {
  const day = dueDate ? parseDay(dueDate) : null;
  if (!day) return { text: '—', overdue: false };
  const overdue = dueDate!.slice(0, 10) < localDay(now);
  const date = format(day, 'MMM d, yyyy');
  return { text: overdue ? `Overdue · ${date}` : date, overdue };
}

export function lastContactLabel(at: string | null | undefined): string {
  if (!at) return '—';
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? '—' : format(d, 'MMM d, yyyy');
}
