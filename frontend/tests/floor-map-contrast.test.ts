import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FloorMap, type TableLook } from '../src/components/map/floor-map';

const luminance = (hex: string) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255)
  .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
  .reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index]!, 0);
const contrast = (a: string, b: string) => (Math.max(luminance(a), luminance(b)) + .05) / (Math.min(luminance(a), luminance(b)) + .05);
const floor = {
  name: 'Main hall', width: 900, height: 700, decorations: [],
  tables: [{ id: 'one', number: 1, tierId: 'normal', x: 450, y: 350, rotation: 0 }],
};

describe('rendered floor table contrast', () => {
  for (const state of ['free', 'selected', 'busy', 'blocked'] satisfies TableLook['state'][]) {
    it.each(['#ffffff', '#fff59d', '#7f7f7f', '#8a8a8a', '#2f7d5b'])(`%s: ${state} table keeps a readable number and visible boundary`, color => {
      const html = renderToStaticMarkup(createElement(FloorMap, { floor, look: () => ({ color, label: 'Normal Table 1', state }), onTable: () => {} }));
      const numberFill = html.match(/<circle[^>]*fill="([^"]+)"/u)![1]!;
      const numberInk = html.match(/<text[^>]*fill="([^"]+)"/u)![1]!;
      const edge = html.match(/<rect[^>]*rx="8"[^>]*stroke="([^"]+)"/u)![1]!;
      expect(contrast(numberInk, numberFill)).toBeGreaterThanOrEqual(4.5);
      // The floor tint is translucent over white; these bound its actual colour.
      for (const surface of ['#ffffff', '#f0f3ed']) expect(contrast(edge, surface)).toBeGreaterThanOrEqual(3);
      expect(html).toContain('aria-label="Normal Table 1"');
      if (state === 'busy' || state === 'blocked') expect(html).toContain('aria-disabled="true"');
      else expect(html).toContain('tabindex="0"');
    });
  }
});
