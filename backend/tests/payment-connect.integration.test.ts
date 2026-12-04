import { createHmac, randomUUID } from 'node:crypto';
import cookieParser from 'cookie-parser';
import express from 'express';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  acceptsOnlinePayments, applyConnectedAccount, connectStatus, providerAccountStatus, requirementSummary,
} from '../src/payments/connect.js';
import { PaymentProviderError, disabledPaymentProvider, type ProviderConnectedAccount } from '../src/payments/provider.js';
import { createPaymentsRouter, createStripeWebhookHandler, type PaymentRuntime } from '../src/payments/routes.js';
import { StripePaymentProvider, STRIPE_API_VERSION, connectedAccountFromStripe } from '../src/payments/stripe.js';
import { HttpError } from '../src/http.js';
import { createAccount, createSession, createStudent, prisma, TestTenants, verifyTestDatabase, type Fixture } from './fixtures.js';

beforeAll(verifyTestDatabase, 15_000);
afterAll(async () => { await prisma.$disconnect(); });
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
      businessId: 'club_1', displayName: 'Club', country: 'SG', currency: 'SGD', businessUrl: null, idempotencyKey: 'key-1',
    })).resolves.toEqual({ id: 'acct_new' });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://api.stripe.com/v2/core/accounts');
    expect(init.headers).toMatchObject({ 'Idempotency-Key': 'key-1', 'Stripe-Version': STRIPE_API_VERSION });
    expect(init.headers).not.toHaveProperty('Stripe-Account');
    expect(JSON.parse(init.body)).toMatchObject({
      dashboard: 'full', identity: { country: 'sg' },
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

describe.sequential('connecting a club', () => {
  let tenants: TestTenants;
  let club: Fixture;
  let clubCookie: string;
  let accounts: Map<string, ProviderConnectedAccount>;
  let byKey: Map<string, string>;
  const secret = 'whsec_platform';
  const connectSecret = 'whsec_connect';

  beforeEach(async () => {
    tenants = new TestTenants();
    club = await tenants.fixture();
    clubCookie = (await createSession(club, club.user.id, club.membership.id)).cookie;
    accounts = new Map();
    byKey = new Map();
  });
  afterEach(async () => {
    await prisma.paymentProviderEvent.deleteMany({ where: { providerAccountReference: { in: [...accounts.keys()] } } });
    await tenants.cleanup();
  });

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
    createOnboardingLink: vi.fn(async (input: { accountId: string; returnUrl: string; refreshUrl: string }) => ({
      url: `https://connect.stripe.com/setup/${input.accountId}`,
    })),
  };

  function server(mode: PaymentRuntime['mode'] = 'stripe') {
    const runtime: PaymentRuntime = {
      mode, publishableKey: 'pk_test_x', webhookSecret: secret, connectWebhookSecret: connectSecret,
      provider: { ...disabledPaymentProvider, enabled: true } as PaymentRuntime['provider'], connect,
    };
    const app = express();
    app.post('/webhook', express.raw({ type: 'application/json' }), createStripeWebhookHandler(runtime));
    app.use(express.json(), cookieParser());
    app.use(createPaymentsRouter(runtime));
    app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      const status = error instanceof HttpError ? error.status : 500;
      res.status(status).json({ error: (error as Error).message });
    });
    return request(app);
  }
  const post = (path: string, body: object, cookie = clubCookie) =>
    server().post(path).set('Cookie', cookie).send({ businessId: club.business.id, ...body });
  const row = () => prisma.businessPaymentAccount.findUniqueOrThrow({ where: { businessId: club.business.id } });
  function deliver(type: string, account: string, object: object, options: { secret?: string; livemode?: boolean; id?: string; created?: number } = {}) {
    const created = options.created ?? Math.floor(Date.now() / 1000);
    const body = JSON.stringify({
      id: options.id ?? `evt_${randomUUID()}`, type, account, created, livemode: options.livemode ?? false, data: { object },
    });
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = createHmac('sha256', options.secret ?? connectSecret).update(`${timestamp}.${body}`).digest('hex');
    return server().post('/webhook').set('Content-Type', 'application/json')
      .set('Stripe-Signature', `t=${timestamp},v1=${signature}`).send(body);
  }

  it('creates one account however often onboarding starts, and binds the return to the club', async () => {
    const [first, second] = await Promise.all([post('/payments/account/onboarding', {}), post('/payments/account/onboarding', {})]);
    expect([first.status, second.status]).toEqual([201, 201]);
    expect(accounts.size).toBe(1);
    const account = await row();
    expect(account).toMatchObject({ onboardingState: 'PENDING', settlementCurrency: 'SGD', chargesEnabled: false });
    expect(connect.createOnboardingLink).toHaveBeenLastCalledWith(expect.objectContaining({
      accountId: account.providerAccountId,
      returnUrl: expect.stringContaining(`stripe=return&club=${club.business.id}`),
      refreshUrl: expect.stringContaining(`stripe=refresh&club=${club.business.id}`),
    }));
    const created = connect.createConnectedAccount.mock.calls.length;
    expect((await post('/payments/account/onboarding', {})).status).toBe(201);
    expect(connect.createConnectedAccount).toHaveBeenCalledTimes(created);
    expect(await prisma.businessAuditEvent.count({
      where: { businessId: club.business.id, action: 'STRIPE_ACCOUNT_CREATED' },
    })).toBe(1);
  });

  it('keeps the routes to people who manage this club, with a recent sign-in', async () => {
    const other = await tenants.fixture();
    const otherCookie = (await createSession(other, other.user.id, other.membership.id)).cookie;
    const student = await createAccount(club);
    const studentCookie = (await createSession(club, student.id)).cookie;
    const coachCookie = (await createSession(club, club.coachUser.id, club.coachMembership.id)).cookie;
    for (const cookie of [otherCookie, studentCookie, coachCookie]) {
      for (const path of ['onboarding', 'sync']) expect((await post(`/payments/account/${path}`, {}, cookie)).status).toBe(403);
      expect((await post('/payments/account/checkout', { enabled: false }, cookie)).status).toBe(403);
    }
    const stale = await createSession(club, club.user.id, club.membership.id);
    await prisma.authSession.update({ where: { id: stale.session.id }, data: { recentAuthAt: new Date(0) } });
    expect((await post('/payments/account/onboarding', {}, stale.cookie)).status).toBe(428);
    expect(await prisma.businessPaymentAccount.count({ where: { businessId: club.business.id } })).toBe(0);
  });

  it('lets named staff connect only with settings and payments permission', async () => {
    const person = await createAccount(club);
    const access = await prisma.clubStaffAccess.create({ data: {
      businessId: club.business.id, userId: person.id, accessLevel: 'CUSTOM', permissions: ['PAYMENTS_VIEW', 'PAYMENTS_RECORD'],
    } });
    const staff = await createSession(club, person.id);
    await prisma.authSession.update({ where: { id: staff.session.id }, data: { activeStaffAccessId: access.id } });
    expect((await post('/payments/account/onboarding', {}, staff.cookie)).status).toBe(403);
    await prisma.clubStaffAccess.update({ where: { id: access.id }, data: { permissions: ['PAYMENTS_VIEW', 'SETTINGS_MANAGE'] } });
    expect((await post('/payments/account/onboarding', {}, staff.cookie)).status).toBe(201);
  });

  it('cannot connect while Stripe is off for Courtly', async () => {
    const response = await server('disabled').post('/payments/account/onboarding').set('Cookie', clubCookie)
      .send({ businessId: club.business.id });
    expect(response.status).toBe(503);
  });

  it('opens student checkout only when Stripe, the club and its business details are ready', async () => {
    const student = await createStudent(club);
    const studentCookie = (await createSession(club, student.userId!)).cookie;
    const seen = async () => (await server().get(`/payments/clubs/${club.business.slug}`).set('Cookie', studentCookie)).body;
    await post('/payments/account/onboarding', {});
    const { providerAccountId } = await row();
    expect(await seen()).toEqual({ onlinePayments: false });
    accounts.set(providerAccountId, { ...READY, id: providerAccountId });
    expect((await post('/payments/account/sync', {})).body).toMatchObject({
      status: 'READY', ready: false, missingBusinessDetails: expect.arrayContaining(['legal business name']),
    });
    expect(await seen()).toEqual({ onlinePayments: false });
    await prisma.business.update({ where: { id: club.business.id }, data: {
      legalName: 'Club Pte. Ltd.', supportEmail: 'help@example.test', supportAddress: '1 Road', gstRegistrationStatus: 'NOT_REGISTERED',
    } });
    expect(await seen()).toEqual({ onlinePayments: true });

    const off = await post('/payments/account/checkout', { enabled: false });
    expect(off.body).toMatchObject({ status: 'TURNED_OFF', ready: false });
    expect(await row()).toMatchObject({ providerAccountId, chargesEnabled: true });
    expect(await seen()).toEqual({ onlinePayments: false });
    expect((await post('/payments/account/checkout', { enabled: true })).body).toMatchObject({ status: 'READY', ready: true });
  });

  it('never treats an account in another currency as ready', async () => {
    const base = { provider: 'STRIPE', chargesEnabled: true, checkoutDisabledAt: null, deauthorizedAt: null, settlementCurrency: 'USD' };
    expect(acceptsOnlinePayments(base, 'SGD')).toBe(false);
    expect(acceptsOnlinePayments({ ...base, settlementCurrency: 'SGD' }, 'SGD')).toBe(true);
    await post('/payments/account/onboarding', {});
    const { providerAccountId } = await row();
    accounts.set(providerAccountId, { ...READY, id: providerAccountId, currency: 'USD' });
    expect((await post('/payments/account/sync', {})).body).toMatchObject({ status: 'RESTRICTED', ready: false, currencyMismatch: true });
  });

  it('updates from a signed Connect event once, using either configured secret', async () => {
    await post('/payments/account/onboarding', {});
    const { providerAccountId } = await row();
    accounts.set(providerAccountId, { ...READY, id: providerAccountId });
    const id = `evt_${randomUUID()}`;
    const created = Math.floor(Date.now() / 1000);
    const event = () => deliver('account.updated', providerAccountId, { id: providerAccountId }, { id, created });
    expect((await event()).status).toBe(200);
    expect(await row()).toMatchObject({ chargesEnabled: true, onboardingState: 'ACTIVE' });
    const reads = connect.retrieveConnectedAccount.mock.calls.length;
    expect((await event()).status).toBe(200);
    expect(connect.retrieveConnectedAccount).toHaveBeenCalledTimes(reads);
    expect(await prisma.notification.count({ where: { businessId: club.business.id, title: 'Stripe approved your account' } })).toBe(1);

    expect((await deliver('account.updated', providerAccountId, { id: providerAccountId }, { secret })).status).toBe(200);
    expect((await deliver('account.updated', providerAccountId, { id: providerAccountId }, { secret: 'whsec_forged' })).status).toBe(400);
    expect((await deliver('account.updated', providerAccountId, { id: providerAccountId }, { livemode: true })).status).toBe(400);
  });

  it('does not let an older reading replace a newer one', async () => {
    await post('/payments/account/onboarding', {});
    const { providerAccountId } = await row();
    const now = Date.now();
    await applyConnectedAccount({ ...READY, id: providerAccountId, chargesEnabled: false }, new Date(now));
    await applyConnectedAccount({ ...READY, id: providerAccountId }, new Date(now - 60_000));
    expect(await row()).toMatchObject({ chargesEnabled: false });
  });

  it('stops at deauthorization, keeps the old account on record, and connects a new one', async () => {
    await post('/payments/account/onboarding', {});
    const { providerAccountId: old } = await row();
    accounts.set(old, { ...READY, id: old });
    await post('/payments/account/sync', {});
    expect((await deliver('account.application.deauthorized', old, { id: 'ca_courtly', object: 'application' })).status).toBe(200);
    const gone = await row();
    expect(gone).toMatchObject({ providerAccountId: old, chargesEnabled: false, onboardingState: 'DISABLED' });
    expect(connectStatus(gone, 'SGD')).toBe('DISCONNECTED');
    // A late update must not bring it back.
    expect((await deliver('account.updated', old, { id: old })).status).toBe(200);
    expect((await row()).chargesEnabled).toBe(false);
    expect((await post('/payments/account/checkout', { enabled: true })).status).toBe(409);

    expect((await post('/payments/account/onboarding', {})).status).toBe(201);
    const fresh = await row();
    expect(fresh.providerAccountId).not.toBe(old);
    expect(fresh).toMatchObject({ deauthorizedAt: null, onboardingState: 'PENDING' });
  });

  it('replaces an unfinished account when the club starts over, but never one Stripe has details for', async () => {
    await post('/payments/account/onboarding', {});
    const { providerAccountId: mistyped } = await row();
    const restarts = await Promise.all([
      post('/payments/account/onboarding', { startOver: true }), post('/payments/account/onboarding', { startOver: true }),
    ]);
    expect(restarts.map(response => response.status)).toEqual([201, 201]);
    const { providerAccountId: replacement } = await row();
    expect(replacement).not.toBe(mistyped);
    // The abandoned account can no longer change the club's state.
    accounts.set(mistyped, { ...READY, id: mistyped });
    expect((await deliver('account.updated', mistyped, { id: mistyped })).status).toBe(200);
    expect(await row()).toMatchObject({ providerAccountId: replacement, chargesEnabled: false });

    // Finished at Stripe a moment ago, before Courtly heard about it.
    accounts.set(replacement, { ...READY, id: replacement, chargesEnabled: false, detailsSubmitted: true });
    expect((await post('/payments/account/onboarding', { startOver: true })).status).toBe(409);
    expect((await row()).providerAccountId).toBe(replacement);
  });

  it('acknowledges sales the club made outside Courtly', async () => {
    await post('/payments/account/onboarding', {});
    const { providerAccountId } = await row();
    const outside = { id: 'pi_outside', status: 'succeeded', amount: 500, currency: 'sgd', metadata: {} };
    expect((await deliver('payment_intent.succeeded', providerAccountId, outside)).status).toBe(200);
    expect((await deliver('refund.created', providerAccountId, {
      id: 're_outside', payment_intent: 'pi_outside', status: 'succeeded', amount: 500, currency: 'sgd',
    })).status).toBe(200);
    expect((await deliver('refund.created', providerAccountId, {
      id: 're_charge_only', payment_intent: null, status: 'succeeded', amount: 500, currency: 'sgd',
    })).status).toBe(200);
    expect((await deliver('charge.dispute.created', providerAccountId, {
      id: 'dp_outside', status: 'needs_response', amount: 500, currency: 'sgd', reason: 'fraudulent', charge: 'ch_outside', payment_intent: 'pi_outside',
    })).status).toBe(200);
    // One that claims to be Courtly's on a known account still fails loudly.
    expect((await deliver('payment_intent.succeeded', providerAccountId, {
      ...outside, metadata: { courtlyPaymentIntentId: 'missing' },
    })).status).toBe(404);
  });

  it('reports a provider problem without recording an account', async () => {
    connect.createConnectedAccount.mockRejectedValueOnce(new PaymentProviderError('PROVIDER_TIMEOUT', { status: 504, transient: true }));
    expect((await post('/payments/account/onboarding', {})).status).toBe(502);
    expect(await prisma.businessPaymentAccount.count({ where: { businessId: club.business.id } })).toBe(0);
  });
});
