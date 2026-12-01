import http from 'k6/http';
import { group, check, sleep } from 'k6';
import { SharedArray } from 'k6/data';

/*
 * Whole-application load test (k6) — drives the web routes, including a
 * Next.js "login replay" (GET the login page, carry the hidden server-action
 * fields, POST credentials), then walks every internal nav link for the
 * logged-in role (like the Playwright flow does), with think-time.
 *
 * Load shape: ramp up -> hold N virtual users for DURATION -> ramp down.
 * Defaults: 50 users, 10 minutes steady.
 *
 * Run:
 *   k6 run perf/load/whole-app.js
 *   k6 run -e BASE_URL=https://your-app -e VUS=50 -e DURATION=10m perf/load/whole-app.js
 *   k6 run -e PROFILE=soak perf/load/whole-app.js
 *
 * NOTE: The QA app was unreachable when this was written, so the login replay
 * (urlencoded server-action POST) could not be validated live. If login returns
 * 400/403, capture the real request from devtools and adjust buildLoginBody().
 */

const BASE_URL = __ENV.BASE_URL || 'https://franchiseregistry.com';

const VUS = Number(__ENV.VUS || 50);
const DURATION = __ENV.DURATION || '10m';
const PROFILE = __ENV.PROFILE || 'load';

// Credentials come from the same file the functional suite uses.
const users = new SharedArray('users', () => JSON.parse(open('../../config/users.json')).users);

// ---- Load profiles (all just different stage shapes) ------------------------
const PROFILES = {
  // Steady load: hold VUS for DURATION.
  load: [
    { duration: '1m', target: VUS },
    { duration: DURATION, target: VUS },
    { duration: '1m', target: 0 },
  ],
  // Soak/endurance: same users, long hold (override DURATION, e.g. 2h).
  soak: [
    { duration: '2m', target: VUS },
    { duration: __ENV.DURATION || '2h', target: VUS },
    { duration: '2m', target: 0 },
  ],
  // Stress: push past the target to find the breaking point.
  stress: [
    { duration: '2m', target: VUS },
    { duration: '3m', target: VUS * 2 },
    { duration: '3m', target: VUS * 4 },
    { duration: '2m', target: 0 },
  ],
  // Spike: sudden surge then recover.
  spike: [
    { duration: '30s', target: VUS },
    { duration: '30s', target: VUS * 5 },
    { duration: '1m', target: VUS },
    { duration: '30s', target: 0 },
  ],
};

export const options = {
  scenarios: {
    whole_app: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: PROFILES[PROFILE] || PROFILES.load,
      gracefulRampDown: '30s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.05'], // < 5% of requests error
    http_req_duration: ['p(95)<1500', 'p(99)<3000'], // latency budgets
    checks: ['rate>0.95'], // > 95% of checks pass
  },
};

// ---- Helpers ----------------------------------------------------------------

/** Decode the handful of HTML entities that appear in the action-field values. */
function decodeEntities(s) {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** Extract hidden server-action inputs from the login page HTML. */
function extractHiddenFields(html) {
  const fields = {};
  const inputRe = /<input\b[^>]*>/gi;
  let m;
  while ((m = inputRe.exec(html)) !== null) {
    const tag = m[0];
    const type = (tag.match(/\btype="([^"]*)"/i) || [])[1];
    if (type && type.toLowerCase() !== 'hidden') continue;
    const name = (tag.match(/\bname="([^"]*)"/i) || [])[1];
    const value = (tag.match(/\bvalue="([^"]*)"/i) || [])[1] || '';
    if (name) fields[decodeEntities(name)] = decodeEntities(value);
  }
  return fields;
}

/** Build a multipart/form-data body (the login form posts multipart). */
function buildMultipart(fields) {
  const boundary = '----k6FormBoundary' + Math.random().toString(16).slice(2);
  let body = '';
  for (const name in fields) {
    body += `--${boundary}\r\n`;
    body += `Content-Disposition: form-data; name="${name}"\r\n\r\n`;
    body += `${fields[name]}\r\n`;
  }
  body += `--${boundary}--\r\n`;
  return { body, boundary };
}

/** Collect unique internal nav links (href="/...") from a page's HTML. */
function extractNavHrefs(html) {
  const hrefs = new Set();
  const re = /href="(\/[^"#]*)"/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const href = m[1];
    // Skip static assets and the root itself.
    if (href === '/' || href.startsWith('/_next') || /\.[a-z0-9]+$/i.test(href)) continue;
    hrefs.add(href);
  }
  return [...hrefs];
}

/** Log the user in by replaying the server-action form POST. */
function login(user) {
  // 1) GET the login page to fetch hidden action fields (and set initial cookies).
  const page = http.get(`${BASE_URL}/`);
  check(page, { 'login page loaded': (r) => r.status === 200 });

  // 2) Build the form body: hidden server-action fields + credentials.
  const fields = extractHiddenFields(page.body);
  fields.email = user.username;
  fields.password = user.password;
  const { body, boundary } = buildMultipart(fields);

  // 3) POST credentials as multipart/form-data. k6's per-VU cookie jar captures
  //    the session cookie from the redirect and reuses it on later requests.
  const res = http.post(`${BASE_URL}/`, body, {
    headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
    redirects: 5,
  });
  check(res, {
    // Strip the origin and confirm we were redirected off the login page ("/").
    'login succeeded (left /)': (r) =>
      r.status === 200 && r.url.replace(/^https?:\/\/[^/]+/, '') !== '/',
  });
  return res;
}

// ---- Virtual-user journey ---------------------------------------------------

export default function () {
  // Spread VUs across the configured roles.
  const user = users[(__VU - 1) % users.length];

  // Login follows the redirect, so its final response IS the landing page.
  let landingHtml = '';
  group('01_login', () => {
    const res = login(user);
    landingHtml = res.body || '';
    sleep(1); // think-time
  });

  // Walk every internal nav link on the landing page (covers the whole app
  // per role, like the Playwright flow — robust to route renames).
  group('02_walk_app', () => {
    const hrefs = extractNavHrefs(landingHtml);
    for (const href of hrefs) {
      const res = http.get(`${BASE_URL}${href}`);
      check(res, { [`GET ${href} ok`]: (r) => r.status === 200 });
      sleep(1); // think-time between pages
    }
  });
}
