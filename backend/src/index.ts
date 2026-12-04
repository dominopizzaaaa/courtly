import { app } from './app.js';
import { startBackgroundJobs } from './background-jobs.js';
import { config } from './config.js';
import { prisma } from './db.js';
import { assertSchemaReady } from './schema-health.js';
import { logClosedOptionalGates } from './startup-gates.js';

await prisma.$connect();
await assertSchemaReady(prisma);
logClosedOptionalGates();
const stopJobs = startBackgroundJobs();
const server = app.listen(config.port, () => console.log(`Courtly API listening on http://localhost:${config.port}`));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  stopJobs();
  server.close(() => { void prisma.$disconnect().then(() => process.exit(0)); });
});
