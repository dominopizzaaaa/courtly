import { encode } from 'uqr';

/** Scanners need this much empty space around the squares. */
const QUIET = 4;

/** A QR code as one SVG path, a unit per square, with its quiet zone. Drawn in
 * the browser: what it holds can be a secret, so it never goes to a service. */
export function qrCode(text: string) {
  const { data, size } = encode(text, { ecc: 'M', border: QUIET });
  const path = data.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : ''))).join('');
  return { size, path };
}
