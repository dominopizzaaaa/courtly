import { Prisma } from '@prisma/client';
import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { app } from '../src/app.js';
import { createPerson } from '../src/sample-club.js';
import { isTransactionConflict, isTransactionTimeout, prisma, retryingTransaction, serializableTransaction } from '../src/db.js';

afterAll(async () => { await prisma.$disconnect(); });

const conflict = (code = 'P2034', meta: Record<string, unknown> = {}) =>
  new Prisma.PrismaClientKnownRequestError('Transaction failed due to a write conflict or a deadlock', {
    code, clientVersion: Prisma.prismaVersion.client, meta,
  });

describe('transaction conflict retries', () => {
  it('recognises serialization and deadlock aborts only', () => {
    expect(isTransactionConflict(conflict())).toBe(true);
    expect(isTransactionConflict(conflict('P2010', { code: '40001', message: 'could not serialize access' }))).toBe(true);
    expect(isTransactionConflict(conflict('P2010', { code: '40P01', message: 'deadlock detected' }))).toBe(true);
    expect(isTransactionConflict(conflict('P2002'))).toBe(false);
    expect(isTransactionConflict(conflict('P2010', { code: '23505' }))).toBe(false);
    expect(isTransactionConflict(new Error('P2034'))).toBe(false);
  });

  it('runs both again when two real transactions block each other', async () => {
    const [one, two] = [await createPerson(prisma, 'Dead Lock'), await createPerson(prisma, 'Lock Dead')];
    let starts = 0;
    const rename = (first: string, second: string, name: string) => retryingTransaction(async tx => {
      starts += 1;
      await tx.user.update({ where: { id: first }, data: { name } });
      if (starts <= 2) await new Promise(resolve => setTimeout(resolve, 200));
      await tx.user.update({ where: { id: second }, data: { name } });
    });
    await Promise.all([rename(one.id, two.id, 'A'), rename(two.id, one.id, 'B')]);
    expect(starts).toBeGreaterThan(2);
    const names = (await prisma.user.findMany({ where: { id: { in: [one.id, two.id] } } })).map(person => person.name);
    expect(new Set(names).size).toBe(1);
  }, 15_000);
  it('runs a conflicted transaction again and returns the committed attempt', async () => {
    let attempts = 0;
    const isolation: string[] = [];
    const result = await serializableTransaction(async tx => {
      attempts += 1;
      const [row] = await tx.$queryRaw<{ level: string }[]>`SELECT current_setting('transaction_isolation') AS level`;
      isolation.push(row.level);
      if (attempts < 3) throw conflict();
      return 'committed';
    });
    expect(result).toBe('committed');
    expect(attempts).toBe(3);
    expect(isolation).toEqual(['serializable', 'serializable', 'serializable']);
  });

  it('does not retry ordinary failures and gives up on a persistent conflict', async () => {
    let attempts = 0;
    await expect(retryingTransaction(async () => {
      attempts += 1;
      throw conflict('P2002');
    })).rejects.toMatchObject({ code: 'P2002' });
    expect(attempts).toBe(1);

    attempts = 0;
    await expect(retryingTransaction(async () => {
      attempts += 1;
      throw conflict();
    })).rejects.toMatchObject({ code: 'P2034' });
    expect(attempts).toBe(8);
  });
});

describe('transaction time limits', () => {
  it('lets a transaction without its own limit outlive the five-second Prisma default', async () => {
    await expect(prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_sleep(5.5)`;
      return tx.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok`;
    })).resolves.toEqual([{ ok: 1 }]);
  }, 15_000);

  it('answers a real transaction timeout with a retryable 503', async () => {
    const timeout = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_sleep(0.3)`;
      await tx.$queryRaw`SELECT 1`;
    }, { timeout: 100 }).catch((error: unknown) => error);
    expect(isTransactionTimeout(timeout)).toBe(true);
    expect(isTransactionTimeout(conflict())).toBe(false);

    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const lookups = [
      vi.spyOn(prisma.business, 'findUnique').mockRejectedValue(timeout),
      vi.spyOn(prisma.business, 'findFirst').mockRejectedValue(timeout),
    ];
    try {
      const response = await request(app).get('/api/public/clubs/any-club');
      expect(response.status).toBe(503);
      expect(response.headers['retry-after']).toBe('5');
      expect(response.body).toEqual({
        error: 'This is taking longer than usual. Please try again in a moment.', code: 'TRY_AGAIN',
      });
      expect(log).toHaveBeenCalled();
    } finally { for (const spy of [...lookups, log]) spy.mockRestore(); }
  });
});
