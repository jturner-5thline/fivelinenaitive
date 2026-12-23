type Participant = { email?: string; name?: string };
type MailMessage = {
  id?: string; thread_id?: string; date?: number; folders?: string[];
  from?: Participant[]; to?: Participant[]; cc?: Participant[];
  subject?: string; snippet?: string; unread?: boolean; starred?: boolean;
};

const addresses = (participants?: Participant[]) =>
  (participants || []).map(p => String(p.email || "").trim().toLowerCase()).filter(e => e.includes("@"));

// Headers are sufficient for responsiveness; never replace a previously saved body.
export function sentMailRow(userId: string, ownEmail: string, message: MailMessage) {
  const sender = addresses(message.from)[0];
  const owner = ownEmail.trim().toLowerCase();
  const folders = message.folders || [];
  const sent = folders.some(f => f.toUpperCase() === "SENT") || (owner && sender === owner);
  if (!message.id || !sent || folders.some(f => ["DRAFT", "DRAFTS", "TRASH", "SPAM"].includes(f.toUpperCase()))) return null;
  const at = Number(message.date);
  if (!Number.isFinite(at) || at <= 0 || !Number.isFinite(new Date(at * 1000).getTime())) return null;
  return {
    user_id: userId, gmail_message_id: message.id, thread_id: message.thread_id || null,
    from_email: sender || null, from_name: message.from?.[0]?.name || null,
    to_emails: addresses(message.to), cc_emails: addresses(message.cc),
    subject: message.subject || null, snippet: message.snippet || null,
    labels: [...new Set([...folders, "SENT"])], is_read: message.unread === false,
    is_starred: message.starred === true, received_at: new Date(at * 1000).toISOString(),
  };
}

export type SentMailCacheRow = NonNullable<ReturnType<typeof sentMailRow>>;
export type SentMailWriteOptions = { onConflict: string; ignoreDuplicates: boolean };
export interface SentMailClient {
  from(table: string): { upsert(row: SentMailCacheRow, options: SentMailWriteOptions): PromiseLike<{ error: unknown }> };
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
}

export async function saveSentMail(
  client: SentMailClient,
  userId: string, ownEmail: string, message: MailMessage,
) {
  const row = sentMailRow(userId, ownEmail, message);
  if (!row) return false;
  const { data: allowed, error: accessError } = await client.rpc("is_5thline_user", { _user_id: userId });
  if (accessError) throw accessError;
  if (!allowed) return false;
  const { error } = await client.from("email_cache").upsert(row, {
    onConflict: "user_id,gmail_message_id", ignoreDuplicates: true,
  });
  if (error) throw error;
  return true;
}