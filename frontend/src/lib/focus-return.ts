/** Where the keyboard and a screen reader go when a dialog closes. */

const pressable = 'a[href], button, input, select, textarea, summary, [tabindex], [role=button]';
let lastPressed: HTMLElement | null = null;
// Safari doesn't focus a button that is clicked, and a button that shows it is
// busy loses the focus, so the press itself is remembered too.
if (typeof document !== 'undefined') {
  document.addEventListener('click', event => { lastPressed = event.target instanceof Element ? event.target.closest<HTMLElement>(pressable) : null; }, true);
}

/** What has the focus, or was just pressed, then everything around it, inside out. */
export function placeToReturnTo(): HTMLElement[] {
  const active = document.activeElement as HTMLElement | null;
  const path: HTMLElement[] = [];
  // Safari gives the focus to whatever focusable thing is around a clicked button.
  const pressedInside = lastPressed?.isConnected && active?.contains(lastPressed);
  for (let at = !active || active === document.body || pressedInside ? lastPressed ?? active : active; at && at !== document.body; at = at.parentElement) path.push(at);
  return path;
}

const tryFocus = (element: HTMLElement | null | undefined) => {
  if (!element?.isConnected) return false;
  element.focus({ preventScroll: true });
  if (document.activeElement === element) return true;
  if (element.hasAttribute('tabindex')) return false;
  element.setAttribute('tabindex', '-1');
  element.addEventListener('blur', () => element.removeAttribute('tabindex'), { once: true });
  element.focus({ preventScroll: true });
  return document.activeElement === element;
};

const lost = () => !document.activeElement || document.activeElement === document.body;
/** The nearest thing around what was pressed that is still there, else the page's heading. */
function nearest(around: HTMLElement[]) {
  const within = around.slice(0, Math.max(0, around.findIndex(item => item.matches('main, [role=dialog]'))));
  if (within.some(tryFocus) || !lost()) return;
  if (!tryFocus(document.querySelector<HTMLElement>('main h1'))) tryFocus(document.querySelector<HTMLElement>('main'));
}

/** Back to what opened it. When that is gone, to the nearest thing around it that
 * is still there, so Tab goes on from the same place; else to the page's heading.
 * What opened it may leave a moment later, when the list it was in is read again
 * (an approved club, a removed row): the focus then follows the same way. */
export function giveFocusBack(path: HTMLElement[]) {
  const [opener, ...around] = path;
  if (opener?.isConnected) {
    opener.focus({ preventScroll: true });
    if (document.activeElement === opener) {
      for (const wait of [300, 1000, 2500]) setTimeout(() => { if (!opener.isConnected && lost()) nearest(around); }, wait);
      return;
    }
  }
  nearest(around);
}
