/**
 * In-memory stand-in for the tables the lifecycle follow-up touches. Like the
 * real database, it refuses a task assignee that is not a user id and reports
 * that as `{ error }` without throwing.
 */
type Row = Record<string, unknown>;

export const FIFTH_LINE = '44556c46-9127-4b12-b14e-d6fee784afcf';
export const ACTOR = 'aaaaaaaa-0000-4000-8000-000000000001';
export const OWNER = 'aaaaaaaa-0000-4000-8000-000000000002';
export const TWIN_A = 'aaaaaaaa-0000-4000-8000-000000000003';
export const TWIN_B = 'aaaaaaaa-0000-4000-8000-000000000004';
export const OUTSIDER = 'aaaaaaaa-0000-4000-8000-000000000005';
export const DEAL_ID = '11111111-1111-4111-8111-111111111111';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What deals.deal_owner can hold, and who the follow-up should go to. */
export const OWNER_CASES: [label: string, owner: string | null, assignee: string, matched: boolean][] = [
  ['a name', 'Paz Piña', OWNER, true],
  ['a name typed loosely', '  paz  pina ', OWNER, true],
  ['a user id', OWNER, OWNER, true],
  ['blank', null, ACTOR, false],
  ['a HubSpot number', '42024321', ACTOR, false],
  ['a name nobody has', 'Chandler Minaldi', ACTOR, false],
  ['a name two people share', 'Sam Lee', ACTOR, false],
  ['the id of someone outside the company', OUTSIDER, ACTOR, false],
];

export function followUpDb() {
  const tables: Record<string, Row[]> = {
    company_members: [ACTOR, OWNER, TWIN_A, TWIN_B].map((user_id) => ({ user_id, company_id: FIFTH_LINE })),
    profiles: [
      { user_id: ACTOR, display_name: 'James Turner' },
      { user_id: OWNER, display_name: 'Paz', first_name: 'Paz', last_name: 'Piña' },
      { user_id: TWIN_A, display_name: 'Sam Lee' },
      { user_id: TWIN_B, display_name: 'Sam Lee' },
      { user_id: OUTSIDER, display_name: 'Chandler Minaldi' },
    ],
    tasks: [],
    deals: [],
    deal_pipelines: [],
    flex_info_notifications: [],
    notification_instances: [],
  };
  const failures: { table: string; op: 'insert' | 'select'; message: string }[] = [];
  let ids = 0;

  const from = (table: string) => {
    const filters: ((row: Row) => boolean)[] = [];
    let op: 'select' | 'insert' | 'update' = 'select';
    let payload: Row = {};
    const run = () => {
      const failure = failures.find((f) => f.table === table && f.op === op);
      if (failure) return { data: null, error: { message: failure.message } };
      if (op !== 'select' && table === 'tasks' && 'assigned_to' in payload && !UUID.test(String(payload.assigned_to))) {
        return { data: null, error: { message: `invalid input syntax for type uuid: "${payload.assigned_to}"` } };
      }
      const rows = (tables[table] ??= []);
      if (op === 'insert') {
        const row = { id: `task-${++ids}`, archived_at: null, ...payload };
        rows.push(row);
        return { data: [{ ...row }], error: null };
      }
      const hits = rows.filter((row) => filters.every((f) => f(row)));
      if (op === 'update') hits.forEach((row) => Object.assign(row, payload));
      return { data: hits.map((row) => ({ ...row })), error: null };
    };
    const one = async () => {
      const { data, error } = run();
      return { data: data?.[0] ?? null, error };
    };
    const builder = {
      select: () => builder,
      order: () => builder,
      contains: () => builder,
      eq: (key: string, value: unknown) => { filters.push((r) => r[key] === value); return builder; },
      neq: (key: string, value: unknown) => { filters.push((r) => r[key] !== value); return builder; },
      is: (key: string, value: unknown) => { filters.push((r) => (r[key] ?? null) === value); return builder; },
      in: (key: string, values: unknown[]) => { filters.push((r) => values.includes(r[key])); return builder; },
      not: (key: string, _op: string, list: string) => {
        const values = list.slice(1, -1).split(',');
        filters.push((r) => !values.includes(String(r[key])));
        return builder;
      },
      insert: (row: Row) => { op = 'insert'; payload = row; return builder; },
      update: (patch: Row) => { op = 'update'; payload = patch; return builder; },
      single: one,
      maybeSingle: one,
      then: (resolve: (value: ReturnType<typeof run>) => unknown) => Promise.resolve(run()).then(resolve),
    };
    return builder;
  };

  return {
    from,
    tables,
    failures,
    followUps: () => tables.tasks.filter((t) => String(t.title).startsWith('Follow Up on')),
  };
}
