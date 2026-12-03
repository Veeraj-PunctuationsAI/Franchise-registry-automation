import { readdirSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const CASE_DIR = 'report-data';
const API_DIR = 'report-data-api';
const OUT_PDF = 'report/automation-report.pdf';

function escapeHtml(s) {
  return String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

function imgTag(path) {
  try {
    const b = readFileSync(path);
    return `<img src="data:image/png;base64,${b.toString('base64')}"/>`;
  } catch {
    return '<div class="missing">[screenshot not found]</div>';
  }
}

export function readJsonDir(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(`${dir}/${f}`, 'utf-8')));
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

// ---- SECTION 1: Test Case Results ------------------------------------------
function buildCasesSection(caseEntries) {
  if (caseEntries.length === 0) return '';

  caseEntries.sort(
    (a, b) =>
      a.label.localeCompare(b.label) ||
      (a.target || '').localeCompare(b.target || '') ||
      a.order - b.order
  );

  const groups = {};
  for (const e of caseEntries) {
    const key = e.target ? `${e.label} · ${e.target}` : e.label;
    if (!groups[key]) groups[key] = [];
    groups[key].push(e);
  }

  const total = caseEntries.length;
  const passed = caseEntries.filter((e) => e.status === 'passed').length;
  const failed = total - passed;

  let html = `<div class="section-break"></div>
    <div class="section-tag">SECTION 2</div>
    <h2 class="section-title">Test Case Results</h2>
    <div class="summary">Total ${total}
      &nbsp;&middot;&nbsp; <span class="pass">Passed ${passed}</span>
      &nbsp;&middot;&nbsp; <span class="fail">Failed ${failed}</span>
    </div>`;

  // Continuous TC ids across the whole report (TC-001, TC-002, ...).
  let tc = 0;
  for (const [label, cases] of Object.entries(groups)) {
    html += `<h3 class="group">${escapeHtml(label)}</h3>`;
    for (const c of cases) {
      tc += 1;
      const id = `TC-${String(tc).padStart(3, '0')}`;
      const actual = c.status === 'passed' ? c.actual : c.actual || c.error;
      html += `<div class="case">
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
                <div class="res-text">${escapeHtml(c.expected || '—')}</div>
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
    }
  }
  return html;
}

// ---- SECTION 2: API Verification -------------------------------------------
function buildApiSection(apiEntries) {
  if (apiEntries.length === 0) return '';

  apiEntries.sort((a, b) => a.label.localeCompare(b.label));

  const allCalls = apiEntries.flatMap((e) => e.calls || []);
  const totalCalls = allCalls.length;

  // Legend: every distinct status seen, with its meaning.
  const statuses = [...new Set(allCalls.map((c) => c.status))].sort((a, b) => a - b);
  const legend = statuses
    .map((s) => `<span class="legend-item">${statusPill(s)} ${escapeHtml(statusMeaning(s))}</span>`)
    .join('');

  let html = `<div class="section-tag">SECTION 1</div>
    <h2 class="section-title">API Verification</h2>
    <p class="section-desc">The table lists fetch/XHR API responses observed while logging in and loading the
      captured pages. Query parameters are removed from URLs for safer client sharing.</p>
    <div class="legend-title">Status codes</div>
    <div class="legend">${legend}</div>
    <div class="summary">${totalCalls} calls captured across ${apiEntries.length} users</div>`;

  for (const entry of apiEntries) {
    const calls = entry.calls || [];
    const group = entry.target ? `${entry.label} · ${entry.target}` : entry.label;
    html += `<h3 class="group">${escapeHtml(group)} <span class="count">(${calls.length} calls)</span></h3>`;
    if (calls.length === 0) {
      html += `<p class="section-desc">No API calls captured.</p>`;
      continue;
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
        <td class="endpoint">${escapeHtml(c.endpoint)}</td>
      </tr>`;
    }
    html += `</tbody></table>`;
  }
  return html;
}

/**
 * Build the full report HTML (cover + both sections). Exported so it can be
 * previewed/screenshotted without producing a PDF.
 */
export function buildReportHtml(caseEntries, apiEntries) {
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

  const cover = `<section class="cover">
    <div class="cover-bg">
      <span class="blob b1"></span>
      <span class="blob b2"></span>
      <span class="blob b3"></span>
      <div class="cover-inner">
        <div class="cover-badge">FR</div>
        <div class="cover-kicker">AUTOMATION TEST REPORT</div>
        <h1 class="cover-title">Franchise Registry</h1>
        <div class="cover-sub">End-to-end QA automation across all user portals</div>
        <div class="cover-rule"></div>
        <div class="cover-stats">
          <div class="stat"><div class="n">${totalCases}</div><div class="l">Test Cases</div></div>
          <div class="stat"><div class="n">${passRate}%</div><div class="l">Passed</div></div>
          <div class="stat"><div class="n">${totalApi}</div><div class="l">API Calls</div></div>
          <div class="stat"><div class="n">${roleCount}</div><div class="l">User Roles</div></div>
        </div>
        <table class="cover-meta">
          <tr><td class="k">Report</td><td class="v">Franchise Registry</td></tr>
          <tr><td class="k">Date</td><td class="v">${escapeHtml(dateStr)}</td></tr>
          <tr><td class="k">Time</td><td class="v">${escapeHtml(timeStr)}</td></tr>
        </table>
        <div class="cover-foot">Prepared by <a href="https://punctuations.ai/">punctuations.ai</a></div>
      </div>
    </div>
  </section>`;

  const body = `${cover}
    ${buildApiSection(apiEntries)}
    ${buildCasesSection(caseEntries)}`;

  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    body{font-family:Arial,Helvetica,sans-serif;color:#1a2b4a;margin:28px}
    h1{color:#0b3d91;margin:0 0 2px;font-size:22px}
    .generated{color:#6b7280;font-size:12px;margin-bottom:6px}
    /* Cover page */
    .cover{height:251mm;page-break-after:always;position:relative}
    .cover-bg{position:absolute;inset:0;border-radius:16px;overflow:hidden;
      background:radial-gradient(circle at 78% 18%,#3b82f6 0%,rgba(59,130,246,0) 42%),
                 linear-gradient(135deg,#0a357f 0%,#1446b4 52%,#1d4ed8 100%);
      display:flex;align-items:center;justify-content:center}
    .blob{position:absolute;border-radius:50%;background:#fff}
    .b1{width:440px;height:440px;top:-150px;right:-120px;opacity:.10}
    .b2{width:320px;height:320px;bottom:-130px;left:-90px;opacity:.08}
    .b3{width:190px;height:190px;top:42%;left:10%;opacity:.06}
    .cover-inner{position:relative;text-align:center;color:#fff;padding:36px}
    .cover-badge{width:88px;height:88px;border-radius:22px;margin:0 auto 26px;
      background:rgba(255,255,255,.16);border:2px solid rgba(255,255,255,.4);
      display:flex;align-items:center;justify-content:center;font-size:36px;font-weight:bold;letter-spacing:1px}
    .cover-kicker{color:#cfe0ff;font-size:13px;font-weight:bold;letter-spacing:6px;margin-bottom:12px}
    .cover-title{color:#fff;font-size:54px;margin:0;letter-spacing:.5px}
    .cover-sub{color:#dbe7ff;font-size:15px;margin-top:12px}
    .cover-rule{width:120px;height:4px;background:rgba(255,255,255,.65);border-radius:2px;margin:26px auto 30px}
    .cover-stats{display:flex;gap:16px;justify-content:center;margin-bottom:34px}
    .stat{background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.28);
      border-radius:12px;padding:16px 22px;min-width:96px}
    .stat .n{font-size:28px;font-weight:bold;color:#fff}
    .stat .l{font-size:10px;letter-spacing:1.5px;text-transform:uppercase;color:#cfe0ff;margin-top:5px}
    .cover-meta{border-collapse:collapse;font-size:13px;margin:0 auto;
      background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.2);border-radius:12px;overflow:hidden}
    .cover-meta td{padding:9px 20px;border-bottom:1px solid rgba(255,255,255,.14)}
    .cover-meta tr:last-child td{border-bottom:none}
    .cover-meta td.k{color:#cfe0ff;font-weight:bold;text-transform:uppercase;letter-spacing:1px;font-size:10px;text-align:right}
    .cover-meta td.v{color:#fff;text-align:left;font-weight:bold}
    .cover-foot{margin-top:34px;color:#dbe7ff;font-size:12px}
    .cover-foot a{color:#fff;text-decoration:none;font-weight:bold}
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
    /* Test-case cards: keep the whole case (header + screenshot) together on ONE page. */
    .case{break-inside:avoid;page-break-inside:avoid;margin:0 0 26px;border:1px solid #dde3ee;border-radius:8px;overflow:hidden}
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
    .shot img{display:block;width:auto;max-width:100%;max-height:680px;border:1px solid #e3e8f0}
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

  const html = buildReportHtml(caseEntries, apiEntries);

  mkdirSync('report', { recursive: true });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    const footerTemplate = `<div style="width:100%;font-size:9px;color:#6b7280;
      padding:0 10mm;display:flex;justify-content:space-between;align-items:center;
      font-family:Arial,Helvetica,sans-serif;">
      <span><a href="https://punctuations.ai/" style="color:#6b7280;text-decoration:none;">https://punctuations.ai/</a></span>
      <span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span>
    </div>`;

    await page.pdf({
      path: OUT_PDF,
      format: 'A4',
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: '<div></div>',
      footerTemplate,
      margin: { top: '12mm', bottom: '16mm', left: '10mm', right: '10mm' },
    });
  } finally {
    await browser.close();
  }

  const caseCount = caseEntries.length;
  const apiCount = apiEntries.reduce((n, e) => n + (e.calls ? e.calls.length : 0), 0);
  console.log(`[pdf-report] wrote ${OUT_PDF} (${caseCount} cases, ${apiCount} API calls)`);
  return OUT_PDF;
}

// Allow running standalone: `node scripts/generate-pdf-report.mjs`
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  generatePdfReport();
}
