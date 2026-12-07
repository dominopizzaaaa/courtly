import { beforeEach, expect, it, vi } from 'vitest';
import type { User } from '@prisma/client';
const mocks = vi.hoisted(() => ({
  order: { findFirst: vi.fn() }, paymentRefund: { findFirstOrThrow: vi.fn(), findFirst: vi.fn() },
  claim: vi.fn(), takeBack: vi.fn(), lock: vi.fn(), provider: { createRefund: vi.fn(), retrieveRefund: vi.fn() },
}));
vi.mock('../src/db.js', () => ({ prisma: {}, retryingTransaction: (run: (tx: unknown) => unknown) => run(mocks) }));
vi.mock('../src/locks.js', () => ({ lockOrder: mocks.lock }));
vi.mock('../src/audit.js', () => ({ recordAudit: vi.fn() }));
vi.mock('../src/notify.js', () => ({ notify: vi.fn(), teamWith: vi.fn() }));
vi.mock('../src/payments/runtime.js', () => ({ paymentRuntime: { provider: mocks.provider }, providerHttpError: (error: unknown) => error }));
vi.mock('../src/money/orders.js', () => ({
  claimStaffWrite: mocks.claim, takeBackOrder: mocks.takeBack, giveBackOrder: vi.fn(), ownRefunds: (orderId: string) => ({ orderId }), settleRefunds: vi.fn(), DUPLICATE_PAYMENT: 'DUPLICATE',
  REFUND_OUTCOME_UNKNOWN: 'OUTCOME_UNKNOWN', unknownRefund: { status: 'FAILED', failureCode: 'OUTCOME_UNKNOWN' },
}));
import { refundOrder } from '../src/payments/refunds.js';
const input = { idempotencyKey: 'same-request', amount: 1000, reason: 'Asked for it' };
const actor = { id: 'staff' } as User;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.claim.mockResolvedValue({ replay: true, resultId: 'original-refund' });
});
it.each(['PENDING', 'SUCCEEDED'])('replays an original %s refund without calling the provider or taking anything back again', async status => {
  // A full refund replay must be checked before refusing a REFUNDED order.
  mocks.order.findFirst.mockResolvedValue({ id: 'order', status: 'REFUNDED' });
  mocks.paymentRefund.findFirstOrThrow.mockResolvedValue({ id: 'original-refund', status });
  await refundOrder('club', 'order', input, actor);
  expect(mocks.paymentRefund.findFirstOrThrow).toHaveBeenCalledWith({ where: { id: 'original-refund', businessId: 'club', orderId: 'order' } });
  expect(mocks.paymentRefund.findFirst).not.toHaveBeenCalled();
  expect(mocks.provider.createRefund).not.toHaveBeenCalled();
  expect(mocks.provider.retrieveRefund).not.toHaveBeenCalled();
  expect(mocks.takeBack).not.toHaveBeenCalled();
});
it.each(['FAILED', 'CANCELLED'])('keeps an original %s refund failed when its request is replayed', async status => {
  mocks.order.findFirst.mockResolvedValue({ id: 'order', status: 'PAID' });
  mocks.paymentRefund.findFirstOrThrow.mockResolvedValue({ id: 'original-refund', status });
  await expect(refundOrder('club', 'order', input, actor)).rejects.toMatchObject({ status: 409 });
  expect(mocks.provider.createRefund).not.toHaveBeenCalled();
  expect(mocks.takeBack).not.toHaveBeenCalled();
});
it('replays taking back a free counter sale without looking for a zero-value refund', async () => {
  mocks.order.findFirst.mockResolvedValue({ id: 'order', status: 'REFUNDED' });
  await refundOrder('club', 'order', { ...input, amount: 0 }, actor);
  expect(mocks.paymentRefund.findFirstOrThrow).not.toHaveBeenCalled();
  expect(mocks.takeBack).not.toHaveBeenCalled();
});
