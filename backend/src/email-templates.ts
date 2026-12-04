import type { NotificationType } from './contract.js';

export type TransactionalEmailEvent = NotificationType
  | 'PAYMENT_RECEIPT' | 'EMAIL_VERIFICATION' | 'PASSWORD_RESET' | 'EMAIL_CHANGE_VERIFICATION'
  | 'ACCOUNT_SECURITY_NOTICE' | 'CLUB_INVITATION';

type TransactionalEmailTemplatePayload = {
  eventType: TransactionalEmailEvent;
  recipientName: string;
  title: string;
  message: string;
  actionUrl?: string;
  actionLabel?: string;
};

export type EmailVerificationSecurityEmailTemplatePayload = {
  eventType: 'EMAIL_VERIFICATION';
  recipientName: string;
  verificationUrl: string;
  expiresAt: Date | string;
};

export type PasswordResetSecurityEmailTemplatePayload = {
  eventType: 'PASSWORD_RESET'; recipientName: string; resetUrl: string; expiresAt: Date | string;
};

export type EmailChangeSecurityEmailTemplatePayload = {
  eventType: 'EMAIL_CHANGE_VERIFICATION'; recipientName: string; confirmationUrl: string; expiresAt: Date | string;
};

export type ClubInvitationEmailTemplatePayload = {
  eventType: 'CLUB_INVITATION'; isCoach: boolean; recipientName: string; clubName: string;
  invitationUrl: string; expiresAt: Date | string;
};

export type EmailTemplatePayload = TransactionalEmailTemplatePayload
  | EmailVerificationSecurityEmailTemplatePayload
  | PasswordResetSecurityEmailTemplatePayload
  | EmailChangeSecurityEmailTemplatePayload
  | ClubInvitationEmailTemplatePayload;

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]!));

function securityExpiry(value: Date | string, label: string) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new TypeError(`${label} expiry must be a valid date`);
  return `${new Intl.DateTimeFormat('en-SG', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Singapore',
  }).format(date)} (Singapore time)`;
}

export function renderTransactionalEmail(payload: EmailTemplatePayload) {
  const verificationPayload = payload.eventType === 'EMAIL_VERIFICATION' && 'verificationUrl' in payload;
  const passwordResetPayload = payload.eventType === 'PASSWORD_RESET' && 'resetUrl' in payload;
  const emailChangePayload = payload.eventType === 'EMAIL_CHANGE_VERIFICATION' && 'confirmationUrl' in payload;
  const invitationPayload = payload.eventType === 'CLUB_INVITATION' && 'invitationUrl' in payload;
  const content = verificationPayload
      ? {
        title: 'Confirm your Courtly email',
        message: `Open this link so we know this address is yours and can help if you lose your password. It works until ${securityExpiry(payload.expiresAt, 'Email verification')}. If you did not create this account, ignore this email.`,
        actionUrl: payload.verificationUrl,
        actionLabel: 'Confirm email',
      }
      : passwordResetPayload
        ? {
          title: 'Reset your Courtly password',
          message: `Use this link to choose a new password. It works once, until ${securityExpiry(payload.expiresAt, 'Password reset')}. If you did not request this, ignore this email.`,
          actionUrl: payload.resetUrl, actionLabel: 'Reset password',
        }
        : emailChangePayload
          ? {
            title: 'Confirm your new Courtly email',
            message: `Open this link to start signing in to Courtly with this address. It works until ${securityExpiry(payload.expiresAt, 'Email change')}. If you did not request this, ignore this email.`,
            actionUrl: payload.confirmationUrl, actionLabel: 'Confirm new email',
          }
          : invitationPayload
            ? {
              title: `${payload.clubName} invited you to ${payload.isCoach ? 'coach' : 'help run the club'}`,
              message: `${payload.clubName} uses Courtly for its bookings and would like to add you ${payload.isCoach ? 'as a coach' : 'to its team'}. Open the link and sign in, or create an account, with this email address. The invitation works until ${securityExpiry(payload.expiresAt, 'Club invitation')}. If you do not know this club, ignore this email and nothing will happen.`,
              actionUrl: payload.invitationUrl, actionLabel: 'View invitation',
            }
            : payload;
  const greeting = payload.recipientName.trim() ? `Hi ${payload.recipientName.trim()},` : 'Hello,';
  const actionText = content.actionLabel?.trim() || 'Open Courtly';
  const text = [greeting, '', content.title, content.message, content.actionUrl ? '' : null]
    .filter((line): line is string => line !== null);
  if (content.actionUrl) text.push(`${actionText}: ${content.actionUrl}`);
  const footer = ['EMAIL_VERIFICATION', 'PASSWORD_RESET', 'EMAIL_CHANGE_VERIFICATION'].includes(payload.eventType)
      ? 'This is about your Courtly account. Never share this link with anyone.'
      : payload.eventType === 'CLUB_INVITATION'
        ? 'Courtly sent this because a club entered your address. Do not forward it: the link is for you only.'
        : 'You get this because you have a Courtly account.';
  text.push('', footer);
  const action = content.actionUrl
    ? `<p><a href="${escapeHtml(content.actionUrl)}" style="display:inline-block;padding:12px 18px;border-radius:10px;background:#174c3c;color:#fff;text-decoration:none;font-weight:600">${escapeHtml(actionText)}</a></p>`
    : '';
  return {
    subject: content.title,
    text: text.join('\n'),
    html: `<!doctype html><html lang="en"><body style="margin:0;background:#f6f7f4;color:#1c3029;font-family:Arial,sans-serif"><main style="max-width:600px;margin:auto;padding:32px 20px"><p>${escapeHtml(greeting)}</p><h1 style="font-size:24px;line-height:1.3">${escapeHtml(content.title)}</h1><p style="font-size:16px;line-height:1.6">${escapeHtml(content.message)}</p>${action}<p style="margin-top:32px;font-size:14px;color:#59675c">${escapeHtml(footer)}</p></main></body></html>`,
  };
}
