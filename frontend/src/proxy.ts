import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIES } from './lib/session-cookie';

/**
 * Someone with a session gets their own home page at `/`; everyone else gets
 * the public one, which stays prerendered and fast. This only picks the page to
 * start from. The API decides who is really signed in.
 */
export function proxy(request: NextRequest) {
  const signedIn = SESSION_COOKIES.some(name => request.cookies.has(name));
  return signedIn ? NextResponse.rewrite(new URL('/home', request.url)) : NextResponse.next();
}
export const config = { matcher: '/' };
