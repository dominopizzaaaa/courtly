/**
 * The one Courtly logo: a tennis ball beside the wordmark.
 *
 * It lives alone, without hooks or other app imports, so a small page such as
 * sign-in can show it without loading a feature module. `app/icon.svg` and the
 * PNGs in `public/icons` draw the same ball; change them together.
 */
export function CourtlyMark({ size = 31, light = false }: { size?: number; light?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 31 31" aria-hidden="true" focusable="false" className="shrink-0">
      <g transform="rotate(-35 15.5 15.5)">
        <circle cx="15.5" cy="15.5" r="15.5" fill={light ? '#d6e7b7' : '#326246'} />
        {/* Both seams are arcs of one ellipse, cut where they meet the edge of the ball. */}
        <path d="M6.63 2.79A14.1 17.1 0 0 1 6.63 28.21M24.37 2.79A14.1 17.1 0 0 0 24.37 28.21" fill="none" stroke={light ? '#174c3c' : '#e4edcb'} strokeWidth="1.8" />
      </g>
    </svg>
  );
}

export function CourtlyLogo({ light = false }: { light?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-2 text-[25px] font-bold leading-none tracking-[-1.3px] sm:text-[28px] ${light ? 'text-white' : 'text-[#204733]'}`}>
      <CourtlyMark light={light} />
      <span>courtly<span aria-hidden="true" className={light ? 'text-[#b8cd87]' : 'text-[#9cad76]'}>.</span></span>
    </span>
  );
}
