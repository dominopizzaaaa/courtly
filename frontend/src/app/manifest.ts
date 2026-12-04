import type { MetadataRoute } from 'next';

// Installable, but deliberately without a service worker: authenticated booking data must never be served stale from an offline cache.
export default function manifest(): MetadataRoute.Manifest {
  return {
    // '/' is someone's own home page when they are signed in, see proxy.ts.
    id: '/',
    name: 'Courtly',
    short_name: 'Courtly',
    description: 'Book tables, classes and coaching at table tennis clubs.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    lang: 'en',
    background_color: '#f7f8f5',
    theme_color: '#214e3e',
    categories: ['sports', 'lifestyle'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
