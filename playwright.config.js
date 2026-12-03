import { defineConfig, devices } from '@playwright/test';
import dotenv from 'dotenv';
import { users } from './config/users.js';

// Load environment variables from .env before the config is evaluated.
dotenv.config();

const BASE_URL = process.env.BASE_URL || 'https://playwright.dev';

/**
 * One project per user per browser or device.
 * The unsuffixed name (`lender`) stays Desktop Chrome so existing commands keep working.
 * The others are `lender-firefox`, `lender-webkit`, `lender-edge`, `lender-iphone`, `lender-pixel`.
 *
 * iPhone and Pixel are emulated viewports (screen size and user agent), not physical phones.
 * Edge uses the Microsoft Edge installed on this machine.
 */
export const browserTargets = [
  { id: 'chrome', device: devices['Desktop Chrome'] },
  { id: 'firefox', device: devices['Desktop Firefox'] },
  { id: 'webkit', device: devices['Desktop Safari'] },
  { id: 'edge', device: { ...devices['Desktop Edge'], channel: 'msedge' } },
  { id: 'iphone', device: devices['iPhone 14'] },
  { id: 'pixel', device: devices['Pixel 7'] },
];

const userProjects = users.flatMap((u) =>
  browserTargets.map((target) => ({
    name: target.id === 'chrome' ? u.key : `${u.key}-${target.id}`,
    use: {
      ...target.device,
      userKey: u.key,
    },
  }))
);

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
