import { readdirSync, readFileSync, writeFileSync, existsSync, mkdirSync, chmodSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const CASE_DIR = 'report-data';
const API_DIR = 'report-data-api';
const OUT_PDF = 'report/automation-report.pdf';

const ENV_URLS = {
  Staging: 'https://franchise-registry-frontend-stg.blackfield-dd5d0893.eastus.azurecontainerapps.io/',
  Production: 'https://franchiseregistry.com/',
};

/** Split "Staging · Desktop Chrome" into environment and browser/device. */
function parseTarget(target = '') {
  const parts = String(target).split(' · ');
  if (parts.length >= 2 && ENV_URLS[parts[0]]) {
    return { env: parts[0], browser: parts.slice(1).join(' · ') };
  }
  return { env: '', browser: String(target || '').trim() };
}

function escapeHtml(s) {
  return String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

/** Playwright assertion text includes ANSI color codes. Drop them before printing. */
function readable(s) {
  return String(s ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\[[0-9;]*m/g, '')
    .replace(/\r/g, '')
    .trim();
}

function clip(s, max = 700) {
  const text = readable(s);
  if (text.length <= max) return text;
  return `${text.slice(0, max).trimEnd()}…`;
}

/**
 * HTML is saved under report/, so a screenshot path like screenshots/a.png
 * is referenced relatively. Inlining every screenshot as base64 makes one
 * document large enough that Chromium's print drops the pages.
 */
function imgTag(filePath) {
  if (!filePath || !existsSync(filePath)) return '<div class="missing">[screenshot not found]</div>';
  const rel = String(filePath).replace(/\\/g, '/');
  const src = rel.startsWith('screenshots/') ? `../${rel}` : rel;
  return `<img src="${escapeHtml(src)}"/>`;
}

export function readJsonDir(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(`${dir}/${f}`, 'utf-8')));
}

const LOGO_PATH = 'assets/franchise-registry-logo.webp';
const REPORT_VERSION_FILE = 'report-data/report-version.txt';

function logoTag() {
  if (!existsSync(LOGO_PATH)) return '<div class="cover-logo-text">Franchise Registry</div>';
  const data = readFileSync(LOGO_PATH).toString('base64');
  return `<img class="cover-logo" alt="Franchise Registry" src="data:image/webp;base64,${data}"/>`;
}

/** Version asked by the test runner, or the one saved with the last run. */
function reportVersion() {
  const fromEnv = (process.env.REPORT_VERSION || '').trim();
  if (fromEnv) return fromEnv;
  if (existsSync(REPORT_VERSION_FILE)) return readFileSync(REPORT_VERSION_FILE, 'utf-8').trim() || '1.0';
  return '1.0';
}

/** "https://api.example.com/notifications/unread-count" becomes "/notifications/unread-count". */
function endpointPath(url) {
  try {
    return new URL(url).pathname;
  } catch {
    return String(url || '');
  }
}

function statusPill(status) {
  const cls = status >= 200 && status < 300 ? 'ok' : status >= 300 && status < 400 ? 'warn' : 'err';
  return `<span class="pill ${cls}">${status}</span>`;
}

// Short human meaning for the HTTP status codes we expect to see.
const STATUS_MEANINGS = {
  200: 'OK — request succeeded',
  201: 'Created',
  204: 'No Content — succeeded, no body',
  206: 'Partial Content',
  301: 'Moved Permanently',
  302: 'Found — redirect',
  303: 'See Other — redirect after POST',
  304: 'Not Modified — cached',
  307: 'Temporary Redirect',
  308: 'Permanent Redirect',
  400: 'Bad Request',
  401: 'Unauthorized — not logged in',
  403: 'Forbidden — no access',
  404: 'Not Found',
  409: 'Conflict',
  422: 'Unprocessable Entity — validation failed',
  429: 'Too Many Requests — rate limited',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
};

function statusMeaning(status) {
  if (STATUS_MEANINGS[status]) return STATUS_MEANINGS[status];
  if (status >= 200 && status < 300) return 'Success';
  if (status >= 300 && status < 400) return 'Redirect';
  if (status >= 400 && status < 500) return 'Client error';
  if (status >= 500) return 'Server error';
  return 'Informational';
}

function uniqueInOrder(values) {
  const seen = new Set();
  const result = [];
  for (const value of values) {
    if (!value || seen.has(value)) continue;
    seen.add(value);
    result.push(value);
  }
  return result;
}

/** Page after the cover: which environments and browsers this run covered. */
function buildRunDetails(caseEntries, apiEntries) {
  const targets = [...caseEntries, ...apiEntries].map((entry) => parseTarget(entry.target));
  const envs = uniqueInOrder(targets.map((target) => target.env));
  const browsers = uniqueInOrder(targets.map((target) => target.browser));

  const envRows = (envs.length ? envs : ['']).map((env) => {
    const label = env || 'Environment from the test run';
    const url = ENV_URLS[env] || '';
    return `<tr><td>${escapeHtml(label)}</td><td>${url ? escapeHtml(url) : '—'}</td></tr>`;
  });

  const browserItems = (browsers.length ? browsers : ['Desktop Chrome'])
    .map((browser) => `<li>${escapeHtml(browser)}</li>`)
    .join('');

  const byCombo = new Map();
  for (const entry of caseEntries) {
    const parsed = parseTarget(entry.target);
    const key = `${parsed.env}|${parsed.browser}`;
    if (!byCombo.has(key)) {
      byCombo.set(key, { env: parsed.env || '—', browser: parsed.browser || 'Desktop Chrome', passed: 0, failed: 0 });
    }
    const row = byCombo.get(key);
    if (entry.status === 'passed') row.passed += 1;
    else row.failed += 1;
  }
  const comboRows = [...byCombo.values()]
    .sort((a, b) => a.env.localeCompare(b.env) || a.browser.localeCompare(b.browser))
    .map(
      (row) => `<tr>
        <td>${escapeHtml(row.env)}</td>
        <td>${escapeHtml(row.browser)}</td>
        <td class="pass">${row.passed}</td>
        <td class="fail">${row.failed}</td>
      </tr>`
    )
    .join('');

  return `<section class="details" id="details">
    <div class="section-tag">RUN DETAILS</div>
    <h2 class="section-title">Environments and browsers</h2>
    <p class="section-desc">This run used the environments and browsers below. Each results page is labeled with the browser or device that produced its screenshot.</p>
    <h3 class="group">Environments</h3>
    <table class="api">
      <thead><tr><th>Environment</th><th>URL</th></tr></thead>
      <tbody>${envRows}</tbody>
    </table>
    <h3 class="group">Browsers and devices</h3>
    <ul class="browser-list">${browserItems}</ul>
    ${
      comboRows
        ? `<h3 class="group">Coverage</h3>
      <table class="api">
        <thead><tr><th>Environment</th><th>Browser / device</th><th>Passed</th><th>Failed</th></tr></thead>
        <tbody>${comboRows}</tbody>
      </table>`
        : ''
    }
  </section>`;
}

function runBanner(target, role) {
  const parsed = parseTarget(target);
  const browser = parsed.browser || 'Desktop Chrome';
  const env = parsed.env ? `${parsed.env} · ` : '';
  return `<div class="run-banner">
    <span><span class="banner-kicker">BROWSER / DEVICE</span>${escapeHtml(`${env}${browser}`)}</span>
    ${role ? `<span class="banner-role">${escapeHtml(role)}</span>` : ''}
  </div>`;
}

const ENV_ORDER = ['Staging', 'Production', ''];
const DEVICE_ORDER = ['Desktop Chrome', 'Desktop Edge', 'Desktop Firefox', 'Desktop Safari', 'iPhone 14', 'Pixel 7'];

function rank(list, value) {
  const i = list.indexOf(value);
  return i === -1 ? list.length : i;
}

/**
 * Group runs by functionality: one group per role and test case, holding that
 * case's run on every environment and device. Each group gets one TC id, and
 * the runs inside it are ordered by environment, then device.
 */
function groupByFunctionality(caseEntries) {
  const groups = new Map();
  for (const c of caseEntries) {
    const key = `${c.label}||${c.title || c.name || ''}`;
    if (!groups.has(key)) groups.set(key, { role: c.label, title: c.title || c.name || '', order: c.order, runs: [] });
    const group = groups.get(key);
    group.order = Math.min(group.order, c.order);
    group.runs.push(c);
  }
  const ordered = [...groups.values()].sort(
    (a, b) => a.role.localeCompare(b.role) || a.order - b.order || a.title.localeCompare(b.title)
  );
  ordered.forEach((group, i) => {
    group.tcId = `TC-${String(i + 1).padStart(3, '0')}`;
    group.anchor = `tc-${i + 1}`;
    group.runs.sort((a, b) => {
      const ta = parseTarget(a.target);
      const tb = parseTarget(b.target);
      return (
        rank(ENV_ORDER, ta.env) - rank(ENV_ORDER, tb.env) ||
        rank(DEVICE_ORDER, ta.browser || 'Desktop Chrome') - rank(DEVICE_ORDER, tb.browser || 'Desktop Chrome')
      );
    });
    for (const run of group.runs) run.tcId = group.tcId;
  });
  return ordered;
}

function roleAnchor(role) {
  return `role-${role.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
}

/** Table of contents. Page numbers come from a first rendering pass; links work in any PDF viewer. */
function buildIndex(groups, hasApi, pages) {
  const pageOf = (anchor) => `<span class="idx-page">${pages[anchor] ?? ''}</span>`;
  const line = (anchor, label, cls = '') =>
    `<a class="idx-line ${cls}" href="#${anchor}"><span class="idx-label">${label}</span><span class="idx-dots"></span>${pageOf(anchor)}</a>`;

  let rows = line('details', 'Environments and browsers', 'idx-top');
  rows += line('summary', 'Test summary', 'idx-top');
  if (groups.length) rows += line('results', 'Test case results', 'idx-top');

  let currentRole = '';
  for (const group of groups) {
    if (group.role !== currentRole) {
      currentRole = group.role;
      rows += line(roleAnchor(group.role), escapeHtml(group.role), 'idx-role');
    }
    const failed = group.runs.filter((r) => r.status !== 'passed').length;
    const status = failed
      ? `<span class="idx-fail">${failed} of ${group.runs.length} failed</span>`
      : `<span class="idx-pass">${group.runs.length} passed</span>`;
    rows += line(
      group.anchor,
      `<strong>${group.tcId}</strong> ${escapeHtml(group.title)} ${status}`,
      'idx-case'
    );
  }
  if (hasApi) rows += line('api', 'API verification', 'idx-top idx-end');

  return `<section class="index-page" id="index">
    <div class="section-tag">INDEX</div>
    <h2 class="section-title">Contents</h2>
    <p class="section-desc">Each test case lists its screenshots from every environment and device together. Select a line to jump to it.</p>
    <div class="idx">${rows}</div>
  </section>`;
}

function percent(part, whole) {
  return whole ? Math.round((part / whole) * 100) : 0;
}

/** Passed/failed counts per key, in first-seen order. */
function tally(caseEntries, keyOf) {
  const rows = new Map();
  for (const c of caseEntries) {
    const key = keyOf(c);
    if (!rows.has(key)) rows.set(key, { key, passed: 0, failed: 0 });
    rows.get(key)[c.status === 'passed' ? 'passed' : 'failed'] += 1;
  }
  return [...rows.values()];
}

function tallyTable(title, heading, rows) {
  if (rows.length === 0) return '';
  const body = rows
    .map((r) => {
      const total = r.passed + r.failed;
      const rate = percent(r.passed, total);
      return `<tr>
        <td>${escapeHtml(r.key)}</td>
        <td>${total}</td>
        <td class="pass">${r.passed}</td>
        <td class="fail">${r.failed}</td>
        <td><div class="bar"><span style="width:${rate}%"></span></div><span class="rate">${rate}%</span></td>
      </tr>`;
    })
    .join('');
  return `<h3 class="group">${escapeHtml(title)}</h3>
    <table class="api summary-table">
      <thead><tr><th>${escapeHtml(heading)}</th><th>Total</th><th>Passed</th><th>Failed</th><th>Pass rate</th></tr></thead>
      <tbody>${body}</tbody>
    </table>`;
}

/** Page after the run details: headline numbers, breakdowns, every failed case, and API health. */
function buildSummary(caseEntries, apiEntries) {
  const total = caseEntries.length;
  const passed = caseEntries.filter((c) => c.status === 'passed').length;
  const failed = total - passed;
  const rate = percent(passed, total);
  const verdict = failed === 0 ? 'All test cases passed' : `${failed} test case${failed === 1 ? '' : 's'} need attention`;

  const calls = apiEntries.flatMap((e) => e.calls || []);
  const okCalls = calls.filter((c) => c.status >= 200 && c.status < 400).length;
  const errorCalls = calls.length - okCalls;
  const timed = calls.filter((c) => typeof c.ms === 'number');
  const avgMs = timed.length ? Math.round(timed.reduce((n, c) => n + c.ms, 0) / timed.length) : null;
  const slowest = timed.length ? Math.max(...timed.map((c) => c.ms)) : null;

  const failedRows = caseEntries
    .filter((c) => c.status !== 'passed')
    .sort((a, b) => a.tcId.localeCompare(b.tcId))
    .map(
      (c) => `<tr>
        <td class="nowrap"><strong>${escapeHtml(c.tcId)}</strong></td>
        <td>${escapeHtml(c.label)}</td>
        <td>${escapeHtml(c.target || 'Desktop Chrome')}</td>
        <td>${escapeHtml(c.title || '')}</td>
        <td class="reason">${escapeHtml(clip(c.actual || c.error, 160))}</td>
      </tr>`
    )
    .join('');

  return `<section class="summary-page" id="summary">
    <div class="section-tag">TEST SUMMARY</div>
    <h2 class="section-title">Results at a glance</h2>
    <div class="verdict ${failed === 0 ? 'ok' : 'bad'}">${escapeHtml(verdict)}</div>
    <div class="kpis">
      <div class="kpi"><div class="n">${total}</div><div class="l">Test cases</div></div>
      <div class="kpi ok"><div class="n">${passed}</div><div class="l">Passed</div></div>
      <div class="kpi bad"><div class="n">${failed}</div><div class="l">Failed</div></div>
      <div class="kpi"><div class="n">${rate}%</div><div class="l">Pass rate</div></div>
      <div class="kpi"><div class="n">${calls.length}</div><div class="l">API calls</div></div>
      <div class="kpi ${errorCalls ? 'bad' : 'ok'}"><div class="n">${errorCalls}</div><div class="l">API errors</div></div>
    </div>
    ${tallyTable('By user role', 'Role', tally(caseEntries, (c) => c.label))}
    ${tallyTable('By environment', 'Environment', tally(caseEntries, (c) => parseTarget(c.target).env || '—'))}
    ${tallyTable('By browser / device', 'Browser / device', tally(caseEntries, (c) => parseTarget(c.target).browser || 'Desktop Chrome'))}
    <h3 class="group">API health</h3>
    <table class="api">
      <tbody>
        <tr><td>Calls captured</td><td>${calls.length}</td></tr>
        <tr><td>Successful (2xx / 3xx)</td><td class="pass">${okCalls}</td></tr>
        <tr><td>Errors (4xx / 5xx)</td><td class="${errorCalls ? 'fail' : 'pass'}">${errorCalls}</td></tr>
        <tr><td>Average response time</td><td>${avgMs == null ? '—' : `${avgMs} ms`}</td></tr>
        <tr><td>Slowest response</td><td>${slowest == null ? '—' : `${slowest} ms`}</td></tr>
      </tbody>
    </table>
    <h3 class="group">Failed test cases</h3>
    ${
      failedRows
        ? `<table class="api failed-table">
        <thead><tr><th>TC</th><th>Role</th><th>Environment · device</th><th>Test case</th><th>Reason</th></tr></thead>
        <tbody>${failedRows}</tbody>
      </table>`
        : '<p class="section-desc">None. Every test case passed.</p>'
    }
  </section>`;
}

/** Heading at the top of a functionality: TC id, title, and the result on each environment and device. */
function functionalityHeader(group) {
  const chips = group.runs
    .map((r) => {
      const t = parseTarget(r.target);
      const where = `${t.env ? `${t.env} · ` : ''}${t.browser || 'Desktop Chrome'}`;
      return `<span class="chip ${r.status}">${r.status === 'passed' ? '✓' : '✗'} ${escapeHtml(where)}</span>`;
    })
    .join('');
  return `<div class="func-head">
    <div class="func-kicker">${escapeHtml(group.role)} · ${group.tcId}</div>
    <div class="func-title">${escapeHtml(group.title)}</div>
    <div class="chips">${chips}</div>
  </div>`;
}

// ---- SECTION 2: Test Case Results ------------------------------------------
function buildCasesSection(caseEntries, groups) {
  if (caseEntries.length === 0) return '';

  const total = caseEntries.length;
  const passed = caseEntries.filter((e) => e.status === 'passed').length;
  const failed = total - passed;

  let html = '';

  // Each run starts a new page so the device banner is the top of that screenshot page.
  let opened = false;
  let currentRole = '';
  for (const group of groups) {
    group.runs.forEach((c, runIndex) => {
      const id = c.tcId;
      const actual = clip(c.status === 'passed' ? c.actual : c.actual || c.error);
      const intro = opened
        ? ''
        : `<div id="results" class="case-intro"><div class="section-tag">SECTION 1</div>
          <h2 class="section-title">Test Case Results</h2>
          <div class="summary">Total ${total}
            &nbsp;&middot;&nbsp; <span class="pass">Passed ${passed}</span>
            &nbsp;&middot;&nbsp; <span class="fail">Failed ${failed}</span>
          </div></div>`;
      opened = true;
      const firstOfRole = group.role !== currentRole;
      currentRole = group.role;
      const anchors =
        runIndex === 0
          ? `${firstOfRole ? `<div id="${roleAnchor(group.role)}"></div>` : ''}<div id="${group.anchor}"></div>`
          : '';
      html += `<div class="case">
        ${runBanner(c.target, c.label)}
        ${anchors}
        ${intro}
        ${runIndex === 0 ? functionalityHeader(group) : ''}
        <div class="case-head">
          <div class="tc-id">${id}</div>
          <div class="case-body">
            <div class="case-title-row">
              <span class="title">${escapeHtml(c.title || c.name || '')}</span>
              <span class="badge ${c.status}">${c.status.toUpperCase()}</span>
            </div>
            <div class="results">
              <div class="res">
                <div class="res-label">EXPECTED RESULT</div>
                <div class="res-text">${escapeHtml(clip(c.expected || '—', 400))}</div>
              </div>
              <div class="res">
                <div class="res-label">ACTUAL RESULT</div>
                <div class="res-text ${c.status === 'failed' ? 'res-fail' : ''}">${escapeHtml(actual || '—')}</div>
              </div>
            </div>
          </div>
        </div>
        ${c.browser ? `<div class="browser-line"><strong>${escapeHtml(c.browser.split(' ')[0])}</strong> ${escapeHtml(c.browser.split(' ').slice(1).join(' '))}</div>` : ''}
        <div class="shot">${imgTag(c.screenshot)}</div>
      </div>`;
    });
  }
  return html;
}

// ---- SECTION 2: API Verification -------------------------------------------
function buildApiSection(apiEntries) {
  if (apiEntries.length === 0) return '';

  apiEntries.sort(
    (a, b) => (a.target || '').localeCompare(b.target || '') || a.label.localeCompare(b.label)
  );

  const allCalls = apiEntries.flatMap((e) => e.calls || []);
  const totalCalls = allCalls.length;

  // Legend: every distinct status seen, with its meaning.
  const statuses = [...new Set(allCalls.map((c) => c.status))].sort((a, b) => a - b);
  const legend = statuses
    .map((s) => `<span class="legend-item">${statusPill(s)} ${escapeHtml(statusMeaning(s))}</span>`)
    .join('');

  let html = '';

  apiEntries.forEach((entry, i) => {
    const calls = entry.calls || [];
    html += `<section class="api-block"${i === 0 ? ' id="api"' : ''}>
      ${runBanner(entry.target, entry.label)}
      <div class="section-tag">SECTION 2</div>
      <h2 class="section-title">API Verification</h2>
      <p class="section-desc">Fetch/XHR API responses observed while logging in and loading the
        captured pages. Only the path of each URL is shown.</p>
      <div class="legend-title">Status codes</div>
      <div class="legend">${legend}</div>
      <div class="summary">${totalCalls} calls captured across ${apiEntries.length} runs
        &nbsp;&middot;&nbsp; ${calls.length} on this browser</div>
      <h3 class="group">${escapeHtml(entry.label)} <span class="count">(${calls.length} calls)</span></h3>`;
    if (calls.length === 0) {
      html += `<p class="section-desc">No API calls captured.</p></section>`;
      return;
    }
    html += `<table class="api">
      <thead><tr>
        <th>Browser</th><th>Method</th><th>Status</th><th>Response Time</th><th>Endpoint</th>
      </tr></thead><tbody>`;
    for (const c of calls) {
      html += `<tr>
        <td>${escapeHtml(c.browser)}</td>
        <td>${escapeHtml(c.method)}</td>
        <td>${statusPill(c.status)}</td>
        <td>${c.ms == null ? '&mdash;' : `${c.ms} ms`}</td>
        <td class="endpoint">${escapeHtml(endpointPath(c.endpoint))}</td>
      </tr>`;
    }
    html += `</tbody></table></section>`;
  });
  return html;
}

/**
 * Build the full report HTML. Exported so it can be previewed/screenshotted
 * without producing a PDF. `pages` maps index anchors to page numbers.
 */
export function buildReportHtml(caseEntries, apiEntries, pages = {}) {
  const now = new Date();
  const dateStr = now.toLocaleDateString(undefined, {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  const timeStr = now.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  // Headline stats for the cover.
  const totalCases = caseEntries.length;
  const passedCases = caseEntries.filter((e) => e.status === 'passed').length;
  const passRate = totalCases ? Math.round((passedCases / totalCases) * 100) : 0;
  const totalApi = apiEntries.reduce((n, e) => n + (e.calls ? e.calls.length : 0), 0);
  const roleCount = new Set(caseEntries.map((e) => e.label)).size || apiEntries.length;

  const failedCases = totalCases - passedCases;
  const monthYear = `${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;

  const cover = `<section class="cover">
    <div class="cover-inner">
      ${logoTag()}
      <h1 class="cover-title">Automation Test Report</h1>
      <div class="cover-rule"></div>
      <div class="cover-stats">
        <div class="stat"><div class="n">${totalCases}</div><div class="l">Test Cases</div></div>
        <div class="stat ok"><div class="n">${passedCases}</div><div class="l">Passed</div></div>
        <div class="stat bad"><div class="n">${failedCases}</div><div class="l">Failed</div></div>
        <div class="stat"><div class="n">${passRate}%</div><div class="l">Pass Rate</div></div>
        <div class="stat"><div class="n">${totalApi}</div><div class="l">API Calls</div></div>
        <div class="stat"><div class="n">${roleCount}</div><div class="l">User Roles</div></div>
      </div>
      <div class="cover-date">${escapeHtml(dateStr)} · ${escapeHtml(timeStr)}</div>
      <div class="cover-for">Prepared for <strong>Franchise Registry</strong></div>
      <div class="cover-by">Prepared by <a href="https://punctuations.ai/">Punctuations</a></div>
      <div class="cover-version">Version ${escapeHtml(reportVersion())} &nbsp;·&nbsp; ${monthYear}</div>
    </div>
  </section>`;

  const groups = groupByFunctionality(caseEntries);
  const body = `${cover}
    ${buildRunDetails(caseEntries, apiEntries)}
    ${buildIndex(groups, apiEntries.length > 0, pages)}
    ${buildSummary(caseEntries, apiEntries)}
    ${buildCasesSection(caseEntries, groups)}
    ${buildApiSection(apiEntries)}`;

  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    body{font-family:Arial,Helvetica,sans-serif;color:#1a2b4a;margin:28px}
    h1{color:#0b3d91;margin:0 0 2px;font-size:22px}
    .generated{color:#6b7280;font-size:12px;margin-bottom:6px}
    /* Cover page */
    .cover{height:251mm;page-break-after:always;display:flex;align-items:center;justify-content:center;background:#fff}
    .cover-inner{text-align:center;width:100%}
    .cover-logo{display:block;width:340px;max-width:70%;margin:0 auto 56px}
    .cover-logo-text{font-size:30px;font-weight:bold;color:#3a45a8;margin-bottom:56px}
    .cover-title{color:#0f2a44;font-size:44px;margin:0;font-weight:bold;letter-spacing:.3px}
    .cover-rule{width:90px;height:3px;background:#c4661f;border-radius:2px;margin:22px auto 34px}
    .cover-stats{display:flex;gap:10px;justify-content:center;margin:0 auto 40px;max-width:640px}
    .stat{flex:1 1 0;border:1px solid #dde3ee;border-radius:10px;padding:12px 6px;background:#f7f9fc}
    .stat .n{font-size:22px;font-weight:bold;color:#0f2a44}
    .stat .l{font-size:9px;letter-spacing:1.2px;text-transform:uppercase;color:#8a93a6;margin-top:4px}
    .stat.ok .n{color:#1a7f37}
    .stat.bad .n{color:#c21807}
    .cover-date{color:#1d4f91;font-size:18px;margin-bottom:46px}
    .cover-for{color:#1a2b4a;font-size:16px;margin-bottom:8px}
    .cover-by{color:#394867;font-size:13px;margin-bottom:8px}
    .cover-by a{color:#394867;text-decoration:none}
    .cover-version{color:#394867;font-size:13px}
    .details{margin-bottom:8px}
    .summary-page{break-before:page;page-break-before:always}
    .index-page{break-before:page;page-break-before:always}
    .idx{font-size:11px}
    .idx-line{display:flex;align-items:baseline;gap:6px;color:#1a2b4a;text-decoration:none;padding:3px 0}
    .idx-label{flex:0 1 auto}
    .idx-dots{flex:1 1 auto;border-bottom:1px dotted #b8c1d1;margin:0 4px;transform:translateY(-3px)}
    .idx-page{flex:0 0 auto;min-width:24px;text-align:right;font-weight:bold;color:#0b3d91}
    .idx-top{font-size:13px;font-weight:bold;padding:6px 0;color:#0b3d91}
    .idx-role{font-size:12px;font-weight:bold;margin-top:10px;padding:5px 0;border-bottom:2px solid #0b3d91}
    .idx-case{padding-left:14px}
    .idx-end{margin-top:10px}
    .idx-case strong{color:#1d4ed8;margin-right:4px}
    .idx-pass{color:#1a7f37;font-size:10px;margin-left:6px}
    .idx-fail{color:#c21807;font-size:10px;font-weight:bold;margin-left:6px}
    .case-intro{padding:16px 16px 6px;border-bottom:1px solid #dde3ee}
    .case-intro .section-tag{margin-top:0}
    .case-intro .summary{margin:0 0 6px}
    .func-head{padding:14px 16px 10px;border-bottom:1px solid #dde3ee}
    .func-kicker{font-size:10px;letter-spacing:1.2px;color:#8a93a6;font-weight:bold;text-transform:uppercase}
    .func-title{font-size:17px;font-weight:bold;color:#1a2b4a;margin:3px 0 8px}
    .chips{display:flex;flex-wrap:wrap;gap:5px}
    .chip{font-size:10px;padding:3px 8px;border-radius:10px;font-weight:bold}
    .chip.passed{background:#d9f7e4;color:#1a7f37}
    .chip.failed{background:#fde2e1;color:#c21807}
    .verdict{display:inline-block;font-weight:bold;font-size:13px;padding:6px 14px;border-radius:14px;margin:4px 0 14px}
    .verdict.ok{background:#d9f7e4;color:#1a7f37}
    .verdict.bad{background:#fde2e1;color:#c21807}
    .kpis{display:flex;gap:10px;margin:0 0 6px}
    .kpi{flex:1 1 0;border:1px solid #dde3ee;border-radius:10px;padding:10px 8px;text-align:center;background:#f4f7fc}
    .kpi .n{font-size:20px;font-weight:bold;color:#1a2b4a}
    .kpi .l{font-size:9px;letter-spacing:1px;text-transform:uppercase;color:#8a93a6;margin-top:3px}
    .kpi.ok .n{color:#1a7f37}
    .kpi.bad .n{color:#c21807}
    table.summary-table td,table.failed-table td{padding:6px 10px}
    .bar{display:inline-block;width:90px;height:7px;background:#fde2e1;border-radius:4px;overflow:hidden;vertical-align:middle;margin-right:8px}
    .bar span{display:block;height:100%;background:#1a7f37}
    .rate{font-size:11px;color:#394867}
    td.nowrap{white-space:nowrap}
    td.reason{color:#c21807;font-size:10px;word-break:break-word}
    .browser-list{margin:0 0 16px;padding-left:18px;color:#394867;font-size:13px}
    .browser-list li{margin:4px 0}
    .run-banner{display:flex;justify-content:space-between;align-items:center;gap:12px;
      background:#0b3d91;color:#fff;padding:10px 16px;font-size:14px;font-weight:bold}
    .banner-kicker{display:block;font-size:9px;letter-spacing:1.2px;color:#cfe0ff;font-weight:bold;margin-bottom:2px}
    .banner-role{font-size:12px;font-weight:normal;color:#dbe7ff}
    .api-block{break-before:page;page-break-before:always}
    .case{break-before:page;page-break-before:always}
    .summary{color:#555;margin:0 0 14px;font-size:12px}
    .pass{color:#1a7f37;font-weight:bold}
    .fail{color:#c21807;font-weight:bold}
    .section-tag{color:#8a93a6;font-size:11px;letter-spacing:2px;font-weight:bold;margin-top:26px}
    .section-title{color:#1a2b4a;font-size:23px;margin:2px 0 6px}
    .section-desc{color:#6b7280;font-size:12px;margin:0 0 12px;max-width:820px}
    .section-break{page-break-before:always}
    h3.group{margin:18px 0 10px;border-bottom:2px solid #0b3d91;padding-bottom:4px;color:#0b3d91;font-size:15px}
    h3.group .count{color:#8a93a6;font-weight:normal;font-size:12px}
    /* Status-code legend */
    .legend-title{font-size:11px;font-weight:bold;color:#394867;margin:4px 0 6px;letter-spacing:.3px}
    .legend{display:flex;flex-wrap:wrap;gap:8px 16px;margin:0 0 12px}
    .legend-item{font-size:11px;color:#394867;display:inline-flex;align-items:center;gap:6px}
    /* A card taller than the page used to be dropped entirely (blank page). Let it split. */
    .case{margin:0 0 26px;border:1px solid #dde3ee;border-radius:8px}
    .case-head{display:flex;align-items:flex-start;gap:14px;padding:14px 16px;background:#f4f7fc}
    .tc-id{flex:0 0 auto;background:#1d4ed8;color:#fff;font-weight:bold;font-size:12px;letter-spacing:.5px;padding:8px 14px;border-radius:8px;min-width:64px;text-align:center}
    .case-body{flex:1 1 auto;min-width:0}
    .case-title-row{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:10px}
    .title{font-weight:bold;font-size:14px;color:#111827}
    .badge{font-size:10px;font-weight:bold;padding:3px 10px;border-radius:12px;color:#fff;letter-spacing:.5px;white-space:nowrap}
    .badge.passed{background:#1a7f37}
    .badge.failed{background:#c21807}
    .results{display:flex;gap:28px}
    .res{flex:1 1 0;min-width:0}
    .res-label{font-size:10px;font-weight:bold;color:#8a93a6;letter-spacing:.8px;margin-bottom:3px}
    .res-text{font-size:12px;color:#394867;line-height:1.45}
    .res-text.res-fail{color:#c21807;white-space:pre-wrap}
    .browser-line{padding:8px 16px;font-size:11px;color:#6b7280;border-top:1px solid #eef1f5;background:#fff}
    .browser-line strong{color:#394867}
    .shot{padding:12px 16px 16px;display:flex;justify-content:center;align-items:flex-start;background:#fff}
    .shot img{display:block;width:auto;max-width:100%;max-height:420px;border:1px solid #e3e8f0}
    .missing{padding:18px;color:#888;font-style:italic;font-size:12px}
    /* API Verification table (styled like the reference). */
    table.api{width:100%;border-collapse:collapse;font-size:11px;margin:0 0 12px}
    table.api th{text-align:left;background:#eef1fb;color:#394867;padding:8px 10px;border-bottom:1px solid #dde3ee}
    table.api td{padding:8px 10px;border-bottom:1px solid #eef1f5;vertical-align:top}
    table.api td.endpoint{font-family:'Courier New',monospace;color:#394867;word-break:break-all}
    .pill{display:inline-block;min-width:30px;text-align:center;font-weight:bold;font-size:11px;padding:3px 10px;border-radius:12px}
    .pill.ok{background:#d9f7e4;color:#1a7f37}
    .pill.warn{background:#fff3d6;color:#9a6700}
    .pill.err{background:#fde2e1;color:#c21807}
  </style></head><body>${body}</body></html>`;

  return html;
}

const FOOTER_TEMPLATE = `<div style="width:100%;font-size:9px;color:#6b7280;
  padding:0 10mm;display:flex;justify-content:space-between;align-items:center;
  font-family:Arial,Helvetica,sans-serif;">
  <span><a href="https://punctuations.ai/" style="color:#6b7280;text-decoration:none;">https://punctuations.ai/</a></span>
  <span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span>
</div>`;

async function renderPdf(page, htmlPath, html) {
  writeFileSync(htmlPath, html);
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load' });
  await page.evaluate(async () => {
    await Promise.all(
      [...globalThis.document.images].map(
        (img) =>
          img.complete ||
          new Promise((done) => {
            img.addEventListener('load', done, { once: true });
            img.addEventListener('error', done, { once: true });
          })
      )
    );
  });
  return page.pdf({
    format: 'A4',
    printBackground: true,
    displayHeaderFooter: true,
    headerTemplate: '<div></div>',
    footerTemplate: FOOTER_TEMPLATE,
    margin: { top: '12mm', bottom: '16mm', left: '10mm', right: '10mm' },
  });
}

/**
 * Map each internal link target (an element id) to its 1-based page number.
 * Chromium writes link targets as named destinations that point at a page
 * object; the page tree gives that object's position.
 */
function namedDestinationPages(pdf) {
  const text = pdf.toString('latin1');
  const objects = new Map();
  for (const m of text.matchAll(/(\d+) 0 obj\s*([\s\S]*?)endobj/g)) objects.set(m[1], m[2]);

  const root = text.match(/\/Root (\d+) 0 R/)?.[1];
  const pagesRoot = objects.get(root)?.match(/\/Pages (\d+) 0 R/)?.[1];
  const order = [];
  const walk = (id) => {
    const obj = objects.get(id) || '';
    const kids = obj.match(/\/Kids\s*\[([^\]]*)\]/);
    if (!kids) {
      order.push(id);
      return;
    }
    for (const k of kids[1].matchAll(/(\d+) 0 R/g)) walk(k[1]);
  };
  if (pagesRoot) walk(pagesRoot);
  const pageNumber = new Map(order.map((id, i) => [id, i + 1]));

  const pages = {};
  for (const m of text.matchAll(/\/([A-Za-z0-9_#-]+)\s*\[\s*(\d+) 0 R\s*\/XYZ/g)) {
    const n = pageNumber.get(m[2]);
    if (n) pages[m[1].replace(/#([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))] = n;
  }
  for (const m of text.matchAll(/\((.*?)\)\s*\[\s*(\d+) 0 R\s*\/XYZ/g)) {
    const n = pageNumber.get(m[2]);
    if (n) pages[m[1]] = n;
  }
  return pages;
}

/**
 * Build a single PDF with two sections:
 *   SECTION 1 — API Verification (every fetch/XHR call per user)
 *   SECTION 2 — Test Case Results (named cases + screenshots + pass/fail)
 *
 * @returns {Promise<string|null>} the PDF path, or null if there was nothing to report.
 */
export async function generatePdfReport() {
  const caseEntries = readJsonDir(CASE_DIR);
  const apiEntries = readJsonDir(API_DIR);

  if (caseEntries.length === 0 && apiEntries.length === 0) {
    console.log('[pdf-report] nothing to report (no report-data/ or report-data-api/)');
    return null;
  }

  mkdirSync('report', { recursive: true });
  const htmlPath = resolve('report/automation-report.html');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    // First pass finds which page each index entry lands on; the second prints those numbers.
    const firstPass = await renderPdf(page, htmlPath, buildReportHtml(caseEntries, apiEntries));
    const pages = namedDestinationPages(firstPass);
    const pdf = await renderPdf(page, htmlPath, buildReportHtml(caseEntries, apiEntries, pages));
    // Read-only so an editor tab with auto-save cannot re-save the PDF as text (which blanks every page).
    if (existsSync(OUT_PDF)) chmodSync(OUT_PDF, 0o644);
    writeFileSync(OUT_PDF, pdf);
    chmodSync(OUT_PDF, 0o444);
  } finally {
    await browser.close();
  }

  const written = readFileSync(OUT_PDF);
  const streamAt = written.indexOf(Buffer.from('stream\n'));
  const cmf = streamAt >= 0 ? written[streamAt + 7] : 0;
  const flg = streamAt >= 0 ? written[streamAt + 8] : 0;
  const zlibOk = cmf === 0x78 && (cmf * 256 + flg) % 31 === 0;
  if (!zlibOk) {
    throw new Error(`${OUT_PDF} was not saved as a binary PDF, so it would open blank`);
  }

  const caseCount = caseEntries.length;
  const apiCount = apiEntries.reduce((n, e) => n + (e.calls ? e.calls.length : 0), 0);
  console.log(`[pdf-report] wrote ${OUT_PDF} (${caseCount} cases, ${apiCount} API calls)`);
  return OUT_PDF;
}

// Allow running standalone: `node scripts/generate-pdf-report.mjs`
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  generatePdfReport();
}
