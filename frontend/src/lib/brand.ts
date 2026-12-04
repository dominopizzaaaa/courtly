import type { CSSProperties } from 'react';

const channel = (hex: string, at: number) => { const value = parseInt(hex.slice(at, at + 2), 16) / 255; return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4; };
const luminance = (hex: string) => 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5);
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

const INK = '#1c3029';
/** The darkest of the light backgrounds a club's colour is drawn on: --sunken. */
const SUNKEN = '#f0f3ed';

/** Put a club's colour on one wrapper. The text on it is whichever of white or
 * dark ink reads better, so any colour a club picks stays legible. What shows a
 * choice, a button's edge or the keyboard focus is `--brand-edge`: the colour
 * itself, or dark ink when the colour is too light to be seen on the page. */
export function brandStyle(color: string): CSSProperties {
  const safe = /^#[0-9a-f]{6}$/iu.test(color) ? color : '#1f5c46';
  const light = luminance(safe);
  return {
    '--brand': safe, '--brand-ink': contrast(light, 1) >= contrast(light, luminance(INK)) ? '#ffffff' : INK,
    '--brand-edge': contrast(light, luminance(SUNKEN)) >= 3 ? safe : INK,
  } as CSSProperties;
}
