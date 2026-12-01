import { test as setup, expect } from '../fixtures/testFixtures.js';
import { mkdirSync } from 'node:fs';

/**
 * Authentication setup that runs once per selected user (as a dependency of
 * that user's test project). It logs in with the user's QA credentials and
 * saves the browser session to `.auth/<key>.json`, which the user's test
 * project then reuses via `storageState` — so tests don't re-login every time.
 *
 * Franchise Registry 2.0 login form:
 *   - #email               (email input)
 *   - #password            (password input)
 *   - button[type='submit'] (Sign In)
 * On success the app 303-redirects from "/" to the role's portal (e.g. /lender-admin).
 */
setup('authenticate', async ({ page, currentUser }) => {
  // `recursive: true` is a no-op if the directory already exists.
  mkdirSync('.auth', { recursive: true });

  await page.goto('/');
  await page.locator('#email').fill(currentUser.username);
  await page.locator('#password').fill(currentUser.password);
  await page.locator("button[type='submit']").click();

  // A successful login redirects away from the public landing page ("/").
  await page.waitForURL((url) => new URL(url).pathname !== '/', { timeout: 20_000 });

  // Confirm we actually reached this user's portal.
  await expect(page).toHaveURL(new RegExp(escapeRegExp(currentUser.landingPath)));

  await page.context().storageState({ path: `.auth/${currentUser.key}.json` });
});

/** @param {string} value */
function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
