import { prisma } from '../src/db.js';
import { createSampleClub, SAMPLE_PASSWORD } from '../src/sample-club.js';

if (process.env.NODE_ENV === 'production') throw new Error('The sample club is for local development only');
const slug = 'sample-club';
if (await prisma.business.findUnique({ where: { slug } })) console.log('The sample club already exists.');
else {
  await prisma.$transaction(tx => createSampleClub(tx, { slug, emailDomain: 'sample.test' }));
  console.log(`Club /c/${slug}. Sign in as owner@, coach@ or player@sample.test with password ${SAMPLE_PASSWORD}`);
}
await prisma.$disconnect();
