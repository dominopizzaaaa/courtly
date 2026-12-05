import { expect, test } from '@playwright/test';
import { expectGoodPage } from './fixtures/pages';
import { brandStyle } from '../src/lib/brand';

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ page }) => {
  await page.route('**/api/auth/me', route => route.fulfill({ status: 401, json: { error: 'Sign in to go on.', code: 'SIGNED_OUT' } }));
});

test('authentication pages offer a working skip link first', async ({ page }) => {
  for (const path of ['/signup', '/login', '/forgot-password', '/reset-password', '/account/verify-email', '/account/confirm-email']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('main')).toBeFocused();
  }
});

for (const width of [320, 390]) {
  test(`signup exposes required fields and clear boundaries at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 852 });
    await page.goto('/signup');
    await expect(page.getByText('All fields are required.')).toBeVisible();
    await expect(page.locator('form')).toHaveAttribute('novalidate', '');
    await expect(page.locator('input[required]')).toHaveCount(5);
    const normal = await page.getByLabel('Name').evaluate(input => {
      const css = getComputedStyle(input);
      return { border: css.borderTopColor, fill: css.backgroundColor };
    });
    expect(normal).toEqual({ border: 'rgb(117, 129, 111)', fill: 'rgb(255, 255, 255)' });
    await expectGoodPage(page, `signup empty ${width}`);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByLabel('Name')).toBeFocused();
    await expect(page.getByLabel('Name')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByText('Type your name.')).toBeVisible();
    await expect(page.getByLabel('Name')).toHaveCSS('border-top-color', 'rgb(168, 50, 31)');
    const invalid = await page.getByLabel('Name').evaluate(input => {
      const css = getComputedStyle(input);
      return { border: css.borderTopColor, outline: css.outlineStyle, width: css.outlineWidth };
    });
    expect(invalid.border).not.toBe(normal.border);
    expect(invalid.outline).toBe('solid');
    expect(invalid.width).toBe('2px');
    await expectGoodPage(page, `signup errors ${width}`);
    await page.getByLabel('Name').evaluate((input: HTMLInputElement) => { input.disabled = true; });
    await expect(page.getByLabel('Name')).toHaveCSS('background-color', 'rgb(240, 243, 237)');
    const disabled = await page.getByLabel('Name').evaluate(input => {
      const css = getComputedStyle(input);
      return { fill: css.backgroundColor, border: css.borderTopStyle };
    });
    expect(disabled).toEqual({ fill: 'rgb(240, 243, 237)', border: 'dashed' });
  });

  test(`example floor and adjacent list share choices at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 852 });
    await page.goto('/');
    const map = page.getByRole('group', { name: 'Map of an example club' });
    const list = page.getByRole('list', { name: 'Example tables' });
    await expect(map.getByRole('button')).toHaveCount(8);
    await expect(list.getByRole('button')).toHaveCount(8);
    await expect(list.getByRole('button', { name: 'Premium Table 4 Selected', exact: true })).toHaveAttribute('aria-pressed', 'true');
    for (const [name, number] of [['Normal', 2], ['Premium', 5], ['Private', 8]] as const) {
      await expect(map.getByRole('button', { name: `${name} Table ${number}, taken`, exact: true })).toHaveAttribute('aria-disabled', 'true');
      await expect(list.getByRole('button', { name: `${name} Table ${number} Taken`, exact: true })).toBeDisabled();
    }
    const choose = list.getByRole('button', { name: 'Normal Table 1 Free', exact: true });
    await choose.focus();
    await page.keyboard.press('Enter');
    await expect(map.getByRole('button', { name: 'Normal Table 1', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(list.getByRole('button', { name: 'Normal Table 1 Selected', exact: true })).toHaveCSS('border-top-color', 'rgb(31, 92, 70)');
    await expect(page.getByText('You picked Normal Table 1', { exact: true })).toBeVisible();
    await map.getByRole('button', { name: 'Private Table 7', exact: true }).focus();
    await page.keyboard.press('Space');
    await expect(list.getByRole('button', { name: 'Private Table 7 Selected', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expectGoodPage(page, `hero list ${width}`);
  });
}

test('signup counts phone digits while accepting ordinary formatting', async ({ page }) => {
  const submitted: string[] = [];
  await page.route('**/api/auth/register', async route => {
    submitted.push((route.request().postDataJSON() as { phone: string }).phone);
    await route.fulfill({ status: 400, json: { error: 'Validation reached the server.' } });
  });
  await page.goto('/signup');
  for (const [label, value] of [['Name', 'Sam Test'], ['Email', 'sam@example.test'], ['Password', 'example-password']]) await page.getByLabel(label!).fill(value!);
  await page.getByRole('checkbox').check();
  for (const value of ['------', '+ () -', '12345', '1234567890123456', '+65 abc 8123 4567']) {
    await page.getByLabel('Phone').fill(value);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByLabel('Phone')).toBeFocused();
    await expect(page.getByText('Type your phone number using digits.')).toBeVisible();
  }
  expect(submitted).toEqual([]);
  for (const value of ['123456', '+65 (8123) 4567', '+123 456 789 012 345']) {
    await page.getByLabel('Phone').fill(value);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect.poll(() => submitted.at(-1)).toBe(value);
    await expect(page.getByText('Validation reached the server.')).toBeVisible();
  }
});

test('brand buttons preserve readable text on hover and keyboard focus', async ({ page }) => {
  const luminance = (rgb: string) => rgb.match(/[\d.]+/gu)!.slice(0, 3).map(channel => Number(channel) / 255)
    .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
    .reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index]!, 0);
  const contrast = (a: string, b: string) => (Math.max(luminance(a), luminance(b)) + .05) / (Math.min(luminance(a), luminance(b)) + .05);
  await page.goto('/signup');
  const button = page.getByRole('button', { name: 'Create account' });
  const canHover = await page.evaluate(() => matchMedia('(hover: hover)').matches);
  const paint = () => button.evaluate(element => {
    const css = getComputedStyle(element);
    return { background: css.backgroundColor, color: css.color, shadow: css.boxShadow, outline: css.outlineStyle, outlineColor: css.outlineColor };
  });
  for (const brand of ['#7f7f7f', '#8a8a8a', '#ffffff', '#fff59d', '#1f5c46']) {
    await page.locator('form').evaluate((form, vars) => {
      for (const [key, value] of Object.entries(vars)) (form as HTMLElement).style.setProperty(key, String(value));
    }, brandStyle(brand));
    await page.mouse.move(0, 0);
    await page.getByLabel('Name').click();
    await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running'));
    const normal = await paint();
    expect(contrast(normal.background, normal.color), `${brand} normal`).toBeGreaterThanOrEqual(4.5);
    await button.hover();
    // Let the shared colour/shadow transition settle before comparing paints.
    await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running'));
    const hover = await paint();
    expect(hover.background).toBe(normal.background);
    // Tailwind applies hover only where a pointer can hover; touch phones keep the normal paint.
    if (canHover) expect(hover.shadow).not.toBe(normal.shadow);
    expect(contrast(hover.background, hover.color), `${brand} hover`).toBeGreaterThanOrEqual(4.5);
    await button.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(button).toBeFocused();
    await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running'));
    const focused = await paint();
    expect(focused.outline).toBe('solid');
    expect(contrast(focused.background, focused.color), `${brand} focus`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(focused.outlineColor, 'rgb(255, 255, 255)'), `${brand} focus edge`).toBeGreaterThanOrEqual(3);
  }
});
