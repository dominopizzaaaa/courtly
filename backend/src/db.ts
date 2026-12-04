import './config.js';
import { Prisma, PrismaClient } from '@prisma/client';
// Prisma's own default gives up after five seconds, which a transaction waiting
// on a schedule or payment lock over a slow link can exceed. Callers may still
// pass a different limit.
export const TRANSACTION_TIMEOUT_MS = 30_000;
export const prisma = new PrismaClient({
  transactionOptions: { timeout: TRANSACTION_TIMEOUT_MS, maxWait: 5_000 },
});

type TransactionOptions = {
  maxWait?: number;
  timeout?: number;
  isolationLevel?: Prisma.TransactionIsolationLevel;
};

// Serializable aborts cluster when several sign-ups or roster edits land at
// once; eight jittered attempts (at most ~3s of waiting) clear real bursts.
const TRANSACTION_ATTEMPTS = 8;

/**
 * PostgreSQL aborted the whole transaction because of a serialization
 * conflict or a deadlock. Nothing it wrote survived, so it can run again.
 * Serializable transactions also raise this for unrelated tenants whose
 * reads merely shared an index page, so it is not evidence of a real race.
 */
export function isTransactionConflict(error: unknown) {
  const aborted = /40001|40P01|could not serialize access|deadlock detected/;
  // Prisma has no code of its own for a deadlock between ordinary queries.
  if (error instanceof Prisma.PrismaClientUnknownRequestError) return aborted.test(error.message);
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  return error.code === 'P2034' || (error.code === 'P2010' && aborted.test(JSON.stringify(error.meta ?? {})));
}

/**
 * Prisma gave up waiting: the transaction outlived its time limit and was
 * rolled back, or no connection became free. The request can be sent again.
 */
export function isTransactionTimeout(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && ['P2028', 'P2024'].includes(error.code);
}

/**
 * Run a transaction, retrying conflict aborts with jittered backoff. The
 * callback must only touch the database (outbox rows included): it may run
 * several times, and only the final committed attempt is observable.
 */
export async function retryingTransaction<T>(
  operation: (tx: Prisma.TransactionClient) => Promise<T>,
  options: TransactionOptions = {},
) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await prisma.$transaction(operation, options);
    } catch (error) {
      if (!isTransactionConflict(error) || attempt >= TRANSACTION_ATTEMPTS) throw error;
      await new Promise(resolve => setTimeout(resolve, Math.random() * 15 * 2 ** Math.min(attempt, 6)));
    }
  }
}

/** A Serializable transaction that survives the conflict aborts Serializable implies. */
export function serializableTransaction<T>(
  operation: (tx: Prisma.TransactionClient) => Promise<T>,
  options: Omit<TransactionOptions, 'isolationLevel'> = {},
) {
  return retryingTransaction(operation, { ...options, isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
