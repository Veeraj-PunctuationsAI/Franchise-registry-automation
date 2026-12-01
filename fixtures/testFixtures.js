import { test as base, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { LoginPage } from '../pages/LoginPage.js';
import { getUserByKey } from '../config/users.js';

/**
 * Extend Playwright's base test with:
 *  - the `loginPage` page-object fixture
 *  - a `userKey` project option (set per user project in playwright.config.js)
 *  - a `currentUser` fixture resolving the credentials for the active project
 */
export const test = base.extend({
  // Project-scoped option. Each per-user project sets this (e.g. 'user1').
  userKey: ['', { option: true }],

  // Resolves the full user record (username/password/label) for the active project.
  currentUser: async ({ userKey }, use) => {
    const user = getUserByKey(userKey);
    if (!user) {
      throw new Error(
        `No user found for userKey "${userKey}". Check config/users.json and playwright.config.js projects.`
      );
    }
    await use(user);
  },

  loginPage: async ({ page }, use) => {
    await use(new LoginPage(page));
  },
});

/**
 * Take a full-page screenshot at the end of every test: save it to the
 * `screenshots/` folder and attach it to the HTML report.
 */
test.afterEach(async ({ page }, testInfo) => {
  if (page.isClosed()) return;

  const safeName = `${testInfo.project.name}__${testInfo.title}`
    .replace(/[^a-z0-9-_]+/gi, '_')
    .slice(0, 120);
  const status = testInfo.status ?? 'unknown';
  const filePath = `screenshots/${safeName}__${status}.png`;

  mkdirSync('screenshots', { recursive: true });
  const image = await page.screenshot({ path: filePath, fullPage: true });
  await testInfo.attach('end-of-test', { body: image, contentType: 'image/png' });
});

export { expect };
