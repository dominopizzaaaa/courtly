import { config, production } from './config.js';
import { legalAcceptanceEnabled } from './legal-policy.js';
import { liveCheckoutBlockReasons } from './payments/compliance.js';

export type ClosedGate = { gate: string; reason: string };
type GateConfig = Pick<typeof config,
  'email' | 'emailVerificationTokens' | 'accountSecurityKeys' | 'adminOperators' | 'adminConfigurationValid'
  | 'adminSessionSecretConfigured' | 'adminPassword' | 'payments' | 'familyFeatureEnabled' | 'familyHandoverTokens'
  | 'signupRequiresEmailVerification' | 'googleCalendar' | 'googleMapsApiKey' | 'legalDocumentsApprovedVersion' | 'legalDocumentsApprovedHash'>;

/**
 * Optional features this process has switched off, each with the setting that
 * would open it. Several of them fail closed without an error, so an operator
 * otherwise learns about a missing key from a person who could not sign up.
 * Reasons name environment variables only; a configured value never appears.
 */
export function closedOptionalGates(
  settings: GateConfig = config,
  isProduction = production,
  checkoutBlocks: readonly string[] = liveCheckoutBlockReasons(isProduction),
): ClosedGate[] {
  const gates: ClosedGate[] = [];
  const close = (gate: string, reasons: Array<string | false>) => {
    const actual = reasons.filter((reason): reason is string => Boolean(reason));
    if (actual.length) gates.push({ gate, reason: actual.join('; ') });
  };
  const emailOff = !settings.email.enabled && 'EMAIL_PROVIDER is disabled';
  const verificationOff = !settings.emailVerificationTokens.enabled
    && 'EMAIL_VERIFICATION_TOKEN_KEYS or EMAIL_VERIFICATION_TOKEN_ACTIVE_KEY_ID is missing or malformed';
  const legalOff = !legalAcceptanceEnabled({
    version: settings.legalDocumentsApprovedVersion, hash: settings.legalDocumentsApprovedHash,
  }, isProduction) && 'LEGAL_DOCUMENTS_APPROVED_VERSION and LEGAL_DOCUMENTS_APPROVED_HASH do not match the current policy set';

  close('transactional-email', [emailOff]);
  // Outside production, registration does not depend on any of these.
  if (isProduction) close('registration', [legalOff, settings.signupRequiresEmailVerification && emailOff, verificationOff]);
  close('account-security', [!settings.accountSecurityKeys.enabled
    && 'ACCOUNT_SECURITY_KEYS or ACCOUNT_SECURITY_ACTIVE_KEY_ID is missing or malformed']);
  if (settings.accountSecurityKeys.enabled) close('account-recovery', [emailOff]);

  if (!settings.adminConfigurationValid) {
    close('admin-console', [
      'ADMIN_OPERATORS_JSON or ADMIN_SESSION_SECRET is invalid (every production operator needs a totpSecret)',
    ]);
  } else if (isProduction || !settings.adminPassword) {
    close('admin-console', [
      !settings.adminOperators.length && 'ADMIN_OPERATORS_JSON is not set',
      isProduction && !settings.adminSessionSecretConfigured && 'ADMIN_SESSION_SECRET is not set',
    ]);
  }

  close('online-checkout', [
    settings.payments.mode === 'disabled' && 'PAYMENTS_MODE is disabled',
    settings.payments.mode === 'stripe' && checkoutBlocks.includes('LEGAL_DOCUMENTS_NOT_APPROVED') && legalOff,
    settings.payments.mode === 'stripe' && checkoutBlocks.includes('PAYMENT_COMMERCIAL_NOT_APPROVED')
      && 'PAYMENT_COMMERCIAL_APPROVED_VERSION does not match the current checkout policy',
  ]);
  close('paid-court-rentals', [settings.payments.mode !== 'simulated'
    && 'rentals have no live payment provider; only free and package-credit reservations are accepted']);

  close('family', [!settings.familyFeatureEnabled && 'FAMILY_FEATURE_ENABLED is not true', legalOff]);
  if (settings.familyFeatureEnabled) {
    close('family-handover', [emailOff, !settings.familyHandoverTokens.enabled
      && 'FAMILY_HANDOVER_TOKEN_KEYS or FAMILY_HANDOVER_TOKEN_ACTIVE_KEY_ID is missing or malformed']);
  }
  close('google-calendar', [!settings.googleCalendar.enabled
    && 'the GOOGLE_CALENDAR_* or CALENDAR_TOKEN_* settings are missing or malformed']);
  close('venue-search', [!settings.googleMapsApiKey
    && 'GOOGLE_MAPS_API_KEY is not set; pasted Google Maps links still work']);
  return gates;
}

export function logClosedOptionalGates(
  write: (line: string) => void = line => console.log(line), gates = closedOptionalGates(),
) {
  for (const { gate, reason } of gates) {
    write(JSON.stringify({
      timestamp: new Date().toISOString(), level: 'info', event: 'optional_gate_closed', gate, reason,
    }));
  }
}
