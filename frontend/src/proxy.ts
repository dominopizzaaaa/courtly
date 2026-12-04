import { NextResponse, type NextRequest } from 'next/server';

/**
 * Someone with a session gets their own home page at `/`; everyone else gets
 * the public one, which stays prerendered and fast. This only picks the page to
 * start from. The API decides who is really signed in.
 */
export function proxy(request: NextRequest) {
  const signedIn = request.cookies.has('__Host-courtly_session') || request.cookies.has('courtly_session');
  return signedIn ? NextResponse.rewrite(new URL('/home', request.url)) : NextResponse.next();
}
export const config = { matcher: '/' };
