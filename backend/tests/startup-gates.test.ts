import { describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { CURRENT_LEGAL_POLICY_SET_HASH, CURRENT_TERMS_VERSION } from '../src/legal-policy.js';
import { closedOptionalGates, logClosedOptionalGates } from '../src/startup-gates.js';

const keyring = { enabled: true, activeKeyId: 'secret-key-id', keys: new Map([['secret-key-id', Buffer.alloc(32, 7)]]) };
const open = {
  ...config,
  email: { ...config.email, enabled: true, apiKey: 'secret-email-key' },
  emailVerificationTokens: keyring, accountSecurityKeys: keyring,
  adminOperators: [{ id: 'ops', name: 'Ops', email: 'ops@example.test', passwordHash: 'secret-hash', totpSecret: 'SECRETTOTP' }],
  adminConfigurationValid: true, adminSessionSecretConfigured: true, adminPassword: '',
  payments: { ...config.payments, mode: 'stripe' as const, secretKey: 'secret-stripe-key' },
  googleCalendar: { ...config.googleCalendar, enabled: true, clientSecret: 'secret-client' },
  legalDocumentsApprovedVersion: CURRENT_TERMS_VERSION, legalDocumentsApprovedHash: CURRENT_LEGAL_POLICY_SET_HASH,
};

describe('startup gate log', () => {
  it('is silent when everything is configured', () => {
    expect(closedOptionalGates(open, true, []).map(item => item.gate)).toEqual([]);
  });

  it('names the setting behind every closed production gate and never a value', () => {
    const off = { ...keyring, enabled: false };
    const gates = closedOptionalGates({
      ...open, email: { ...open.email, enabled: false }, emailVerificationTokens: off, accountSecurityKeys: off,
      adminConfigurationValid: false, legalDocumentsApprovedHash: 'secret-wrong-hash',
      googleCalendar: { ...open.googleCalendar, enabled: false },
    }, true, ['LEGAL_DOCUMENTS_NOT_APPROVED', 'PAYMENT_COMMERCIAL_NOT_APPROVED']);
    const reasons = Object.fromEntries(gates.map(item => [item.gate, item.reason]));
    expect(reasons).toMatchObject({
      'transactional-email': 'EMAIL_PROVIDER is disabled',
      registration: expect.stringContaining('EMAIL_VERIFICATION_TOKEN_KEYS'),
      'account-security': expect.stringContaining('ACCOUNT_SECURITY_KEYS'),
      'admin-console': expect.stringContaining('totpSecret'),
      'online-checkout': expect.stringContaining('PAYMENT_COMMERCIAL_APPROVED_VERSION'),
    });
    const lines: string[] = [];
    logClosedOptionalGates(line => lines.push(line), gates);
    expect(lines).toHaveLength(gates.length);
    expect(JSON.parse(lines[0]!)).toMatchObject({ event: 'optional_gate_closed', gate: 'transactional-email' });
    expect(lines.join('\n')).not.toMatch(/secret-/);
  });
});

describe('the serverless entry point', () => {
  it('logs closed gates once per instance, as the long-running one does', async () => {
    const { readFile } = await import('node:fs/promises');
    const entry = await readFile(new URL('../api/index.js', import.meta.url), 'utf8');
    expect(entry).toMatch(/^logClosedOptionalGates\(\);$/mu);
  });
});
