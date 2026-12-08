import type { Metadata, Viewport } from 'next';
import { Toaster } from '@/components/ui/toaster';
import { RecentAuthProvider } from '@/components/account-security/recent-auth-provider';
import { SignInAgain } from '@/components/account-security/sign-in-again';
import { StartAtTop } from '@/components/shell/start-at-top';
import { UnsavedGuard } from '@/components/shell/unsaved-guard';
import { PerPerson, SessionProvider } from '@/lib/session';
import { SITE_DESCRIPTION, siteOrigin } from '@/lib/site';
import '@fontsource-variable/dm-sans';
import './globals.css';

const title = 'Courtly: book table tennis tables, classes and coaching';

export const metadata: Metadata = {
  metadataBase: siteOrigin(),
  title: { default: title, template: '%s | Courtly' },
  description: SITE_DESCRIPTION,
  applicationName: 'Courtly',
  openGraph: { type: 'website', siteName: 'Courtly', locale: 'en_SG', title, description: SITE_DESCRIPTION },
  twitter: { card: 'summary_large_image' },
  appleWebApp: { capable: true, statusBarStyle: 'default', title: 'Courtly' },
  // Declaring `icons` replaces Next's file-based icon link, so app/icon.svg is listed explicitly beside the Apple home-screen icon.
  icons: { icon: [{ url: '/icon.svg', type: 'image/svg+xml' }], apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }] },
};
// `cover` lets the page reach the rounded corners and the home indicator of an iPhone, so the
// env(safe-area-inset-*) paddings on fixed bars and sheets take effect; globals.css keeps the
// page itself clear of the notch in landscape. Zooming stays allowed.
export const viewport: Viewport = { themeColor: '#214e3e', viewportFit: 'cover' };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // UnsavedGuard is outside PerPerson: it has to hear Back before the router does, so it must not start again.
  return <html lang="en"><body><StartAtTop /><SessionProvider><UnsavedGuard><PerPerson><RecentAuthProvider>{children}</RecentAuthProvider></PerPerson></UnsavedGuard><SignInAgain /></SessionProvider><Toaster /></body></html>;
}
