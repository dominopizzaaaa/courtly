import { createServer } from 'node:http';
import request from 'supertest';
import { app } from '../../src/app.js';
import { SAMPLE_PASSWORD } from '../../src/sample-club.js';

// Given a server that is not listening, supertest starts it for one request and
// closes it when that request ends, cutting off others sent at the same time.
// Tests about races send several at once, so keep one server open.
const server = createServer(app).listen(0);
server.unref();

/** A signed-in browser for anyone made by createPerson() or createSampleClub(). */
export async function signIn(person: { email: string }) {
  const agent = request.agent(server);
  const response = await agent.post('/api/auth/login').send({ email: person.email, password: SAMPLE_PASSWORD });
  if (response.status !== 200) throw new Error(`Sign-in failed: ${response.status} ${JSON.stringify(response.body)}`);
  return agent;
}
