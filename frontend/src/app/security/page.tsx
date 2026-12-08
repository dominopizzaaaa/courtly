import type { Metadata } from 'next';
import { AuthShell, textLink } from '@/components/auth/auth-shell';
import { Notice } from '@/components/ui/surface';
import { COURTLY_CONTACT_EMAIL } from '@/lib/policies';

export const metadata: Metadata = { title: 'Report a security issue', description: 'How to tell Courtly about a possible security problem.' };

export default function SecurityPage() {
  return <AuthShell title="Report a security issue">
    <div className="space-y-4 leading-relaxed">
      <p>If you think you found a security problem in Courtly, email <a className={`${textLink} tap-around wrap-anywhere`} href={`mailto:${COURTLY_CONTACT_EMAIL}`}>{COURTLY_CONTACT_EMAIL}</a>.</p>
      <p>Say which page or feature it affects and how to see it safely. Leave out passwords, full card numbers, access tokens and other people’s personal data. Don’t disrupt the service or open other people’s data while testing.</p>
      <Notice tone="warning">This is not an emergency service, and we can’t promise how quickly we answer. If anyone is in danger, call the emergency services.</Notice>
    </div>
  </AuthShell>;
}
