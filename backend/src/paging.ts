import { z } from 'zod';
import type { Page } from './contract.js';

/** Query of every growing list. The cursor is the last row's id. */
export const pageQuery = z.object({ cursor: z.string().max(64).optional(), take: z.coerce.number().int().min(1).max(100).default(25) });

/** Fetch `take + 1` rows, then this decides whether there is another page. */
export function pageOf<Row extends { id: string }, Item>(rows: Row[], take: number, json: (row: Row) => Item): Page<Item> {
  const shown = rows.slice(0, take);
  return { items: shown.map(json), nextCursor: rows.length > take ? shown.at(-1)!.id : null };
}

/** Prisma starts a page after the cursor's row wherever that row sorts, even a
 * row the list leaves out, so someone else's id would show where their row falls
 * and hide one of the person's own. A cursor counts only when `inList` finds it
 * among the person's (or the club's) own rows. Undefined means "answer an empty
 * page", as an unknown cursor always did. */
export async function pageFrom(cursor: string | undefined, inList: (id: string) => Promise<unknown>): Promise<{ cursor?: { id: string }; skip?: number } | undefined> {
  if (!cursor) return {};
  return await inList(cursor) ? { cursor: { id: cursor }, skip: 1 } : undefined;
}
export const emptyPage = { items: [], nextCursor: null } satisfies Page<never>;
