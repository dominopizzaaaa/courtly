import type { Tone } from '@/components/ui/surface';
import type { StripeStatus } from './contract';

type View = { badge: string; tone: Tone; heading: string; detail: string };
/** What the club reads. The server decides the state. */
export function stripeView(status: StripeStatus): View {
  if (status.switchedOff) return { badge: 'Off', tone: 'neutral', heading: 'Online payment is turned off', detail: 'Players can’t start new online payments. Your Stripe account is still linked, so past payments and refunds keep working.' };
  if (status.acceptingPayments) return { badge: 'On', tone: 'success', heading: 'Players can pay online', detail: status.requirementsDue.length ? 'Payments work now, but Stripe will soon need more from you to keep them on.' : 'Players can pay by card and PayNow. The money goes straight to your Stripe account.' };
  if (status.state === 'ACTIVE') return status.missingBusinessDetails.length
    ? { badge: 'Almost ready', tone: 'warning', heading: 'Add your business details', detail: 'Stripe is ready. Players must see who they are paying before they can pay online.' }
    : { badge: 'Ready', tone: 'success', heading: 'Stripe is ready', detail: 'Players can pay online as soon as your club is public.' };
  return {
    NOT_CONNECTED: { badge: 'Not connected', tone: 'neutral', heading: 'Let players pay online', detail: 'Connect your club’s own Stripe account. Stripe asks for your business, identity and bank details on its own page. Courtly never sees them.' },
    PENDING: status.requirementsDue.length || status.canStartOver
      ? { badge: 'Not finished', tone: 'warning', heading: 'Finish setting up Stripe', detail: 'Stripe needs more from you before players can pay. You can stop and carry on later.' }
      : { badge: 'Being checked', tone: 'warning', heading: 'Stripe is checking your details', detail: 'There is nothing to do right now. Players can pay online once Stripe approves your club.' },
    RESTRICTED: { badge: 'Paused', tone: 'danger', heading: 'Stripe isn’t accepting payments for you', detail: 'Open your Stripe Dashboard to see why and what it needs.' },
    DISABLED: { badge: 'Closed by Stripe', tone: 'danger', heading: 'Stripe closed this account', detail: 'Courtly can’t change that decision. Open your Stripe Dashboard or contact Stripe.' },
    DEAUTHORIZED: { badge: 'Disconnected', tone: 'danger', heading: 'Stripe was disconnected', detail: 'Courtly was removed from your Stripe account. Refund earlier payments in your Stripe Dashboard. Connect again to take new ones.' },
  }[status.state] as View;
}
