import { createServer } from 'node:http';
import request from 'supertest';
import { app } from '../../src/app.js';
import { config } from '../../src/config.js';
import { SAMPLE_PASSWORD } from '../../src/sample-club.js';

// Every test calls from one address, and together they make more requests in a
// minute than one address may. Tests about the limits switch them back on.
config.e2eRateLimitBypass = true;

/** One listener for the whole file. Opening and closing one for every request,
 * which supertest does by itself, drops a connection now and then. */
const server = createServer(app).listen(0, '127.0.0.1');
server.unref();

/** Someone who is not signed in. */
export const signedOut = request(server);
/** A signed-in browser for anyone made by createPerson() or createSampleClub(). */
export async function signIn(person: { email: string }) {
  const agent = request.agent(server);
  const response = await agent.post('/api/auth/login').send({ email: person.email, password: SAMPLE_PASSWORD });
  if (response.status !== 200) throw new Error(`Sign-in failed: ${response.status} ${JSON.stringify(response.body)}`);
  return agent;
}
