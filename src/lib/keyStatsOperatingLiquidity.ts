type BankAccount = { name: string; realm_id: string; current_balance: number | null };

// The caller reads Bank accounts only; subsidiary balances have their own rows.
export function computeOperatingLiquidity(bankAccounts: readonly BankAccount[]): number | null {
  const rows = bankAccounts.filter(account => {
    const name = (account.name || '').toLowerCase();
    return account.realm_id === '123146077561874'
      && !name.includes('tax')
      && !/m\s*&\s*t/.test(name);
  });
  return rows.length
    ? rows.reduce((total, account) => total + (Number(account.current_balance) || 0), 0)
    : null;
}