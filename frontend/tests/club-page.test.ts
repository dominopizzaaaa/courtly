import { describe, expect, it } from 'vitest';
import { club } from '../e2e/fixtures/club';
import { brandStyle } from '../src/lib/brand';
import { windowText } from '../src/lib/money-text';
import { clubOffers, clubStructuredData, directionsUrl, openingLines, safeWebsite, scriptJson, weekdayRange, whatsappUrl } from '../src/lib/club-page';

describe('club page facts', () => {
  it('joins days that are the same', () => {
    expect(weekdayRange([1, 2, 3, 4, 5])).toBe('Mon – Fri');
    expect(weekdayRange([0, 6])).toBe('Sat, Sun');
    expect(weekdayRange([1, 3, 5])).toBe('Mon, Wed, Fri');
    expect(weekdayRange([0, 1, 2, 3, 4, 5, 6])).toBe('Every day');
    expect(windowText({ weekdays: [0, 6], startMinute: 0, endMinute: 1440 })).toBe('Sat, Sun, all day');
    expect(openingLines([1, 2, 3, 4, 5].flatMap(weekday => [{ weekday, startMinute: 840, endMinute: 1320 }, { weekday, startMinute: 480, endMinute: 720 }])))
      .toEqual([{ days: 'Mon – Fri', text: '8 am – 12 pm, 2 pm – 10 pm' }, { days: 'Sat, Sun', text: 'Closed' }]);
  });
  it('only links to what a club offers', () => {
    expect(clubOffers(club)).toEqual({ tables: true, classes: true, coaching: true, pricing: true });
    expect(clubOffers({ ...club, coaches: [], classTypes: [], outlets: [] })).toMatchObject({ tables: false, classes: false, coaching: false });
  });
  it('builds safe links from what clubs type', () => {
    expect(whatsappUrl('+65 8000 0000', 'Hi & hello')).toBe('https://wa.me/6580000000?text=Hi%20%26%20hello');
    expect(whatsappUrl('')).toBeNull();
    expect(directionsUrl({ name: 'A', address: '1 Road', mapsUrl: 'javascript:alert(1)' })).toBe('https://www.google.com/maps/search/?api=1&query=1+Road');
    expect(safeWebsite('javascript:alert(1)')).toBeNull();
  });
  it('describes each address to search engines and cannot break out of its script', () => {
    const data = clubStructuredData({ ...club, description: '</script><script>alert(1)</script>' }, new URL('https://courtly.test'));
    expect(data['@graph'][0]).toMatchObject({ '@type': 'SportsActivityLocation', name: club.name, url: 'https://courtly.test/c/sample-club', telephone: '+65 6000 0000' });
    expect(data['@graph'][0]!.openingHoursSpecification).toHaveLength(7);
    expect(scriptJson(data)).not.toContain('<');
    expect(JSON.parse(scriptJson(data))).toEqual(data);
  });
  it('keeps text readable on any club colour', () => {
    expect(brandStyle('#ffd400')).toMatchObject({ '--brand-ink': '#1c3029' });
    expect(brandStyle('#123456')).toMatchObject({ '--brand-ink': '#ffffff' });
    expect(brandStyle('red;background:url(x)')).toMatchObject({ '--brand': '#1f5c46' });
  });
});
