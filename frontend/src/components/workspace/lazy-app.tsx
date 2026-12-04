'use client';

import dynamic from 'next/dynamic';

// `/` serves either the app or the landing page. Splitting the app out keeps
// its code off the landing page that signed-out visitors download.
export const LazyWorkspaceApp = dynamic(() => import('./app'));
