const here = () => window.location.pathname + window.location.search;

/**
 * Watches whether someone leaves the page they pressed a button on. A request
 * can wait for a sign-in or a password, and going back in the meantime means
 * they changed their mind: it must not go through after all.
 */
export function watchPage() {
  if (typeof window === 'undefined') return { stillHere: () => true, stop: () => {} };
  const page = here();
  let left = false;
  const onReturn = () => { left = true; };
  window.addEventListener('popstate', onReturn);
  return { stillHere: () => !left && here() === page, stop: () => window.removeEventListener('popstate', onReturn) };
}
