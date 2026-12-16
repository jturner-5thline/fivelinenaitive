import { ClipboardCheck, X } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { useDealAdminNotices, useMarkDealAdminNoticesRead } from '@/hooks/useDealAdminNotices';

/**
 * Unread Deal Admin reminders (manager nudges and admin escalations),
 * shown at the top of the Queue view behind the header "Today" icon.
 * Dismissing a reminder marks it read. Renders nothing when there are none.
 */
export function DealAdminNoticesStrip() {
  const { data: notices = [] } = useDealAdminNotices(10);
  const { mutate: markRead, isPending } = useMarkDealAdminNoticesRead();
  const unread = notices.filter((n) => !n.read_at);
  if (unread.length === 0) return null;

  return (
    <section aria-label="Deal Admin reminders" className="shrink-0 space-y-1.5 pb-2">
      {unread.map((notice) => (
        <div
          key={notice.id}
          className="flex items-start gap-2.5 rounded-md border border-primary/40 bg-primary/10 px-3 py-2"
        >
          <ClipboardCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-foreground break-words">{notice.title}</p>
            {notice.body && <p className="text-xs text-muted-foreground break-words">{notice.body}</p>}
            <p className="mt-0.5 text-[10px] text-muted-foreground">
              Deal Admin · {formatDistanceToNow(new Date(notice.created_at), { addSuffix: true })}
            </p>
          </div>
          <button
            type="button"
            aria-label={`Dismiss reminder: ${notice.title ?? 'Deal Admin reminder'}`}
            disabled={isPending}
            onClick={() => markRead([notice.id])}
            className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-white/10 hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </section>
  );
}
