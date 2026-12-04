import { z } from 'zod';
import type { Page } from './contract.js';

/** Query of every growing list. The cursor is the last row's id. */
export const pageQuery = z.object({ cursor: z.string().max(64).optional(), take: z.coerce.number().int().min(1).max(100).default(25) });

/** Fetch `take + 1` rows, then this decides whether there is another page. */
export function pageOf<Row extends { id: string }, Item>(rows: Row[], take: number, json: (row: Row) => Item): Page<Item> {
  const shown = rows.slice(0, take);
  return { items: shown.map(json), nextCursor: rows.length > take ? shown.at(-1)!.id : null };
}
