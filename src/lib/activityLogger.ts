import { supabase } from "@/integrations/supabase/client";
import { insertUserActivity } from "@/lib/activityLogInsert";

/**
 * Lightweight, fire-and-forget activity logger that writes to public.user_activity_log.
 * Failures are swallowed (best-effort instrumentation).
 */
export type ActivityEventType =
  | "page_view"
  | "sign_in"
  | "sign_out"
  | "feature_used";

export interface LogActivityInput {
  event_type: ActivityEventType | string;
  event_data?: Record<string, unknown>;
  company_id?: string | null;
}

export function logActivity(input: LogActivityInput): void {
  void (async () => {
    try {
      const { data: auth } = await supabase.auth.getUser();
      const userId = auth?.user?.id;
      if (!userId) return;

      await insertUserActivity(supabase, userId, input);
    } catch {
      // best-effort
    }
  })();
}