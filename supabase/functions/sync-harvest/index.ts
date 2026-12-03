import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { z } from 'npm:zod@3';
import { authenticateCronRequest } from '../_shared/cron-auth.ts';
import { canSyncHarvest, HARVEST_COMPANY_ID, HARVEST_START } from './logic.ts';
import { runHarvestSync, type HarvestState, type HarvestSyncDeps, type HarvestSyncMode } from './sync.ts';

const ACCOUNT_ID = '1772323';
type Named = { id?: number; name?: string; currency?: string };
type HarvestApiEntry = { id: number; spent_date: string; hours: number; billable: boolean; billable_rate: number | null; notes: string | null; client?: Named; project?: Named; task?: Named; user?: Named };
const schema = z.object({ action: z.enum(['status', 'sync']) }).strict();
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

function harvestDeps(url: string, service: string, key: string | undefined, gatewayKey: string | undefined): HarvestSyncDeps {
  const db = createClient(url, service, { auth: { persistSession: false } });
  return {
    now: () => new Date(),
    newRunId: () => crypto.randomUUID(),
    async loadState() {
      const { data, error } = await db.from('harvest_sync_state').select('*').eq('company_id', HARVEST_COMPANY_ID).maybeSingle();
      if (error) throw error;
      return data as HarvestState | null;
    },
    async saveState(patch) {
      const { error } = await db.from('harvest_sync_state').upsert({ company_id: HARVEST_COMPANY_ID, account_id: ACCOUNT_ID, ...patch, updated_at: new Date().toISOString() });
      if (error) throw error;
    },
    // Each call imports one bounded page; the existing complete snapshot stays visible until the last page.
    async fetchPage(through, page) {
      if (!key || !gatewayKey) throw new Error('Harvest connection is not configured');
      const upstream = await fetch(`https://connector-gateway.lovable.dev/udc_harvest/v2/time_entries?from=${HARVEST_START}&to=${through}&per_page=2000&page=${page}`, {
        headers: { Authorization: `Bearer ${gatewayKey}`, 'X-Connection-Api-Key': key, 'Harvest-Account-Id': ACCOUNT_ID, 'User-Agent': 'Naitive Harvest Integration' },
        signal: AbortSignal.timeout(45000),
      });
      if (!upstream.ok) throw new Error(`Harvest request failed (${upstream.status}): ${(await upstream.text()).slice(0, 300)}`);
      return await upstream.json();
    },
    async saveEntries(run, entries) {
      const rows = (entries as HarvestApiEntry[]).map((e) => ({
        company_id: HARVEST_COMPANY_ID, sync_run: run, harvest_id: e.id,
        spent_date: e.spent_date, hours: e.hours, billable: e.billable,
        billable_rate: e.billable_rate, currency: e.client?.currency,
        client_id: e.client?.id, client_name: e.client?.name,
        project_id: e.project?.id, project_name: e.project?.name, task_name: e.task?.name,
        user_id: e.user?.id, user_name: e.user?.name, notes: e.notes,
      }));
      for (let i = 0; i < rows.length; i += 500) {
        const { error } = await db.from('harvest_time_entries').upsert(rows.slice(i, i + 500), { onConflict: 'company_id,sync_run,harvest_id' });
        if (error) throw error;
      }
    },
  };
}

export async function handleHarvest(req: Request) {
  if (req.method === 'OPTIONS') return response('ok');
  if (req.method !== 'POST') return response({ error: 'Method not allowed' }, 405);
  const url = Deno.env.get('SUPABASE_URL');
  const anon = Deno.env.get('SUPABASE_ANON_KEY');
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anon || !service) return response({ error: 'Service unavailable' }, 503);
  const key = Deno.env.get('UDC_HARVEST_API_KEY');
  const gatewayKey = Deno.env.get('LOVABLE_API_KEY');

  // The daily schedule signs its request with the managed cron secret; everyone else must be a signed-in member.
  let mode: HarvestSyncMode = 'manual';
  let role = '';
  if (authenticateCronRequest(req) === null) {
    mode = 'scheduled';
  } else {
    const auth = req.headers.get('Authorization');
    if (!auth) return response({ error: 'Sign in required' }, 401);
    const client = createClient(url, anon, { global: { headers: { Authorization: auth } } });
    const { data: userData, error: authError } = await client.auth.getUser();
    if (authError || !userData.user) return response({ error: 'Sign in required' }, 401);
    const { data: member, error: memberError } = await client.from('company_members').select('role').eq('user_id', userData.user.id).eq('company_id', HARVEST_COMPANY_ID).maybeSingle();
    if (memberError || !member) return response({ error: 'Harvest is restricted to the 5th Line workspace' }, 403);
    role = member.role;
  }

  let action: 'status' | 'sync';
  try {
    const parsed = schema.safeParse(await req.json());
    if (!parsed.success) return response({ error: 'Invalid Harvest request' }, 400);
    action = parsed.data.action;
  } catch {
    return response({ error: 'Invalid Harvest request' }, 400);
  }

  const deps = harvestDeps(url, service, key, gatewayKey);
  const allowed = mode === 'scheduled' || canSyncHarvest(HARVEST_COMPANY_ID, role);
  if (action === 'status') {
    try {
      return response({ connected: Boolean(key && gatewayKey), canSync: allowed, state: await deps.loadState() });
    } catch (error) {
      return response({ error: error instanceof Error ? error.message : 'Harvest status failed' }, 500);
    }
  }
  if (!allowed) return response({ error: 'Only workspace owners and admins can sync Harvest' }, 403);
  const result = await runHarvestSync(deps, mode);
  return response(result.body, result.status);
}
if (import.meta.main) Deno.serve(handleHarvest);
