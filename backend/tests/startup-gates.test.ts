import { describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { CURRENT_LEGAL_POLICY_SET_HASH, CURRENT_TERMS_VERSION } from '../src/legal-policy.js';
import { closedOptionalGates, logClosedOptionalGates } from '../src/startup-gates.js';

const keyring = { enabled: true, activeKeyId: 'secret-key-id', keys: new Map([['secret-key-id', Buffer.alloc(32, 7)]]) };
const open = {
  ...config,
  email: { ...config.email, enabled: true, apiKey: 'secret-email-key' },
  emailVerificationTokens: keyring, accountSecurityKeys: keyring, familyHandoverTokens: keyring,
  adminOperators: [{ id: 'ops', name: 'Ops', email: 'ops@example.test', passwordHash: 'secret-hash', totpSecret: 'SECRETTOTP' }],
  adminConfigurationValid: true, adminSessionSecretConfigured: true, adminPassword: '',
  payments: { ...config.payments, mode: 'stripe' as const, secretKey: 'secret-stripe-key' },
  familyFeatureEnabled: true, googleCalendar: { ...config.googleCalendar, enabled: true, clientSecret: 'secret-client' },
  googleMapsApiKey: 'secret-maps-key',
  legalDocumentsApprovedVersion: CURRENT_TERMS_VERSION, legalDocumentsApprovedHash: CURRENT_LEGAL_POLICY_SET_HASH,
};

describe('startup gate log', () => {
  it('reports only court-rental payment when everything else is configured', () => {
    expect(closedOptionalGates(open, true, []).map(item => item.gate)).toEqual(['paid-court-rentals']);
  });

  it('names the setting behind every closed production gate and never a value', () => {
    const off = { ...keyring, enabled: false };
    const gates = closedOptionalGates({
      ...open, email: { ...open.email, enabled: false }, emailVerificationTokens: off, accountSecurityKeys: off,
      adminConfigurationValid: false, familyFeatureEnabled: false, legalDocumentsApprovedHash: 'secret-wrong-hash',
      googleCalendar: { ...open.googleCalendar, enabled: false }, googleMapsApiKey: '',
    }, true, ['LEGAL_DOCUMENTS_NOT_APPROVED', 'PAYMENT_COMMERCIAL_NOT_APPROVED']);
    const reasons = Object.fromEntries(gates.map(item => [item.gate, item.reason]));
    expect(reasons).toMatchObject({
      'transactional-email': 'EMAIL_PROVIDER is disabled',
      registration: expect.stringContaining('EMAIL_VERIFICATION_TOKEN_KEYS'),
      'account-security': expect.stringContaining('ACCOUNT_SECURITY_KEYS'),
      'admin-console': expect.stringContaining('totpSecret'),
      'online-checkout': expect.stringContaining('PAYMENT_COMMERCIAL_APPROVED_VERSION'),
      family: expect.stringContaining('FAMILY_FEATURE_ENABLED'),
    });
    const lines: string[] = [];
    logClosedOptionalGates(line => lines.push(line), gates);
    expect(lines).toHaveLength(gates.length);
    expect(JSON.parse(lines[0]!)).toMatchObject({ event: 'optional_gate_closed', gate: 'transactional-email' });
    expect(lines.join('\n')).not.toMatch(/secret-/);
  });
});
