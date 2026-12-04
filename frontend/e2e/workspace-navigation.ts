import { expect, type Locator, type Page } from '@playwright/test';

/** The tab bar on a phone, the sidebar on a computer. */
export async function visibleWorkspaceNavigation(page: Page): Promise<Locator> {
  const navigation = page.getByRole('navigation', { name: /^(Primary|Mobile navigation)$/ }).filter({ visible: true });
  await expect(navigation).toBeVisible({ timeout: 45_000 });
  return navigation;
}

export const isPhoneWorkspace = (page: Page) => page.getByRole('navigation', { name: 'Mobile navigation' }).isVisible();

/** Profile is the avatar in the top bar at every width. */
export const workspaceProfileButton = (page: Page) =>
  page.getByRole('banner').getByRole('button', { name: 'Profile', exact: true });

/** Open a tool the way a person does: from the sidebar, or through Tools on a phone. */
export async function openWorkspaceTool(page: Page, label: string) {
  const navigation = await visibleWorkspaceNavigation(page);
  if (await isPhoneWorkspace(page)) {
    await navigation.getByRole('button', { name: 'Tools', exact: true }).click();
    await page.locator('main').getByRole('button', { name: `Open ${label}`, exact: true }).click();
  } else {
    await navigation.getByRole('button', { name: label, exact: true }).click();
  }
}
