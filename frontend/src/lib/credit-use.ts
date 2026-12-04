import type { CreditUse } from './contract';

const words: Record<CreditUse, string> = { TABLE: 'tables', CLASS: 'classes', COACHING: '1-1 coaching' };
const order: CreditUse[] = ['TABLE', 'CLASS', 'COACHING'];

/** "For tables only", or null when the credits work for everything. */
export function creditUseLabel(usableFor: CreditUse[]): string | null {
  const uses = order.filter(use => usableFor.includes(use));
  return uses.length === 0 || uses.length === order.length ? null : `For ${uses.map(use => words[use]).join(' and ')} only`;
}
