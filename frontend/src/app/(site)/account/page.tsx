import { AccountPage } from '@/components/account/account-page';
import { RequireSignIn } from '@/components/shell/require-sign-in';
import { PageHeader } from '@/components/ui/surface';

export default function Page() {
  return <main className="mx-auto max-w-2xl px-4 py-8 sm:px-6"><PageHeader title="Your account" /><RequireSignIn><AccountPage /></RequireSignIn></main>;
}
