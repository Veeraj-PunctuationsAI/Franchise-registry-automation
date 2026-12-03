import { writeFileSync, mkdirSync } from 'node:fs';

const API_DIR = 'report-data-api';

// Third-party telemetry/analytics hosts we don't want in an API report.
const EXCLUDED_HOSTS = [
  'google-analytics.com',
  'analytics.google.com',
  'googletagmanager.com',
  'doubleclick.net',
  'clarity.ms',
  'sentry.io',
  'hotjar.com',
  'segment.io',
  'intercom.io',
];

/** App fetch/XHR API calls (resourceType already excludes images, scripts, css, fonts). */
function isApiRequest(request) {
  const type = request.resourceType();
  if (type !== 'xhr' && type !== 'fetch') return false;
  const url = request.url();
  if (/\/_next\/(static|image)\b/.test(url)) return false; // static assets
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    return false;
  }
  return !EXCLUDED_HOSTS.some((h) => host.endsWith(h));
}

/**
 * Attach listeners that record every fetch/XHR API response seen on the page,
 * capturing method, status, response time (ms) and the endpoint (query params
 * stripped for safer client sharing).
 *
 * @returns {Array} the live array of captured calls (filled as the test runs).
 */
export function startApiCapture(page, browserName) {
  const calls = [];
  const startedAt = new Map();
  const browser = browserName.charAt(0).toUpperCase() + browserName.slice(1);

  page.on('request', (request) => {
    if (isApiRequest(request)) startedAt.set(request, Date.now());
  });

  page.on('response', (response) => {
    const request = response.request();
    if (!isApiRequest(request)) return;
    const t0 = startedAt.get(request);
    calls.push({
      browser,
      method: request.method(),
      status: response.status(),
      ms: t0 ? Date.now() - t0 : null,
      endpoint: response.url().split('?')[0], // drop query params
    });
  });

  return calls;
}

/** Persist the captured API calls for this user and browser so the PDF can list them. */
export function saveApiManifest(currentUser, calls, projectName = currentUser.key) {
  mkdirSync(API_DIR, { recursive: true });
  const suffix = projectName.slice(projectName.lastIndexOf('-') + 1);
  const targets = {
    firefox: 'Desktop Firefox',
    webkit: 'Desktop Safari',
    edge: 'Desktop Edge',
    iphone: 'iPhone 14',
    pixel: 'Pixel 7',
  };
  writeFileSync(
    `${API_DIR}/${projectName}.json`,
    JSON.stringify(
      {
        project: projectName,
        label: currentUser.label,
        target: targets[suffix] || 'Desktop Chrome',
        calls,
      },
      null,
      2
    )
  );
}
