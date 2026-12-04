import { describe, expect, it } from 'vitest';
import { qrCode } from '../src/lib/qr-code';

/** Which squares the path fills. */
const squares = (path: string) => new Set([...path.matchAll(/M(\d+) (\d+)h1v1h-1z/gu)].map(([, x, y]) => `${x},${y}`));

describe('the QR code for two-step sign-in', () => {
  const address = `otpauth://totp/${encodeURIComponent('Courtly:pat.o\'neil+club@example.test')}?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Courtly&algorithm=SHA1&digits=6&period=30`;
  it('has an empty edge of four squares and the three corner marks inside it', () => {
    const { size, path } = qrCode(address);
    const dark = squares(path);
    const inner = size - 8;
    expect((inner - 17) % 4).toBe(0);
    for (const square of dark) for (const at of square.split(',').map(Number)) { expect(at).toBeGreaterThanOrEqual(4); expect(at).toBeLessThan(size - 4); }
    for (const [left, top] of [[4, 4], [size - 11, 4], [4, size - 11]] as const) {
      const row = (y: number) => Array.from({ length: 7 }, (_, x) => (dark.has(`${left + x},${top + y}`) ? '#' : '.')).join('');
      expect([0, 1, 3, 6].map(row)).toEqual(['#######', '#.....#', '#.###.#', '#######']);
    }
  });
  it('holds the longest email address an account can have', () => {
    const longest = `otpauth://totp/${encodeURIComponent(`Courtly:${'a'.repeat(242)}@example.test`)}?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Courtly&algorithm=SHA1&digits=6&period=30`;
    expect(qrCode(longest).size).toBeLessThan(100);
  });
});
