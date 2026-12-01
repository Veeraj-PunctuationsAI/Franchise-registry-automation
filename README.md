# Franchise Registry Automation

End-to-end test automation framework for the Franchise Registry application, built with
[Playwright](https://playwright.dev/) and JavaScript.

## Features

- **Interactive per-user runs** — pick which QA user(s) to test (or ALL)
- **Page Object Model** for maintainable, reusable UI interactions
- **Custom fixtures** that inject the login page + the active user's credentials
- **Session reuse** — each user logs in once (via `storageState`)
- **Environment config** via `.env` (dotenv)
- **Screenshot at the end of every test** (saved + attached to the report)
- **Rich reporting** (HTML, list, JUnit)
- **Traces and video** captured on failure
- **ESLint + Prettier** for code quality
- **GitHub Actions** CI pipeline

## Prerequisites

- [Node.js](https://nodejs.org/) 18+ (tested on v25)
- npm 9+

## Getting started

```bash
# 1. Install dependencies
npm install

# 2. Install browser binaries
npx playwright install

# 3. Configure environment
copy .env.example .env   # Windows
# cp .env.example .env    # macOS/Linux
# then edit .env with your BASE_URL and credentials
```

## Running tests

```bash
npm run test:users       # INTERACTIVE: pick which QA user(s) to run as
npm test                 # run every user, no prompt
npm run test:headed      # force a visible browser (headed is already the default)
npm run test:ui          # open Playwright UI mode (great for debugging)
npm run test:debug       # step-through debugging
npm run test:smoke       # run tests tagged @smoke
npm run report           # open the last HTML report
npm run codegen          # record actions and generate selectors
```

## Running tests as a specific QA user

The framework is wired to **Franchise Registry 2.0** and supports 5 QA users, each
with its own credentials. Every user gets an authenticated Playwright project that
logs in once (via `tests/auth.setup.js`) and reuses the session. On login the app
303-redirects each role to its own portal:

| # | Role (key) | Portal path | Portal heading |
|---|------------|-------------|----------------|
| 1 | Lender-Admin (`lenderAdmin`) | `/lender-admin` | Lender Admin Portal |
| 2 | Lender (`lender`) | `/lender-dashboard` | Lender Portal |
| 3 | Admin – FRANdata (`admin`) | `/admin-dashboard` | Registry Overview |
| 4 | Franchisor (`franchisor`) | `/franchisor-dashboard` | Franchisor Portal |

### 1. Configure credentials

Credentials live in `config/users.json` (git-ignored) and are already populated with
the QA accounts. To recreate the file from scratch, start from the example:

```bash
copy config\users.example.json config\users.json   # Windows
# cp config/users.example.json config/users.json    # macOS/Linux
```

Then edit `config/users.json` with the real QA credentials:

```json
{
  "users": [
    { "key": "user1", "label": "Admin",   "username": "qa.admin",   "password": "..." },
    { "key": "user2", "label": "Manager", "username": "qa.manager", "password": "..." }
  ]
}
```

Also set the app URL in `.env`:

```
BASE_URL=https://your-franchise-registry-qa-url.com
```

### 2. Run and choose a user

```bash
npm run test:users
```

You'll be prompted with a menu:

```
=== Franchise Registry — select QA user(s) to test ===

  1. Lender-Admin  (lenderAdmin)
  2. Lender  (lender)
  3. Admin (FRANdata)  (admin)
  4. Franchisor  (franchisor)
  ALL. Run tests for every user

Enter one or more numbers as an array (e.g. 1,3) or type ALL.

Your selection: 1,3
```

- Enter a single number (`2`), an **array** of numbers (`1,3,4`), a user key (`lender`), or **`ALL`**.
- Extra Playwright flags are forwarded: `npm run test:users -- --headed`.
- Non-interactive (CI/scripts): `TEST_USERS=lender,franchisor npm run test:users` or `TEST_USERS=all npm run test:users`.

### How it works

For each user, `playwright.config.js` generates two projects:

- `setup-<key>` — runs `tests/auth.setup.js`, logs in with that user's credentials,
  and saves the session to `.auth/<key>.json`.
- `<key>` — runs the app test specs authenticated as that user (via `storageState`),
  with `setup-<key>` as an automatic dependency.

The interactive runner maps your selection to `--project <key>` flags, and Playwright
runs each selected user's login setup before its tests.

## Project structure

```
.
├── tests/                 # Test specs (*.spec.js) + auth.setup.js
│   ├── auth.setup.js      # Logs each user in, saves the session
│   └── dashboard.spec.js  # Authenticated per-user portal test
├── pages/                 # Page Object Model classes (BasePage, LoginPage)
├── fixtures/              # Custom fixtures (loginPage, currentUser, screenshot hook)
├── config/                # users.json (QA credentials) + loader
├── scripts/               # run-tests.mjs interactive user-selection runner
├── .github/workflows/     # CI pipeline
├── playwright.config.js   # Central config (per-user projects generated here)
├── eslint.config.js       # ESLint (flat config)
├── .prettierrc.json       # Prettier config
└── .env.example           # Environment template
```

## Writing a new test

1. If needed, add a page object in `pages/` (extend `BasePage`) and expose it as a
   fixture in `fixtures/testFixtures.js`.
2. Create a spec in `tests/` ending in `.spec.js` and import `{ test, expect }` from
   the fixtures file (so you get the logged-in `currentUser` and the screenshot hook).

```js
import { test, expect } from '../fixtures/testFixtures.js';

test('lender can open underwriting search @smoke', async ({ page, currentUser }) => {
  await page.goto(currentUser.landingPath);
  await expect(page.getByRole('heading', { name: 'Underwriting Search' })).toBeVisible();
});
```

## Test specs

- `tests/auth.setup.js` — logs each user in and saves the session (runs automatically
  before that user's tests).
- `tests/dashboard.spec.js` — **live** authenticated test: verifies each selected user
  reaches their role-specific portal. Runs per user. Copy this as a starting point.

Use `npm run codegen -- http://franchise-registry-eqhbe8ashth9g7af.westus2-01.azurewebsites.net`
to record accurate selectors for new tests.

## Code quality

```bash
npm run lint        # check for lint issues
npm run lint:fix    # auto-fix where possible
npm run format      # format with Prettier
```

## Tips

- Prefer Playwright's web-first assertions (`await expect(locator).toBeVisible()`)
  over manual waits — they auto-retry.
- Use `storageState` to log in once and reuse the session across tests.
- Tag tests (`@smoke`, `@regression`, `@api`) to run targeted subsets.
- Inspect failures with the Trace Viewer: `npx playwright show-trace <trace.zip>`.
