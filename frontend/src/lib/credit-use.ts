import type { CreditUse, Wallet } from './contract';

const words: Record<CreditUse, string> = { TABLE: 'tables', CLASS: 'classes', COACHING: '1-1' };
const order = Object.keys(words) as CreditUse[];

/** "For tables only" or "For classes and 1-1". Null when the credits work for
 * everything, because then there is nothing to say. */
export function creditUseLabel(usableFor: readonly CreditUse[]): string | null {
  const uses = order.filter(use => usableFor.includes(use)).map(use => words[use]);
  if (!uses.length || uses.length === order.length) return null;
  return uses.length === 1 ? `For ${uses[0]} only` : `For ${uses.join(' and ')}`;
}

/** "200 can be spent on tables, 207.5 on classes and 1-1." Null when every
 * credit works for everything, because then the total says it all. */
export function usableText(wallet: Pick<Wallet, 'balance' | 'usable'>): string | null {
  if (order.every(use => wallet.usable[use] === wallet.balance)) return null;
  const amounts = [...new Set(order.map(use => wallet.usable[use]))];
  const parts = amounts.map(amount => ({ amount, on: order.filter(use => wallet.usable[use] === amount).map(use => words[use]).join(' and ') }));
  return `${parts.map(({ amount, on }, index) => `${new Intl.NumberFormat('en-SG', { maximumFractionDigits: 2 }).format(amount / 100)}${index ? '' : ' can be spent'} on ${on}`).join(', ')}.`;
}
