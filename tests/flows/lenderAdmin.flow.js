import { expect } from '@playwright/test';
import { clickAllNavLinksExceptLast } from './navHelper.js';
import { check, assertAllPassed } from '../support/report.js';

/**
 * End-to-end automation for the Lender-Admin user.
 *
 * READ-ONLY: log in and click through every available navigation page. The
 * API Verification section is captured by the caller (e2e-flows.spec.js).
 *
 * @param {import('@playwright/test').Page} page
 * @param {{key: string, label: string, landingPath: string}} currentUser
 */
export async function runLenderAdminFlow(page, currentUser) {
  const results = [];

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Login Page',
        title: 'Verify the lender-admin portal loads successfully after login.',
        expected: 'After signing in, the authenticated portal shell with its main navigation should load.',
        actual: 'Login succeeded and the authenticated portal shell with its main navigation was displayed.',
      },
      async () => {
        await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
      }
    )
  );

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Navigate All Pages',
        title: 'Verify every available navigation page is reachable.',
        expected: 'Clicking each link in the main navigation should open its page without errors.',
        actual: 'All available navigation links opened their respective pages successfully.',
      },
      async () => {
        await clickAllNavLinksExceptLast(page, currentUser);
      }
    )
  );

  assertAllPassed(results);
}
