/** The first thing Tab reaches: past the menu to the page itself. `to` is the id
 * of an element with tabIndex={-1}, so that it takes the focus. */
export function SkipLink({ to, onClick }: { to: string; onClick?: () => void }) {
  return <a href={`#${to}`} onClick={onClick} className="sr-only fixed left-3 top-3 z-50 rounded-lg bg-surface px-4 py-3 font-semibold shadow-lg focus:not-sr-only focus:fixed focus:px-4 focus:py-3">Skip to content</a>;
}
