/**
 * In-memory stand-in for the Supabase client. Writes are applied to plain rows,
 * recorded for assertions, and can be made to fail or to answer late.
 */
export type FakeRow = Record<string, any>;
type Op = 'select' | 'update' | 'insert' | 'upsert';

export function createFakeDb() {
  let clock = Date.parse('2026-06-01T00:00:00Z');
  const tables: Record<string, FakeRow[]> = {};
  const writes: { table: string; op: Op; values: FakeRow; matched: number }[] = [];
  const failures: { table: string; op: Op; skip: number }[] = [];
  const holds: { table: string; op: Op; gate: Promise<void> }[] = [];
  const listeners: Record<string, Set<() => void>> = {};
  const stamp = () => new Date((clock += 1000)).toISOString();

  function query(table: string) {
    let op: Op = 'select';
    let values: FakeRow = {};
    let conflictKey = 'id';
    const filters: ((row: FakeRow) => boolean)[] = [];

    const run = async (one: 'single' | 'maybe' | null) => {
      const failure = failures.findIndex((f) => f.table === table && f.op === op);
      if (failure >= 0) {
        if (failures[failure].skip > 0) failures[failure].skip -= 1;
        else {
          failures.splice(failure, 1);
          return { data: null, error: { message: `${op} failed` } };
        }
      }
      const rows = (tables[table] ??= []);
      let result = rows.filter((row) => filters.every((f) => f(row)));
      if (op === 'update') {
        result.forEach((row) => Object.assign(row, values, 'updated_at' in row ? { updated_at: stamp() } : {}));
      } else if (op === 'insert' || op === 'upsert') {
        const existing = op === 'upsert' ? rows.find((r) => r[conflictKey] === values[conflictKey]) : undefined;
        const row = existing ?? { id: `${table}-${rows.length + 1}` };
        Object.assign(row, values, { updated_at: stamp() });
        if (!existing) rows.push(row);
        result = [row];
      }
      if (op !== 'select') writes.push({ table, op, values: { ...values }, matched: result.length });
      // Take the answer now, so a late response shows what was true when it ran.
      const copy = result.map((row) => ({ ...row }));
      const held = holds.findIndex((h) => h.table === table && h.op === op);
      if (held >= 0) await holds.splice(held, 1)[0].gate;
      if (one === 'single' && copy.length !== 1) return { data: null, error: { message: 'no rows' } };
      return { data: one ? copy[0] ?? null : copy, error: null };
    };

    const builder: any = {
      select: () => builder,
      order: () => builder,
      limit: () => builder,
      update: (v: FakeRow) => { op = 'update'; values = v; return builder; },
      insert: (v: FakeRow) => { op = 'insert'; values = v; return builder; },
      upsert: (v: FakeRow, options?: { onConflict?: string }) => {
        op = 'upsert'; values = v; conflictKey = options?.onConflict ?? 'id'; return builder;
      },
      eq: (column: string, value: unknown) => { filters.push((r) => r[column] === value); return builder; },
      neq: (column: string, value: unknown) => { filters.push((r) => r[column] !== value); return builder; },
      in: (column: string, list: unknown[]) => { filters.push((r) => list.includes(r[column])); return builder; },
      ilike: (column: string, value: string) => {
        filters.push((r) => String(r[column] ?? '').toLowerCase() === value.toLowerCase());
        return builder;
      },
      single: () => run('single'),
      maybeSingle: () => run('maybe'),
      then: (resolve: any, reject: any) => run(null).then(resolve, reject),
    };
    return builder;
  }

  const client = {
    from: query,
    channel: (name: string) => {
      const callbacks: (() => void)[] = [];
      const channel: any = {
        on: (_type: string, _filter: unknown, callback: () => void) => {
          callbacks.push(callback);
          (listeners[name] ??= new Set()).add(callback);
          return channel;
        },
        subscribe: () => channel,
        unsubscribe: () => callbacks.forEach((c) => listeners[name]?.delete(c)),
      };
      return channel;
    },
    removeChannel: (channel: { unsubscribe: () => void }) => channel.unsubscribe(),
    storage: {
      from: () => ({
        createSignedUrls: async (paths: string[]) => ({
          data: paths.map((path) => ({ path, signedUrl: `https://files.test/${path}?token=fresh` })),
          error: null,
        }),
      }),
    },
    auth: { getUser: async () => ({ data: { user: null }, error: null }) },
  };

  return {
    client,
    tables,
    writes,
    stamp,
    reset() {
      Object.keys(tables).forEach((k) => delete tables[k]);
      Object.keys(listeners).forEach((k) => delete listeners[k]);
      writes.length = 0;
      failures.length = 0;
      holds.length = 0;
    },
    /** Fail the next matching request, after letting `skip` of them through. */
    failNext(table: string, op: Op, skip = 0) { failures.push({ table, op, skip }); },
    /** Delay the answer to the next matching request until the result is called. */
    holdNext(table: string, op: Op) {
      let release!: () => void;
      holds.push({ table, op, gate: new Promise<void>((resolve) => { release = resolve; }) });
      return release;
    },
    /** Fire the live-update callbacks, as another person's change would. */
    emitChange() { Object.values(listeners).forEach((set) => set.forEach((callback) => callback())); },
  };
}
