/**
 * Turns a failed backend-function call into a diagnosable message: the HTTP
 * status and the function's own error text, instead of the client's generic
 * "Edge Function returned a non-2xx status code". Import-safe: no imports.
 */
const MAX_DETAIL = 300;

export async function describeFunctionError(error: unknown): Promise<string> {
  const message = error instanceof Error
    ? error.message
    : typeof error === 'object' && error && 'message' in error
      ? String((error as { message: unknown }).message)
      : String(error);
  const context = (error as { context?: unknown } | null)?.context as
    | { status?: unknown; statusText?: unknown; clone?: () => { text: () => Promise<string> }; text?: () => Promise<string> }
    | undefined;
  if (!context || typeof context.status !== 'number') return message;

  let detail = '';
  try {
    const raw = typeof context.clone === 'function' ? await context.clone().text() : await context.text?.();
    const text = String(raw ?? '').trim();
    if (text) {
      try {
        const parsed: unknown = JSON.parse(text);
        const body = parsed as { error?: unknown; message?: unknown } | null;
        const inner = body && typeof body === 'object' ? body.error ?? body.message : null;
        detail = typeof inner === 'string' ? inner : inner ? JSON.stringify(inner) : text;
      } catch {
        detail = text;
      }
    }
  } catch {
    // The body was already consumed or unreadable; the status alone is still useful.
  }
  const statusText = typeof context.statusText === 'string' && context.statusText ? ` ${context.statusText}` : '';
  const status = `HTTP ${context.status}${statusText}`;
  return detail ? `${status}: ${detail.slice(0, MAX_DETAIL)}` : `${status} (${message})`;
}
