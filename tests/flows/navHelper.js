import { expect, test } from '@playwright/test';

/**
 * Click every anchor inside the <nav> EXCEPT the last one, taking a full-page
 * screenshot after landing on each page. Does NOT navigate back to the portal
 * between clicks — the sidebar nav persists on every page, so the next link is
 * clicked from the current page.
 *
 * @param {import('@playwright/test').Page} page
 * @param {{key: string, landingPath: string}} currentUser
 */
export async function clickAllNavLinksExceptLast(page, currentUser) {
  // Collect the internal nav destinations ONCE from the landing page. We walk by
  // href (not by index) because some portals render duplicate nav entries and the
  // nav link count differs across pages, which makes index-based walking flaky.
  const rawHrefs = await page
    .locator('nav a')
    .evaluateAll((els) => els.map((e) => e.getAttribute('href')));

  const hrefs = [...new Set(rawHrefs.filter((h) => h && h !== '#' && h.startsWith('/')))];

  // Honor "all anchors except the last one".
  const toVisit = hrefs.slice(0, -1);

  let i = 0;
  for (const href of toVisit) {
    i += 1;
    // The sidebar nav persists on every page, so the next link is clickable from
    // the current page without navigating back.
    const link = page.locator(`nav a[href="${href}"]`).first();
    await revealNavLink(page, link);
    await link.click();

    // Verify the click navigated to the link's destination (auto-waits).
    await expect(page, `Expected to navigate to ${href}`).toHaveURL(
      new RegExp(escapeRegExp(href) + '(\\?.*)?$')
    );

    // Screenshot after landing on the page.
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

/** On a phone the sidebar is behind the menu button until that button is opened. */
async function revealNavLink(page, link) {
  if (await link.isVisible()) return;
  const menu = page.getByRole('button', { name: 'Open navigation menu' });
  if ((await menu.count()) > 0 && (await menu.isVisible())) {
    await menu.click();
  }
  await expect(link).toBeVisible();
}

/** @param {string} value */
function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
