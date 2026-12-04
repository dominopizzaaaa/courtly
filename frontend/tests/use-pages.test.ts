import { expect, it } from 'vitest';
import { loadRows } from '../src/lib/use-pages';

/** A list of numbers behind the API's own paging: 25 rows, or `take` up to 100. */
function list(rows: number[]) {
  const asked: string[] = [];
  const get = async <R,>(path: string): Promise<R> => {
    asked.push(path);
    const params = new URL(path, 'https://courtly.local').searchParams;
    const take = Number(params.get('take') ?? 25);
    if (take > 100) throw new Error('The API gives 100 at most');
    const start = params.has('cursor') ? rows.indexOf(Number(params.get('cursor'))) + 1 : 0;
    const items = rows.slice(start, start + take);
    return { items, nextCursor: start + take < rows.length ? String(items.at(-1)) : null, taken: rows.length } as R;
  };
  return { asked, get };
}
const numbers = (count: number, from = 0) => Array.from({ length: count }, (_, index) => index + from);

it('starts a list with one plain request', async () => {
  const { asked, get } = list(numbers(60));
  expect(await loadRows('/orders?status=PAID', 0, get)).toEqual({ items: numbers(25), nextCursor: '24', taken: 60 });
  expect(asked).toEqual(['/orders?status=PAID']);
});

it('loads as many rows again as are on screen, with what is new at the top', async () => {
  const { asked, get } = list([-1, ...numbers(400)]);
  const again = await loadRows<number, { items: number[]; nextCursor: string | null }>('/orders', 250, get);
  expect(again.items).toEqual([-1, ...numbers(249)]);
  expect(again.nextCursor).toBe('248');
  expect(asked).toEqual(['/orders?take=100', '/orders?take=100&cursor=98', '/orders?take=50&cursor=198']);
});

it('keeps a whole list whole when a row is added', async () => {
  const { get } = list(numbers(31));
  expect(await loadRows('/players', 30, get)).toMatchObject({ items: numbers(31), nextCursor: null });
});
