/*
 * This spec intentionally uses an if/else to route each user to their own flow,
 * and keeps the assertions inside the per-role flow modules. Disable the two
 * Playwright lint rules that would otherwise flag this deliberate pattern.
 */
/* eslint-disable playwright/no-conditional-in-test, playwright/expect-expect */
import { test } from '../fixtures/testFixtures.js';
import { runLenderAdminFlow } from './flows/lenderAdmin.flow.js';
import { runLenderFlow } from './flows/lender.flow.js';
import { runAdminFlow } from './flows/admin.flow.js';
import { runFranchisorFlow } from './flows/franchisor.flow.js';
import { startApiCapture, saveApiManifest } from './support/apiCapture.js';

/**
 * Role-based end-to-end automation.
 *
 * This single test runs once per selected user project. It logs the user in,
 * then branches on the landing page: only the block matching the current user's
 * portal runs. Each role's steps live in its own file under `tests/flows/`.
 */
test.describe('End-to-end role flows', () => {
  test('runs the automation for the current user only', async ({ page, loginPage, currentUser, browserName }, testInfo) => {
    // These flows visit many pages and run many named cases; give them room.
    test.setTimeout(360_000);

    // Capture every fetch/XHR API call for the API Verification report section.
    const apiCalls = startApiCapture(page, browserName);

    try {
      // 1) Log in with the active user's credentials.
      await loginPage.open();
      await loginPage.login(currentUser.username, currentUser.password);

      // 2) Wait for the app to redirect away from the public landing page.
      await page.waitForURL((url) => new URL(url).pathname !== '/', { timeout: 20_000 });

      // 3) Branch: run ONLY the flow for the current user (keyed by user, since
      //    some portals now share the same landing path, e.g. /lender).
      if (currentUser.key === 'lenderAdmin') {
        await runLenderAdminFlow(page, currentUser);
      } else if (currentUser.key === 'lender') {
        await runLenderFlow(page, currentUser);
      } else if (currentUser.key === 'admin') {
        await runAdminFlow(page, currentUser);
      } else if (currentUser.key === 'franchisor') {
        await runFranchisorFlow(page, currentUser);
      } else {
        throw new Error(
          `No end-to-end flow defined for user "${currentUser.key}".`
        );
      }
    } finally {
      // Always save whatever API calls we observed, even if a case failed.
      saveApiManifest(currentUser, apiCalls, testInfo.project.name);
    }
  });
});
