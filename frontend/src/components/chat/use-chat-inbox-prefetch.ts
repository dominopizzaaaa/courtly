'use client';

import { useEffect } from 'react';
import { loadChatThreads } from '@/lib/api';
import { chatCacheScope, prefetchInbox } from '@/lib/chat-cache';
import type { AccountType } from '@/lib/types';

/** Long enough for the shell's own first loads to go ahead of the inbox. */
const inboxPrefetchDelayMs = 1_000;

/**
 * Load the inbox in the background while the person is elsewhere in the app,
 * so their first visit to Chat paints at once instead of waiting on it.
 */
export function useChatInboxPrefetch(viewerType: AccountType | undefined, viewerUsername: string | undefined, enabled: boolean) {
  const scope = enabled && viewerType ? chatCacheScope(viewerType, viewerUsername) : null;
  useEffect(() => {
    if (!scope) return;
    const timer = window.setTimeout(() => {
      // The chat code loads on demand, so fetch it together with the inbox.
      void import('./chat-inbox').catch(() => undefined);
      prefetchInbox(scope, () => loadChatThreads());
    }, inboxPrefetchDelayMs);
    return () => window.clearTimeout(timer);
  }, [scope]);
}
