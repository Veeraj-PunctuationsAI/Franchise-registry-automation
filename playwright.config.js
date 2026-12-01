import { defineConfig, devices } from '@playwright/test';
import dotenv from 'dotenv';
import { users } from './config/users.js';

// Load environment variables from .env before the config is evaluated.
dotenv.config();

const BASE_URL = process.env.BASE_URL || 'https://playwright.dev';

/**
 * Build two projects per user:
 *  - `setup-<key>`: logs the user in and saves a session (runs first, as a dependency)
 *  - `<key>`      : runs the app tests authenticated as that user, reusing the session
 *
 * The interactive runner (`npm run test:users`) selects which user projects to run
 * via `--project <key>`; Playwright automatically runs each one's setup dependency.
 */
const userProjects = users.map((u) => ({
  name: u.key,
  use: {
    ...devices['Desktop Chrome'],
    userKey: u.key,
  },
}));

/**
 * Central Playwright configuration.
 * Docs: https://playwright.dev/docs/test-configuration
 */
export default defineConfig({
  testDir: './tests',
  // Wipe the screenshots/ and report-data/ folders once before every run so they
  // never accumulate stale artifacts from previous runs.
  globalSetup: './tests/globalSetup.js',
  // After the run, build the single PDF report (names + screenshots + pass/fail).
  globalTeardown: './tests/globalTeardown.js',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 2 : undefined,
  timeout: 30_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [
    ['html', { open: 'never' }],
    ['list'],
    ['junit', { outputFile: 'test-results/junit.xml' }],
  ],
  use: {
    baseURL: BASE_URL,
    // Headed locally for debugging, but headless under CI / when triggered by
    // the Test Case Management app (which sets CI=1). Override with --headed.
    headless: !!process.env.CI,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 15_000,
    // The QA app is on Azure and can be slow to cold-start; allow extra time.
    navigationTimeout: 60_000,
  },
  projects: [
    // Per-user authenticated projects (generated from config/users.json).
    ...userProjects,
  ],
});
