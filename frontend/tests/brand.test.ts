import { describe, expect, it } from 'vitest';
import { brandStyle } from '../src/lib/brand';

type Vars = { '--brand': string; '--brand-ink': string; '--brand-edge': string };
const styleOf = (color: string) => brandStyle(color) as Vars;
const luminance = (hex: string) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
  .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index]!, 0);
const contrast = (a: string, b: string) => { const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (light! + 0.05) / (dark! + 0.05); };
const presets = ['#1f6f5c', '#1d4f91', '#7a3b8f', '#b3261e', '#c2570c', '#22303c'];
/** --surface, --canvas and --sunken in globals.css. */
const pages = ['#ffffff', '#f7f8f5', '#f0f3ed'];

describe('a club’s colour', () => {
  it.each(['#ffffff', '#fff59d', '#f2b705', '#000000', '#7f7f7f', '#ff0000', '#00ff00', '#8a8a8a', ...presets])('%s: choices, edges, focus and text can be seen', color => {
    const style = styleOf(color);
    for (const page of pages) expect(contrast(style['--brand-edge'], page)).toBeGreaterThanOrEqual(3);
    expect(contrast(style['--brand-ink'], color)).toBeGreaterThanOrEqual(3.6);
  });
  it('keeps the edge in the club’s own colour whenever that can be seen', () => {
    for (const color of [...presets, '#000000']) expect(styleOf(color)['--brand-edge']).toBe(color);
    for (const color of ['#ffffff', '#fff59d', '#f2b705']) expect(styleOf(color)['--brand-edge']).toBe('#1c3029');
  });
  it('falls back to Courtly’s green', () => expect(styleOf('red; display: none')['--brand']).toBe('#1f5c46'));
});
