// Read-only QuickBooks Online access shared by the sync functions: retries for
// rate limits and timeouts, complete paged queries, and the access token.
// Nothing here ever writes to QuickBooks.

export const QB_API_BASE = "https://quickbooks.api.intuit.com/v3/company";
const QB_TOKEN_URL = "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer";

/** Most rows QuickBooks returns for one query page. */
export const QB_PAGE_SIZE = 1000;
const MAX_PAGES = 500;
const MAX_ATTEMPTS = 4;
const REQUEST_TIMEOUT_MS = 45_000;
const MAX_WAIT_MS = 60_000;
const RETRY_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

export interface RequestOptions {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** 1s, 3s, 9s, or what QuickBooks asks for in Retry-After. */
function backoffMs(attempt: number, retryAfter: string | null): number {
  const seconds = Number(retryAfter);
  if (retryAfter && Number.isFinite(seconds) && seconds > 0) return Math.min(seconds * 1000, MAX_WAIT_MS);
  return 1000 * 3 ** (attempt - 1);
}

/** GET a QuickBooks JSON resource; throws unless a complete, successful answer arrives. */
export async function qbGet(url: string, accessToken: string, options: RequestOptions = {}): Promise<any> {
  const { fetchImpl = fetch, sleep = wait, timeoutMs = REQUEST_TIMEOUT_MS } = options;
  for (let attempt = 1; ; attempt++) {
    let retryAfter: string | null = null;
    let failure: Error;
    try {
      const response = await fetchImpl(url, {
        method: "GET",
        headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.ok) return await response.json();
      const body = await response.text();
      console.error(`[QuickBooks API] ${response.status} for ${url}: ${body.slice(0, 500)}`);
      failure = new Error(`API error: ${response.status}`);
      if (!RETRY_STATUSES.has(response.status)) throw Object.assign(failure, { final: true });
      retryAfter = response.headers.get("Retry-After");
    } catch (e) {
      if ((e as { final?: boolean }).final) throw e;
      // Network failure, timeout or a body cut off part way through.
      failure = e instanceof Error ? e : new Error(String(e));
    }
    if (attempt >= MAX_ATTEMPTS) throw failure;
    await sleep(backoffMs(attempt, retryAfter));
  }
}

/** Runs one QuickBooks query-language statement and returns the parsed answer. */
export type QbQuery = (statement: string) => Promise<any>;

export function queryRunner(realmId: string, accessToken: string, options: RequestOptions = {}): QbQuery {
  return (statement) =>
    qbGet(`${QB_API_BASE}/${realmId}/query?query=${encodeURIComponent(statement)}`, accessToken, options);
}

/**
 * Every record of `entity`, read page by page in Id order until a page comes
 * back short. Throws if any page fails or is unreadable, so a caller never
 * mistakes part of the list for all of it.
 */
export async function fetchAllRecords<T extends { Id: string }>(
  query: QbQuery,
  entity: string,
  pageSize: number = QB_PAGE_SIZE,
): Promise<T[]> {
  const byId = new Map<string, T>();
  for (let page = 0; page < MAX_PAGES; page++) {
    const data = await query(
      `SELECT * FROM ${entity} ORDERBY Id STARTPOSITION ${page * pageSize + 1} MAXRESULTS ${pageSize}`,
    );
    const response = data?.QueryResponse;
    if (!response || typeof response !== "object") throw new Error(`Unreadable ${entity} page from QuickBooks`);
    const items: T[] = response[entity] ?? [];
    for (const item of items) byId.set(item.Id, item);
    if (items.length < pageSize) return [...byId.values()];
  }
  throw new Error(`${entity} paging did not finish after ${MAX_PAGES} pages`);
}

const LOOKUP_CHUNK = 200;

/** Which of `ids` QuickBooks still holds, asked for by Id. */
export async function findExistingIds(query: QbQuery, entity: string, ids: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (let i = 0; i < ids.length; i += LOOKUP_CHUNK) {
    const list = ids.slice(i, i + LOOKUP_CHUNK).map((id) => `'${String(id).replace(/[^A-Za-z0-9-]/g, "")}'`);
    const data = await query(`SELECT * FROM ${entity} WHERE Id IN (${list.join(", ")}) MAXRESULTS ${QB_PAGE_SIZE}`);
    const response = data?.QueryResponse;
    if (!response || typeof response !== "object") throw new Error(`Unreadable ${entity} lookup from QuickBooks`);
    for (const item of response[entity] ?? []) found.add(item.Id);
  }
  return found;
}

export interface QbTokenRow {
  id: string;
  realm_id: string;
  access_token: string;
  refresh_token: string;
  expires_at: string;
}

/** The stored access token, refreshed (and saved) when it has expired. */
export async function getAccessToken(supabase: any, token: QbTokenRow): Promise<string> {
  if (new Date(token.expires_at) >= new Date()) return token.access_token;
  const credentials = btoa(`${Deno.env.get("QUICKBOOKS_CLIENT_ID")}:${Deno.env.get("QUICKBOOKS_CLIENT_SECRET")}`);
  const response = await fetch(QB_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: `Basic ${credentials}` },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: token.refresh_token }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Token refresh failed for realm ${token.realm_id}`);
  const next = await response.json();
  await supabase
    .from("quickbooks_tokens")
    .update({
      access_token: next.access_token,
      refresh_token: next.refresh_token || token.refresh_token,
      expires_at: new Date(Date.now() + next.expires_in * 1000).toISOString(),
    })
    .eq("id", token.id);
  return next.access_token;
}
