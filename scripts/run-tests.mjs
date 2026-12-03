#!/usr/bin/env node
/**
 * Interactive test runner.
 *
 * Prompts you to choose which QA user(s) to run tests as, then launches
 * Playwright with the matching per-user project(s).
 *
 * Usage:
 *   npm run test:users                 # interactive prompt
 *   npm run test:users -- --headed     # extra args are forwarded to Playwright
 *   TEST_USERS=user1,user3 npm run test:users   # non-interactive (e.g. CI)
 *   TEST_USERS=all npm run test:users
 */
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { users } from '../config/users.js';
import { browserTargets } from '../playwright.config.js';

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
 * Resolve a raw selection string ("1,3", "[1,3]", "all", "user1") into user records.
 * @param {string} raw
 */
function resolveSelection(raw) {
  const value = (raw || '').trim();
  if (/^all$/i.test(value)) {
    return users.slice();
  }

  const tokens = value
    .replace(/[[\]]/g, '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

  const selected = [];
  for (const token of tokens) {
    let user;
    if (/^\d+$/.test(token)) {
      user = users[Number(token) - 1]; // 1-based index
    } else {
      user = users.find((u) => u.key === token || u.label.toLowerCase() === token.toLowerCase());
    }
    if (user && !selected.includes(user)) {
      selected.push(user);
    }
  }
  return selected;
}

function printMenu() {
  console.log('\n=== Franchise Registry — select QA user(s) to test ===\n');
  users.forEach((u, i) => {
    console.log(`  ${i + 1}. ${u.label}  (${u.key})`);
  });
  console.log('  ALL. Run tests for every user\n');
  console.log('Enter one or more numbers as an array (e.g. 1,3) or type ALL.');
}

async function main() {
  // Non-interactive path (env var), handy for CI or scripted runs.
  let selection = process.env.TEST_USERS;

  if (!selection) {
    printMenu();
    selection = await ask('\nYour selection: ');
  }

  const selected = resolveSelection(selection);

  if (selected.length === 0) {
    console.error('\nNo valid users selected. Exiting.\n');
    process.exit(1);
  }

  const projectArgs = selected.flatMap((u) =>
    browserTargets.flatMap((target) => [
      '--project',
      target.id === 'chrome' ? u.key : `${u.key}-${target.id}`,
    ])
  );
  const passThrough = process.argv.slice(2); // forward extra flags to Playwright

  console.log(`\nRunning tests as: ${selected.map((u) => `${u.label} (${u.key})`).join(', ')}\n`);

  // Build a single command string to avoid the Node DEP0190 warning that
  // occurs when passing an args array together with `shell: true`.
  const command = ['npx', 'playwright', 'test', ...projectArgs, ...passThrough].join(' ');
  const child = spawn(command, { stdio: 'inherit', shell: true });

  child.on('exit', (code) => process.exit(code ?? 0));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
