'use client';

import type { ReactNode } from 'react';
import { useClubRole } from '@/components/shell/manage-shell';
import { EmptyState } from '@/components/ui/surface';
import type { ClubPermission } from '@/lib/contract';
import { may } from '@/lib/session';

/** Someone can type an address their menu does not show. The API refuses
 * anyway; this says so in words before the page tries. */
export function NeedsAccess({ to, children }: { to: ClubPermission; children: ReactNode }) {
  return may(useClubRole(), to) ? children : <EmptyState title="Your role at this club doesn’t include this page">Ask the club’s owner if you need it.</EmptyState>;
}
