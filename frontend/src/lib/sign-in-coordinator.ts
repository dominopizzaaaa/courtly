/** How someone came back after their session ended: on this page, in another
 * tab, or as somebody else. */
export type SignedIn = 'here' | 'elsewhere' | 'someone-else';

let show: ((asking: boolean) => void) | null = null;
let waiting: { promise: Promise<SignedIn>; resolve: (how: SignedIn) => void } | null = null;

/** The one dialog that asks, mounted while someone is shown as signed in. */
export function registerSignInPrompt(next: (asking: boolean) => void) {
  show = next;
  return () => { if (show === next) show = null; };
}

/** Ask once, however many requests found out. Null when there is nobody to ask:
 * a visitor, or a page being rendered on the server. */
export function askToSignIn(): Promise<SignedIn> | null {
  if (!waiting) {
    if (!show) return null;
    let resolve!: (how: SignedIn) => void;
    waiting = { promise: new Promise<SignedIn>(done => { resolve = done; }), resolve };
    show(true);
  }
  return waiting.promise;
}
export const isAskingToSignIn = () => waiting !== null;

export function finishSignIn(how: SignedIn) {
  const asked = waiting;
  waiting = null;
  show?.(false);
  asked?.resolve(how);
}
