import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// The browser suite (Playwright, three viewports) owns rendered behaviour.
// This runner covers the pure helpers underneath it — money and date
// formatting, avatar initials, and the shared alert vocabulary — which have
// no DOM and are far cheaper to pin down here than through a page.
export default defineConfig({
  // The same `@/` as tsconfig.json.
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
