import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll } from 'vitest';

/** Every test file calls the API from the same address, and together they pass
 * the site-wide limit of requests per minute. Start each file with a clean
 * count. The limits themselves stay on and have their own tests. */
const client = new PrismaClient();
beforeAll(async () => {
  // Tests that need no database must still run without one.
  await client.rateLimitCounter.deleteMany({ where: { namespace: { not: { startsWith: 'test-' } } } }).catch(() => undefined);
});
afterAll(() => client.$disconnect());
