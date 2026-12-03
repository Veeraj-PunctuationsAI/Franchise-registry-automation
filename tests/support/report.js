import { test } from '@playwright/test';
import { writeFileSync, mkdirSync } from 'node:fs';

const REPORT_DIR = 'report-data';
const counters = {};

const TARGET_LABELS = {
  chrome: 'Desktop Chrome',
  firefox: 'Desktop Firefox',
  webkit: 'Desktop Safari',
  edge: 'Desktop Edge',
  iphone: 'iPhone 14',
  pixel: 'Pixel 7',
};

/** Desktop Chrome projects are named after the user. Every other target has a suffix. */
function targetId(projectName) {
  const known = Object.keys(TARGET_LABELS);
  const suffix = projectName.slice(projectName.lastIndexOf('-') + 1);
  return known.includes(suffix) ? suffix : 'chrome';
}

const ENV_HOSTS = {
  'franchise-registry-frontend-stg.blackfield-dd5d0893.eastus.azurecontainerapps.io': 'Staging',
  'franchiseregistry.com': 'Production',
  'www.franchiseregistry.com': 'Production',
};

/** Environment from the project prefix, or from its base URL when run without TEST_ENV. */
function envLabel(project) {
  if (project.name.startsWith('staging-')) return 'Staging';
  if (project.name.startsWith('production-')) return 'Production';
  try {
    const host = new URL(project.use?.baseURL || '').hostname;
    return ENV_HOSTS[host] || host;
  } catch {
    return '';
  }
}

/** Client-facing environment and device, e.g. "Staging · iPhone 14". */
export function targetLabel(project) {
  const device = TARGET_LABELS[targetId(project.name)] || 'Desktop Chrome';
  const env = envLabel(project);
  return env ? `${env} · ${device}` : device;
}

/**
 * Read the current browser as a client-friendly string, e.g. "Chromium 151.0.7922.34".
 */
function browserLabel(page) {
  try {
    const browser = page.context().browser();
    const name = browser.browserType().name(); // chromium | firefox | webkit
    const pretty = { chromium: 'Chromium', firefox: 'Firefox', webkit: 'WebKit' }[name] || name;
    return `${pretty} ${browser.version()}`.trim();
  } catch {
    return '';
  }
}

/**
 * Run ONE named test case and record it for the client-facing PDF report.
 *
 * `meta` describes the case in business language (not internal page names):
 *   - name      short internal id used for the screenshot filename (e.g. "Login Page")
 *   - title     the client-facing description (e.g. "Verify the application login page is accessible.")
 *   - expected  what should happen (the EXPECTED RESULT column)
 *   - actual    what happened on success (the ACTUAL RESULT column); on failure
 *               this is replaced with the captured error message.
 *
 * Takes a full-page screenshot, attaches it to the native HTML report, and
 * writes a manifest entry to `report-data/` so the end-of-run PDF can render the
 * case (TC id, title, expected/actual, browser, screenshot, pass/fail).
 * Never throws, so a failing case does not stop the remaining cases.
 *
 * @param {import('@playwright/test').Page} page
 * @param {{key: string, label: string}} currentUser
 * @param {{name: string, title: string, expected: string, actual: string}} meta
 * @param {() => Promise<void>} fn
 * @returns {Promise<boolean>} true if the case passed.
 */
export async function check(page, currentUser, meta, fn) {
  const testInfo = test.info();
  const fullTitle = `${meta.title} [ ${currentUser.label} ]`;

  let status = 'passed';
  let error = '';
  try {
    // Run inside a named test.step so external tools (and Playwright's JSON
    // report) can attribute pass/fail to this scenario by its name. The step
    // is still caught here, so one failing case never stops the others.
    await test.step(meta.name, fn);
  } catch (e) {
    status = 'failed';
    error = e && e.message ? e.message : String(e);
  }

  // The ACTUAL RESULT column: the written outcome on success, the error on failure.
  const actual = status === 'passed' ? meta.actual : error || 'The verification step failed.';
  const browser = browserLabel(page);
  const projectName = testInfo.project.name;
  const target = targetLabel(testInfo.project);

  // Ordered, unique screenshot name per user and browser/device.
  // Each browser runs in its own worker, so the counter is keyed by project name.
  const n = (counters[projectName] = (counters[projectName] || 0) + 1);
  const safe = meta.name
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 40);
  const shot = `screenshots/${projectName}-${String(n).padStart(2, '0')}-${safe}.png`;

  try {
    if (!page.isClosed()) {
      await page.screenshot({ path: shot, fullPage: true });
    }
  } catch (e) {
    void e; // a screenshot failure must not fail the case
  }

  try {
    await testInfo.attach(fullTitle, { path: shot, contentType: 'image/png' });
  } catch (e) {
    void e; // attachment is best-effort
  }

  // Persist a manifest entry for the PDF generator.
  mkdirSync(REPORT_DIR, { recursive: true });
  writeFileSync(
    `${REPORT_DIR}/${projectName}-${String(n).padStart(2, '0')}.json`,
    JSON.stringify(
      {
        project: projectName,
        label: currentUser.label,
        target,
        order: n,
        title: meta.title,
        expected: meta.expected,
        actual,
        browser,
        status,
        error,
        screenshot: shot,
      },
      null,
      2
    )
  );

  return status === 'passed';
}

/**
 * Fail the overall test if any recorded case failed (all cases have already run).
 * @param {boolean[]} results
 */
export function assertAllPassed(results) {
  const failed = results.filter((ok) => ok === false).length;
  if (failed > 0) {
    throw new Error(
      `${failed} case(s) failed — see the PDF report at report/automation-report.pdf`
    );
  }
}
