import { defineConfig, devices } from '@playwright/test';
import dotenv from 'dotenv';
import { users } from './config/users.js';

// Load environment variables from .env before the config is evaluated.
dotenv.config();

const BASE_URL = process.env.BASE_URL || 'https://franchiseregistry.com/';

/** Environments the interactive runner can select. `all` runs both. */
export const environmentTargets = [
  {
    id: 'staging',
    label: 'Staging',
    baseURL: 'https://franchise-registry-frontend-stg.blackfield-dd5d0893.eastus.azurecontainerapps.io/',
  },
  {
    id: 'production',
    label: 'Production',
    baseURL: 'https://franchiseregistry.com/',
  },
];

/**
 * One project per user per browser or device.
 * With no TEST_ENV, names stay `lender` and `lender-firefox` and use BASE_URL.
 * When TEST_ENV is set, names are prefixed (`staging-lender-firefox`) and each
 * project uses that environment's URL. iPhone and Pixel are emulated devices.
 * Edge uses the Microsoft Edge installed on the machine.
 */
export const browserTargets = [
  { id: 'chrome', label: 'Desktop Chrome', device: devices['Desktop Chrome'] },
  { id: 'firefox', label: 'Desktop Firefox', device: devices['Desktop Firefox'] },
  { id: 'webkit', label: 'Desktop Safari', device: devices['Desktop Safari'] },
  { id: 'edge', label: 'Desktop Edge', device: { ...devices['Desktop Edge'], channel: 'msedge' } },
  { id: 'iphone', label: 'iPhone 14', device: devices['iPhone 14'] },
  { id: 'pixel', label: 'Pixel 7', device: devices['Pixel 7'] },
];

function selectedEnvironments() {
  const raw = (process.env.TEST_ENV || '').trim().toLowerCase();
  if (!raw) return [{ id: '', label: '', baseURL: BASE_URL }];
  if (raw === 'all') return environmentTargets;
  const ids = raw.split(',').map((id) => id.trim()).filter(Boolean);
  return environmentTargets.filter((env) => ids.includes(env.id));
}

const userProjects = selectedEnvironments().flatMap((env) =>
  users.flatMap((u) =>
    browserTargets.map((target) => {
      const browserName = target.id === 'chrome' ? u.key : `${u.key}-${target.id}`;
      return {
        name: env.id ? `${env.id}-${browserName}` : browserName,
        use: {
          ...target.device,
          userKey: u.key,
          baseURL: env.baseURL,
        },
      };
    })
  )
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
