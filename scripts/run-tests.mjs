#!/usr/bin/env node
/**
 * Interactive test runner.
 *
 * Asks which environment and which browsers to run (each accepts ALL), then
 * the report version printed on the PDF cover. Every configured QA role is included.
 *
 * Usage:
 *   npm test                                              # prompts
 *   npm test -- --headed                                  # extra args go to Playwright
 *   TEST_ENV=staging TEST_BROWSERS=chrome,firefox REPORT_VERSION=1.2 npm test
 *   TEST_ENV=all TEST_BROWSERS=all REPORT_VERSION=1.2 npm test
 */
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { users } from '../config/users.js';
import { browserTargets, environmentTargets } from '../playwright.config.js';

/**
 * @param {string} question
 * @returns {Promise<string>}
 */
function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

/**
 * @param {string} raw
 * @param {Array<{id: string, label: string}>} options
 */
function resolveOptions(raw, options) {
  const value = (raw || '').trim();
  if (/^all$/i.test(value)) return options.slice();

  const tokens = value
    .replace(/[[\]]/g, '')
    .split(',')
    .map((token) => token.trim())
    .filter(Boolean);

  const selected = [];
  for (const token of tokens) {
    const lowered = token.toLowerCase();
    let match;
    if (/^\d+$/.test(token)) {
      match = options[Number(token) - 1];
    } else if (lowered === 'safari') {
      match = options.find((option) => option.id === 'webkit');
    } else {
      match = options.find(
        (option) => option.id === lowered || option.label.toLowerCase() === lowered
      );
    }
    if (match && !selected.includes(match)) selected.push(match);
  }
  return selected;
}

/**
 * @param {string} title
 * @param {Array<{id: string, label: string}>} options
 * @param {string} hint
 */
function printMenu(title, options, hint) {
  console.log(`\n=== ${title} ===\n`);
  options.forEach((option, index) => {
    console.log(`  ${index + 1}. ${option.label}`);
  });
  console.log('  ALL. Run all of the above\n');
  console.log(hint);
}

function projectName(envId, userKey, browserId) {
  const browserName = browserId === 'chrome' ? userKey : `${userKey}-${browserId}`;
  return `${envId}-${browserName}`;
}

async function choose(envName, current, title, options, hint, emptyMessage) {
  let raw = current;
  if (!raw) {
    printMenu(title, options, hint);
    raw = await ask('\nYour selection: ');
  }
  const selected = resolveOptions(raw, options);
  if (selected.length === 0) {
    console.error(`\n${emptyMessage}\n`);
    process.exit(1);
  }
  return selected;
}

async function main() {
  const environments = await choose(
    'TEST_ENV',
    process.env.TEST_ENV,
    'Franchise Registry — select environment',
    environmentTargets,
    'Enter 1, 2, or ALL.',
    'No valid environment selected. Exiting.'
  );
  const browsers = await choose(
    'TEST_BROWSERS',
    process.env.TEST_BROWSERS,
    'Franchise Registry — select browsers',
    browserTargets,
    'Enter one or more numbers (e.g. 1,3) or type ALL.',
    'No valid browsers selected. Exiting.'
  );
  let version = (process.env.REPORT_VERSION || '').trim();
  if (!version) {
    version = (await ask('\nReport version number (e.g. 1.0): ')).trim().replace(/^v/i, '') || '1.0';
  }

  const projectArgs = environments.flatMap((env) =>
    users.flatMap((user) =>
      browsers.flatMap((browser) => ['--project', projectName(env.id, user.key, browser.id)])
    )
  );
  const passThrough = process.argv.slice(2);
  const testEnv = environments.length === environmentTargets.length
    ? 'all'
    : environments.map((env) => env.id).join(',');

  console.log(
    `\nEnvironment: ${environments.map((env) => env.label).join(', ')}` +
      `\nBrowsers: ${browsers.map((browser) => browser.label).join(', ')}` +
      `\nReport version: ${version}\n`
  );

  const command = ['npx', 'playwright', 'test', ...projectArgs, ...passThrough].join(' ');
  const child = spawn(command, {
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, TEST_ENV: testEnv, REPORT_VERSION: version },
  });

  child.on('exit', (code) => process.exit(code ?? 0));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
