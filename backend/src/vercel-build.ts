import { spawnSync } from 'node:child_process';

// Only a production deployment may migrate. Preview builds never hold the
// production database URL and must not be able to change its schema.
if (process.env.VERCEL_ENV !== 'production') {
  console.log('Skipping migrations outside a production deployment.');
  process.exit(0);
}
// Migrations take session-level locks, which a transaction pooler cannot hold.
const direct = process.env.DATABASE_URL_UNPOOLED;
if (!direct) throw new Error('DATABASE_URL_UNPOOLED is required to migrate on Vercel');
const result = spawnSync('npm', ['run', 'db:migrate'], {
  stdio: 'inherit', env: { ...process.env, DATABASE_URL: direct },
});
process.exit(result.status ?? 1);
