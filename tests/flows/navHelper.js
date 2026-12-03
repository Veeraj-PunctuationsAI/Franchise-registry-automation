import { expect, test } from '@playwright/test';

const MAIN_NAV = 'nav[aria-label="Main navigation"]';

/**
 * Return the visible main navigation. On a phone the desktop sidebar is hidden
 * and a second copy lives in a drawer behind "Open navigation menu".
 *
 * @param {import('@playwright/test').Page} page
 */
export async function openMainNav(page) {
  const nav = page.locator(MAIN_NAV).filter({ visible: true }).first();
  const menu = page.getByRole('button', { name: 'Open navigation menu' });
  await expect(nav.or(menu).first()).toBeVisible();
  if (!(await nav.isVisible())) {
    await menu.click();
  }
  await expect(nav).toBeVisible();
  return nav;
}

/**
 * Click every anchor inside the main navigation EXCEPT the last one, taking a
 * full-page screenshot after landing on each page. Does NOT navigate back to
 * the portal between clicks; the next link is clicked from the current page.
 *
 * @param {import('@playwright/test').Page} page
 * @param {{key: string, landingPath: string}} currentUser
 */
export async function clickAllNavLinksExceptLast(page, currentUser) {
  void currentUser;
  // Collect destinations from the visible navigation, by href rather than index,
  // because some portals render duplicate entries and counts differ across pages.
  const nav = await openMainNav(page);
  const rawHrefs = await nav.locator('a').evaluateAll((els) => els.map((e) => e.getAttribute('href')));
  const hrefs = [...new Set(rawHrefs.filter((h) => h && h !== '#' && h.startsWith('/')))];

  // Honor "all anchors except the last one".
  const toVisit = hrefs.slice(0, -1);

  let i = 0;
  for (const href of toVisit) {
    i += 1;
    const visibleNav = await openMainNav(page);
    await visibleNav.locator(`a[href="${href}"]`).first().click();

    await expect(page, `Expected to navigate to ${href}`).toHaveURL(
      new RegExp(escapeRegExp(href) + '(\\?.*)?$')
    );
    await closeMainNavDrawer(page);

    const safeLabel = href
      .replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase()
      .slice(0, 40);
    await page.screenshot({
      path: `screenshots/${test.info().project.name}-${String(i).padStart(2, '0')}-${safeLabel}.png`,
      fullPage: true,
    });
  }
}

/** The phone drawer can stay open after a link is chosen. Close it so it does not cover the page. */
async function closeMainNavDrawer(page) {
  const close = page.getByRole('button', { name: 'Close', exact: true });
  if (!(await close.isVisible())) return;
  await page.keyboard.press('Escape');
  await expect(close).toBeHidden();
}

/** @param {string} value */
function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
