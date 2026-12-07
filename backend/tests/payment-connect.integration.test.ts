import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { config } from '../src/config.js';
import type { StripeStatus } from '../src/contract.js';
import { prisma } from '../src/db.js';
import { acceptsOnlinePayments, applyConnectedAccount, connectState, onlinePaymentAvailable, providerAccountStatus, requirementSummary } from '../src/payments/connect.js';
import { PaymentProviderError, type ProviderConnectedAccount } from '../src/payments/provider.js';
import { paymentRuntime } from '../src/payments/runtime.js';
import { StripePaymentProvider, STRIPE_API_VERSION, connectedAccountFromStripe } from '../src/payments/stripe.js';
import { createPerson, createSampleClub, type SampleClub } from '../src/sample-club.js';
import { deliver, useFakeStripe } from './helpers/payments.js';
import { signIn } from './helpers/session.js';

afterAll(() => prisma.$disconnect());
afterEach(() => { vi.unstubAllGlobals(); });

const READY: Omit<ProviderConnectedAccount, 'id'> = {
  chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, currency: 'SGD',
  requirementsDue: [], pendingVerification: false, disabledReason: null,
};

describe('connected account status', () => {
  const pending = { ...READY, chargesEnabled: false, payoutsEnabled: false };
  it.each([
    ['needs information before submission', { ...pending, detailsSubmitted: false }, 'NEEDS_INFORMATION'],
    ['needs information when Stripe asks again', { ...pending, requirementsDue: ['external_account'] }, 'NEEDS_INFORMATION'],
    ['is under review', { ...pending, pendingVerification: true }, 'UNDER_REVIEW'],
    ['is restricted with nothing left to send', pending, 'RESTRICTED'],
    ['is restricted when rejected, whatever is due', {
      ...pending, requirementsDue: ['external_account'], disabledReason: 'rejected.fraud',
    }, 'RESTRICTED'],
    ['is ready', READY, 'READY'],
  ] as const)('%s', (_label, account, expected) => {
    expect(providerAccountStatus({ ...account, requirementsDue: [...account.requirementsDue] })).toBe(expected);
  });

  it('puts the Stripe codes in plain words without repeating them', () => {
    expect(requirementSummary(['representative.dob.day', 'representative.email', 'external_account', 'future.unknown']))
      .toEqual(['Details of the people who run the club', 'A bank account for payouts', 'Other details Stripe asks for']);
  });

  it('keeps only codes from a Stripe account, never submitted answers', () => {
    const parsed = connectedAccountFromStripe({
      id: 'acct_1', charges_enabled: false, payouts_enabled: false, details_submitted: true, default_currency: 'sgd',
      requirements: { currently_due: ['external_account'], past_due: ['external_account'], pending_verification: [], disabled_reason: 'requirements.past_due' },
      individual: { first_name: 'Secret' },
    });
    expect(parsed).toEqual({
      id: 'acct_1', chargesEnabled: false, payoutsEnabled: false, detailsSubmitted: true, currency: 'SGD',
      requirementsDue: ['external_account'], pendingVerification: false, disabledReason: 'requirements.past_due',
    });
  });
});

describe('Stripe Accounts v2 requests', () => {
  it('creates a full-Dashboard account whose fees and losses never fall on Courtly', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: 'acct_new' })));
    vi.stubGlobal('fetch', fetch);
    const provider = new StripePaymentProvider({ enabled: true, secretKey: 'sk_test_x' });
    await expect(provider.createConnectedAccount({
      businessId: 'club_1', displayName: 'Club', country: 'SG', currency: 'SGD', contactEmail: 'owner@club.test', businessUrl: null, idempotencyKey: 'key-1',
    })).resolves.toEqual({ id: 'acct_new' });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://api.stripe.com/v2/core/accounts');
    expect(init.headers).toMatchObject({ 'Idempotency-Key': 'key-1', 'Stripe-Version': STRIPE_API_VERSION });
    expect(init.headers).not.toHaveProperty('Stripe-Account');
    expect(JSON.parse(init.body)).toMatchObject({
      configuration: { merchant: { capabilities: { card_payments: { requested: true }, paynow_payments: { requested: true } } } },
      dashboard: 'full', contact_email: 'owner@club.test', identity: { country: 'sg' },
      defaults: { currency: 'sgd', responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' } },
      metadata: { courtlyBusinessId: 'club_1' },
    });
  });

  it('refuses an onboarding link that does not lead to Stripe', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ url: 'https://stripe.com.evil.test/x' }))));
    const provider = new StripePaymentProvider({ enabled: true, secretKey: 'sk_test_x' });
    await expect(provider.createOnboardingLink({ accountId: 'acct_1', returnUrl: 'https://a.test', refreshUrl: 'https://a.test' }))
      .rejects.toMatchObject({ code: 'PROVIDER_RESPONSE_INVALID' });
  });
});

