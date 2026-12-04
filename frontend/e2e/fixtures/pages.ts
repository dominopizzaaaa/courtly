import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/** The logins `npm run db:seed` prints. */
export const samplePlayer = { email: 'player@sample.test', password: 'courtly-sample' };

export const sampleOwner = { email: 'owner@sample.test', password: 'courtly-sample' };

/** No serious accessibility problem, and nothing wider than the screen. */
export async function expectGoodPage(page: Page, name: string) {
  // Always from the top, so a button is not judged while half under a sticky bar.
  await page.evaluate(() => window.scrollTo(0, 0));
  // Judge colours once a tap has been painted and its fade is over.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity));
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(violations.map(({ id, nodes }) => `${name}: ${id} at ${nodes.map(node => node.target.join(' ')).join(' | ')}`)).toEqual([]);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `${name} scrolls sideways`).toBeLessThanOrEqual(0);
  if (process.env.SCREENSHOTS) await page.screenshot({ path: `${process.env.SCREENSHOTS}/${name.replace(/\W+/gu, '-')}-${page.viewportSize()!.width}.png`, fullPage: true });
}

export async function fillSignIn(page: Page, person = samplePlayer) {
  await page.getByLabel('Email').fill(person.email);
  await page.getByLabel('Password').fill(person.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}
export async function signIn(page: Page, next: string, person = samplePlayer) {
  await page.goto(`/login?next=${encodeURIComponent(next)}`);
  await fillSignIn(page, person);
  await page.waitForURL(url => url.pathname + url.search === next);
}
/** The club's date `days` from now, as the address writes it. */
export const clubDay = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Singapore' }).format(Date.now() + days * 86_400_000);
