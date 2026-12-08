import type { RegisterInput } from './contract';
import { CURRENT_LEGAL_POLICY_SET_HASH, CURRENT_PRIVACY_NOTICE_VERSION, CURRENT_TERMS_VERSION } from './policies';

/** The fields every Courtly account starts with (spec §2): the player and the club sign-up ask the same. */
export type SignupValues = { name: string; email: string; phone: string; password: string };
export type SignupField = keyof SignupValues | 'accepted';
export type SignupErrors = Partial<Record<SignupField, string>>;
export const emptySignup: SignupValues = { name: '', email: '', phone: '', password: '' };

/** What is wrong with the form, in the order the fields appear. Empty when it can be sent. */
export function signupErrors(values: SignupValues, accepted: boolean): SignupErrors {
  return {
    ...(values.name.trim().length < 2 && { name: 'Type your name.' }),
    ...(!/^\S+@\S+\.\S+$/u.test(values.email.trim()) && { email: 'Type an email address, like name@example.com.' }),
    ...((!/^[+()\d\s-]{6,40}$/u.test(values.phone.trim()) || !/^\d{6,15}$/u.test(values.phone.replace(/\D/gu, ''))) && { phone: 'Type your phone number using digits.' }),
    // A password counts characters as people see them, emoji included (validation-words.ts).
    ...(values.password.length < 8 && { password: 'Use at least 8 characters.' }),
    ...(!accepted && { accepted: 'Tick the box to go on.' }),
  };
}

/** The register body, tied to the policy text the person was shown. */
export const signupInput = (values: SignupValues): RegisterInput => ({
  name: values.name.trim(), email: values.email.trim(), phone: values.phone.trim(), password: values.password, accepted: true,
  termsVersion: CURRENT_TERMS_VERSION, privacyPolicyVersion: CURRENT_PRIVACY_NOTICE_VERSION, policySetHash: CURRENT_LEGAL_POLICY_SET_HASH,
});
