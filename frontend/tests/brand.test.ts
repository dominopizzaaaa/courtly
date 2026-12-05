import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { brandStyle, readableInk, visibleEdge } from '../src/lib/brand';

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
    expect(contrast(style['--brand-ink'], color)).toBeGreaterThanOrEqual(4.5);
  });
  it('keeps the edge in the club’s own colour whenever that can be seen', () => {
    for (const color of [...presets, '#000000']) expect(styleOf(color)['--brand-edge']).toBe(color);
    for (const color of ['#ffffff', '#fff59d', '#f2b705']) expect(styleOf(color)['--brand-edge']).toBe('#1c3029');
  });
  it('falls back to Courtly’s green', () => expect(styleOf('red; display: none')['--brand']).toBe('#1f5c46'));
  it('keeps ordinary text readable through all greys and a grid of supported colours', () => {
    const check = (color: string) => expect(contrast(readableInk(color), color), color).toBeGreaterThanOrEqual(4.5);
    for (let shade = 0; shade <= 255; shade++) check(`#${shade.toString(16).padStart(2, '0').repeat(3)}`);
    for (let r = 0; r <= 255; r += 17) for (let g = 0; g <= 255; g += 17) for (let b = 0; b <= 255; b += 17) {
      check(`#${[r, g, b].map(value => value.toString(16).padStart(2, '0')).join('')}`);
    }
  });
  it.each(['#ffffff', '#fff59d', '#f0f3ed', '#7f7f7f', '#8a8a8a', '#b9c1b8', '#7d887d'])('%s: map numbers and outlines stay visible', color => {
    expect(contrast(readableInk(color), color)).toBeGreaterThanOrEqual(4.5);
    for (const page of pages) expect(contrast(visibleEdge(color), page)).toBeGreaterThanOrEqual(3);
  });
  it('uses a separate input boundary that meets 3:1 on the actual page surfaces', () => {
    const css = readFileSync(new URL('../src/app/globals.css', import.meta.url), 'utf8');
    const token = (name: string) => css.match(new RegExp(`--${name}: (#[0-9a-f]{6})`, 'u'))![1]!;
    for (const surface of ['surface', 'canvas', 'sunken']) expect(contrast(token('control-edge'), token(surface)), surface).toBeGreaterThanOrEqual(3);
    expect(token('control-edge')).not.toBe(token('line'));
  });
});
