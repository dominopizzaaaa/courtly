import { redirect } from 'next/navigation';
import { CLUB_SIGNUP_PATH } from '@/lib/club-paths';

/** The old address, from links and emails: creating a club now starts on the club sign-up. */
export default function Page() { redirect(CLUB_SIGNUP_PATH); }