describe('connecting a club', () => {
  type Agent = Awaited<ReturnType<typeof signIn>>;
  let sample: SampleClub; let owner: Agent;
  let accounts: Map<string, ProviderConnectedAccount>;
  const byKey = new Map<string, string>();
  const connect = {
    enabled: true,
    // Like Stripe, one idempotency key always names one account.
    createConnectedAccount: vi.fn(async (input: { idempotencyKey: string }) => {
      await new Promise(resolve => setTimeout(resolve, 15));
      const id = byKey.get(input.idempotencyKey) ?? `acct_${randomUUID().replaceAll('-', '')}`;
      byKey.set(input.idempotencyKey, id);
      if (!accounts.has(id)) accounts.set(id, { ...READY, id, chargesEnabled: false, payoutsEnabled: false, detailsSubmitted: false });
      return { id };
    }),
    retrieveConnectedAccount: vi.fn(async (id: string) => accounts.get(id)!),
    createOnboardingLink: vi.fn(async (input: { accountId: string; returnUrl: string; refreshUrl: string }) => ({ url: `https://connect.stripe.com/setup/${input.accountId}` })),
  };
  beforeEach(async () => {
    accounts = new Map();
    sample = await prisma.$transaction(tx => createSampleClub(tx));
    owner = await signIn(sample.owner);
    useFakeStripe();
    Object.assign(paymentRuntime, { connect, connectWebhookSecret: 'whsec_connect' });
  });

  const path = (rest: string) => `/api/clubs/${sample.club.slug}/manage/stripe${rest}`;
  const start = (body: object = {}, agent = owner) => agent.post(path('/connect')).send(body);
  const status = async (refresh = false) => (await owner.get(path(refresh ? '?refresh=true' : '')).expect(200)).body as StripeStatus;
  const row = () => prisma.businessPaymentAccount.findUniqueOrThrow({ where: { businessId: sample.club.id } });
  const available = async () => onlinePaymentAvailable(await prisma.business.findUniqueOrThrow({ where: { id: sample.club.id }, include: { paymentAccount: true } }));
  async function connected(reading: Partial<ProviderConnectedAccount> = {}) {
    await start().expect(201);
    const { providerAccountId } = await row();
    accounts.set(providerAccountId, { ...READY, id: providerAccountId, ...reading });
    return providerAccountId;
  }

  it('creates one account however often it is started, and comes back to this club', async () => {
    expect(await status()).toMatchObject({ platformReady: true, state: 'NOT_CONNECTED', acceptingPayments: false, canStartOver: false, testMode: true });
    const results = await Promise.all([start({ email: 'Owner@Club.test' }), start({ email: 'owner@club.test' })]);
    expect(results.map(result => result.status)).toEqual([201, 201]);
    expect(accounts.size).toBe(1);
    const account = await row();
    expect(account).toMatchObject({ onboardingState: 'PENDING', settlementCurrency: 'SGD', chargesEnabled: false });
    expect(connect.createConnectedAccount).toHaveBeenLastCalledWith(expect.objectContaining({ contactEmail: 'owner@club.test' }));
    expect(connect.createOnboardingLink).toHaveBeenLastCalledWith(expect.objectContaining({
      accountId: account.providerAccountId, returnUrl: expect.stringContaining(`/manage/${sample.club.slug}/payments?stripe=return`), refreshUrl: expect.stringContaining('stripe=refresh'),
    }));
    expect(await status()).toMatchObject({ state: 'PENDING', canStartOver: true });
    expect(await prisma.businessAuditEvent.count({ where: { businessId: sample.club.id, action: 'STRIPE_ACCOUNT_CREATED' } })).toBe(1);
  });

  it('asks Stripe again only so often for one person, while the plain status stays open', async () => {
    await connected();
    vi.mocked(connect.retrieveConnectedAccount).mockClear();
    config.e2eRateLimitBypass = false;
    try {
      for (let check = 0; check < 20; check += 1) await status(true);
      expect(connect.retrieveConnectedAccount).toHaveBeenCalledTimes(20);
      const refused = await owner.get(path('?refresh=true'));
      expect(refused.status).toBe(429);
      expect(connect.retrieveConnectedAccount).toHaveBeenCalledTimes(20);
      for (let look = 0; look < 25; look += 1) await status();
      expect(connect.retrieveConnectedAccount).toHaveBeenCalledTimes(20);
    } finally { config.e2eRateLimitBypass = true; }
  });

  it('is only for the club’s owner, while others with the money permission still see how it stands', async () => {
    const stranger = await signIn((await prisma.$transaction(tx => createSampleClub(tx))).owner);
    const coach = await signIn(sample.coach);
    expect([(await start({}, stranger)).status, (await start({}, coach)).status]).toEqual([404, 403]);
    const person = await prisma.$transaction(tx => createPerson(tx, 'Money Person'));
    await prisma.clubMember.create({ data: { businessId: sample.club.id, userId: person.id, permissions: ['SETTINGS'] } });
    const staff = await signIn(person);
    expect((await start({}, staff)).status).toBe(403);
    // Every permission there is still does not make someone the owner.
    vi.mocked(connect.createConnectedAccount).mockClear();
    await prisma.clubMember.updateMany({ where: { userId: person.id }, data: { permissions: ['BOOKINGS', 'PLAYERS', 'CATALOGUE', 'MONEY', 'TEAM', 'SETTINGS'] } });
    const refused = await start({ email: 'staff@club.test' }, staff);
    expect([refused.status, refused.body.error]).toEqual([403, 'Only the club’s owner can connect Stripe.']);
    expect(connect.createConnectedAccount).not.toHaveBeenCalled();
    expect(await prisma.businessPaymentAccount.count({ where: { businessId: sample.club.id } })).toBe(0);

    // The owner starts it. Staff can neither continue it nor start it over.
    expect((await start({ email: 'owner@club.test' })).status).toBe(201);
    const { providerAccountId } = await row();
    vi.mocked(connect.createOnboardingLink).mockClear();
    expect([(await start({}, staff)).status, (await start({ startOver: true, email: 'other@club.test' }, staff)).status]).toEqual([403, 403]);
    expect(connect.createOnboardingLink).not.toHaveBeenCalled();
    expect((await row()).providerAccountId).toBe(providerAccountId);
    // Reading the status, asking Stripe again and the on/off switch stay with the money permission.
    expect((await staff.get(path('')).expect(200)).body).toMatchObject({ state: 'PENDING' });
    accounts.set(providerAccountId, { ...READY, id: providerAccountId });
    expect((await staff.get(path('?refresh=true')).expect(200)).body).toMatchObject({ state: 'ACTIVE' });
    expect((await staff.post(path('/switch')).send({ on: false }).expect(200)).body).toMatchObject({ switchedOff: true });
    expect((await staff.get(`/api/clubs/${sample.club.slug}/manage/orders`)).status).toBe(200);
  });

  it('cannot connect while Stripe is off for Courtly', async () => {
    Object.assign(paymentRuntime, { mode: 'disabled', connect: null });
    expect((await start()).status).toBe(503);
    expect(await status()).toMatchObject({ platformReady: false, state: 'NOT_CONNECTED' });
  });

  it('takes payments only when Stripe, the club and its business details are ready', async () => {
    const providerAccountId = await connected({ chargesEnabled: false, requirementsDue: ['external_account'] });
    expect(await status(true)).toMatchObject({ state: 'PENDING', requirementsDue: ['A bank account for payouts'], canStartOver: false, acceptingPayments: false });
    accounts.set(providerAccountId, { ...READY, id: providerAccountId });
    await prisma.business.update({ where: { id: sample.club.id }, data: { legalName: '' } });
    expect(await status(true)).toMatchObject({ state: 'ACTIVE', acceptingPayments: false, missingBusinessDetails: ['legal business name'] });
    await prisma.business.update({ where: { id: sample.club.id }, data: { legalName: 'Club Pte. Ltd.' } });
    expect(await available()).toBe(true);

    const off = (await owner.post(path('/switch')).send({ on: false }).expect(200)).body as StripeStatus;
    expect(off).toMatchObject({ state: 'ACTIVE', switchedOff: true, acceptingPayments: false });
    expect(await row()).toMatchObject({ providerAccountId, chargesEnabled: true });
    expect((await owner.post(path('/switch')).send({ on: true }).expect(200)).body).toMatchObject({ switchedOff: false, acceptingPayments: true });
    await prisma.business.update({ where: { id: sample.club.id }, data: { status: 'SUSPENDED' } });
    expect(await available()).toBe(false);
  });

  it('never treats an account in another currency, or a rejected one, as ready', async () => {
    const base = { provider: 'STRIPE', chargesEnabled: true, checkoutDisabledAt: null, deauthorizedAt: null, settlementCurrency: 'USD' };
    expect([acceptsOnlinePayments(base, 'SGD'), acceptsOnlinePayments({ ...base, settlementCurrency: 'SGD' }, 'SGD')]).toEqual([false, true]);
    const id = await connected({ currency: 'USD' });
    expect(await status(true)).toMatchObject({ state: 'RESTRICTED', acceptingPayments: false, requirementsDue: [expect.stringContaining('uses SGD')] });
    accounts.set(id, { ...READY, id, chargesEnabled: false, disabledReason: 'rejected.fraud' });
    expect(await status(true)).toMatchObject({ state: 'DISABLED' });
  });

  it('updates from a signed Connect event once, using either configured secret', async () => {
    const account = await connected();
    const id = `evt_${randomUUID()}`; const created = Math.floor(Date.now() / 1000);
    const event = () => deliver('account.updated', account, { id: account }, { id, created, secret: 'whsec_connect' });
    expect((await event()).status).toBe(200);
    expect(await row()).toMatchObject({ chargesEnabled: true, onboardingState: 'ACTIVE' });
    const reads = connect.retrieveConnectedAccount.mock.calls.length;
    expect((await event()).status).toBe(200);
    expect(connect.retrieveConnectedAccount).toHaveBeenCalledTimes(reads);
    expect(await prisma.notification.count({ where: { userId: sample.owner.id, title: 'Stripe approved your account' } })).toBe(1);
    expect((await deliver('account.updated', account, { id: account })).status).toBe(200);
    expect((await deliver('account.updated', account, { id: account }, { secret: 'whsec_forged' })).status).toBe(400);
  });

  it('does not let an older reading replace a newer one', async () => {
    const id = await connected();
    await applyConnectedAccount({ ...READY, id, chargesEnabled: false }, new Date());
    await applyConnectedAccount({ ...READY, id }, new Date(Date.now() - 60_000));
    expect(await row()).toMatchObject({ chargesEnabled: false });
  });

  it('stops at deauthorization, keeps the old account on record, and connects a new one', async () => {
    const old = await connected();
    await status(true);
    expect((await deliver('account.application.deauthorized', old, { id: 'ca_courtly', object: 'application' })).status).toBe(200);
    const gone = await row();
    expect(gone).toMatchObject({ providerAccountId: old, chargesEnabled: false, onboardingState: 'DISABLED' });
    expect(connectState(gone, 'SGD')).toBe('DEAUTHORIZED');
    // A late update must not bring it back.
    expect((await deliver('account.updated', old, { id: old })).status).toBe(200);
    expect((await row()).chargesEnabled).toBe(false);
    expect((await owner.post(path('/switch')).send({ on: true })).status).toBe(409);
    await start().expect(201);
    expect((await row()).providerAccountId).not.toBe(old);
    expect(await row()).toMatchObject({ deauthorizedAt: null, onboardingState: 'PENDING' });
  });

  it('replaces an unfinished account when the club starts over, but never one Stripe has details for', async () => {
    await start().expect(201);
    const { providerAccountId: mistyped } = await row();
    const restarts = await Promise.all([start({ startOver: true }), start({ startOver: true })]);
    expect(restarts.map(response => response.status)).toEqual([201, 201]);
    const { providerAccountId: replacement } = await row();
    expect(replacement).not.toBe(mistyped);
    // The abandoned account can no longer change the club's state.
    accounts.set(mistyped, { ...READY, id: mistyped });
    expect((await deliver('account.updated', mistyped, { id: mistyped })).status).toBe(200);
    expect(await row()).toMatchObject({ providerAccountId: replacement, chargesEnabled: false });
    // Finished at Stripe a moment ago, before Courtly heard about it.
    accounts.set(replacement, { ...READY, id: replacement, chargesEnabled: false, detailsSubmitted: true });
    expect((await start({ startOver: true })).status).toBe(409);
    expect((await row()).providerAccountId).toBe(replacement);
  });

  it('acknowledges sales the club made outside Courtly', async () => {
    const account = await connected();
    const outside = { id: 'pi_outside', status: 'succeeded', amount: 500, currency: 'sgd', metadata: {} };
    expect((await deliver('payment_intent.succeeded', account, outside)).status).toBe(200);
    for (const payment_intent of ['pi_outside', null]) {
      expect((await deliver('refund.created', account, { id: 're_outside', payment_intent, status: 'succeeded', amount: 500, currency: 'sgd' })).status).toBe(200);
    }
    expect((await deliver('charge.dispute.created', account, { id: 'dp_outside', status: 'needs_response', amount: 500, currency: 'sgd', reason: 'fraudulent', charge: 'ch_outside', payment_intent: 'pi_outside' })).status).toBe(200);
    // One that claims to be Courtly's on a known account still fails loudly.
    expect((await deliver('payment_intent.succeeded', account, { ...outside, metadata: { courtlyPaymentIntentId: 'missing' } })).status).toBe(404);
  });

  it('reports a provider problem without recording an account', async () => {
    connect.createConnectedAccount.mockRejectedValueOnce(new PaymentProviderError('PROVIDER_TIMEOUT', { status: 504, transient: true }));
    expect((await start()).status).toBe(502);
    expect(await prisma.businessPaymentAccount.count({ where: { businessId: sample.club.id } })).toBe(0);
  });
});
