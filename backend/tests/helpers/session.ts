import request from 'supertest';
import { app } from '../../src/app.js';
import { config } from '../../src/config.js';
import { SAMPLE_PASSWORD } from '../../src/sample-club.js';

// Every test calls from one address, and together they make more requests in a
// minute than one address may. Tests about the limits switch them back on.
config.e2eRateLimitBypass = true;

/** A signed-in browser for anyone made by createPerson() or createSampleClub(). */
export async function signIn(person: { email: string }) {
  const agent = request.agent(app);
  const response = await agent.post('/api/auth/login').send({ email: person.email, password: SAMPLE_PASSWORD });
  if (response.status !== 200) throw new Error(`Sign-in failed: ${response.status} ${JSON.stringify(response.body)}`);
  return agent;
}
