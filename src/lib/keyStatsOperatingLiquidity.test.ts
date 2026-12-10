import { describe, expect, it } from 'vitest';
import { computeOperatingLiquidity } from './keyStatsOperatingLiquidity';

describe('Key Stats operating liquidity', () => {
  const parent = '123146077561874';
  it('excludes subsidiary Chase accounts and preserves the negative Parent balance', () => {
    expect(computeOperatingLiquidity([
      { name: 'Chase Checking #8630', realm_id: parent, current_balance: -2971.34 },
      { name: 'Chase Checking #3965', realm_id: '9130350272677286', current_balance: 32.4 },
      { name: 'Chase Checking #2681', realm_id: '193514877331929', current_balance: 520.53 },
      { name: 'Chase Ckg x0661', realm_id: '9341451968897660', current_balance: 11883.84 },
    ])).toBe(-2971.34);
  });
  it('excludes Parent M&T and tax accounts regardless of case or spacing', () => {
    expect(computeOperatingLiquidity([
      { name: 'Chase Checking #8630', realm_id: parent, current_balance: -2971.34 },
      { name: 'M&T Checking for Business (0054) - 8', realm_id: parent, current_balance: 1048.42 },
      { name: 'M & T Operating', realm_id: parent, current_balance: 500 },
      { name: 'TAX Reserve Account #1390', realm_id: parent, current_balance: 100 },
    ])).toBe(-2971.34);
  });
  it('sums all eligible Parent bank accounts without requiring Chase or operating in their names', () => {
    expect(computeOperatingLiquidity([
      { name: 'Checking', realm_id: parent, current_balance: 125 },
      { name: 'Another bank', realm_id: parent, current_balance: 75 },
      { name: 'Empty balance', realm_id: parent, current_balance: null },
    ])).toBe(200);
  });
  it('returns unavailable without matching accounts, but preserves a matching zero balance', () => {
    expect(computeOperatingLiquidity([])).toBeNull();
    expect(computeOperatingLiquidity([{ name: 'Chase', realm_id: 'other', current_balance: 50 }])).toBeNull();
    expect(computeOperatingLiquidity([{ name: 'Checking', realm_id: parent, current_balance: 0 }])).toBe(0);
  });
});