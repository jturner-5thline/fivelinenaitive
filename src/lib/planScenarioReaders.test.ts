import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** Every app file that queries plan targets must say which scenario it reads or writes, so nothing mixes plans. */
function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { if (name !== '__tests__' && name !== 'integrations') sources(p, out); }
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}
describe('plan target readers', () => {
  it('all name a scenario', () => {
    const readers = sources('src').filter((p) => /from\(\s*['"]insights_metric_targets['"]/.test(readFileSync(p, 'utf8')));
    expect(readers.length).toBeGreaterThan(8);
    expect(readers.filter((p) => !readFileSync(p, 'utf8').includes('scenario'))).toEqual([]);
  });
  it('never reads or writes the retired Conservative plan', () => {
    const stale = sources('src').filter((p) => /(?:eq\(\s*['"]scenario['"]\s*,|scenario\s*:)\s*['"]conservative['"]/.test(readFileSync(p, 'utf8')));
    expect(stale).toEqual([]);
  });
  it('never save against the old one-plan-per-cell key', () => {
    const stale = sources('src').filter((p) => /onConflict: 'company_id,metric_key,period_month'/.test(readFileSync(p, 'utf8')));
    expect(stale).toEqual([]);
  });
});
