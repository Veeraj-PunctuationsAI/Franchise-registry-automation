import { test, expect } from '../fixtures/testFixtures.js';

test.describe('Portal login flow @smoke', () => {
  test('logs in as the selected user and lands on the correct portal', async ({ page, currentUser }) => {
    // Production (www.franchiseregistry.com) can be slower to respond than the
    // old QA host, so give login + navigation a generous budget.
    test.setTimeout(90_000);

    await page.goto('/');
    await page.locator('#email').fill(currentUser.username);
    await page.locator('#password').fill(currentUser.password);
    await page.locator("button[type='submit']").click();

    await page.waitForURL((url) => new URL(url).pathname !== '/', { timeout: 45_000 });
    await expect(page).toHaveURL(new RegExp(escapeRegExp(currentUser.landingPath)));

    // Confirm the authenticated portal shell loaded (robust to per-portal
    // heading/content changes): every portal renders the main navigation.
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();

    await page.screenshot({
      path: `screenshots/${currentUser.key}-landing-page.png`,
      fullPage: true,
    });
  });
});

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
