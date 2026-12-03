import { expect } from '@playwright/test';
import { clickAllNavLinksExceptLast, openMainNav } from './navHelper.js';
import { check, assertAllPassed } from '../support/report.js';

/** A list name that will not collide with lists already on the shared account. */
function uniqueListName(label) {
  return `QA Auto ${label} ${Date.now()}`;
}

/** Close the New list dialog when a create was rejected and the dialog is still open. */
async function dismissNewListDialog(page) {
  const dialog = page.getByRole('heading', { name: 'New list', exact: true });
  if (!(await dialog.isVisible())) return;
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
}

/** On a phone the lists are a "Your lists" dropdown; on desktop they are sidebar buttons. */
function listDropdown(page) {
  return page.getByRole('combobox', { name: 'Your lists' });
}

/** Names of the saved lists, without the "(2)" brand count the dropdown adds. */
async function savedListNames(page) {
  await expect(page.getByRole('button', { name: 'New list' })).toBeVisible();
  const dropdown = listDropdown(page);
  const names = async () => {
    if (await dropdown.isVisible()) {
      const options = await dropdown.locator('option:not([disabled])').allInnerTexts();
      return options
        .map((t) => t.replace(/\s*\(\d+\)\s*$/, '').trim())
        .filter((t) => t && t !== 'Choose a list');
    }
    const buttons = await page
      .getByRole('navigation', { name: 'Your lists' })
      .getByRole('button')
      .allInnerTexts();
    return buttons.map((t) => t.split('\n')[0].trim());
  };
  await expect.poll(names).toContain('My Portfolio');
  return names();
}

/** Open a saved list by its exact name and wait for its heading. */
async function openList(page, name) {
  const dropdown = listDropdown(page);
  if (await dropdown.isVisible()) {
    const option = dropdown
      .locator('option')
      .filter({ hasText: new RegExp(`^\\s*${escapeRegExp(name)}\\s*\\(\\d+\\)\\s*$`) });
    await dropdown.selectOption({ label: (await option.first().innerText()).trim() });
  } else {
    await page.getByRole('button', { name: new RegExp(`^${escapeRegExp(name)}\\b`) }).click();
  }
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
}

async function deleteList(page, name) {
  await openList(page, name);
  await page.getByRole('button', { name: 'List settings' }).click();
  await page.getByRole('button', { name: 'Delete list' }).click();
  await page.getByRole('button', { name: 'Delete list' }).last().click();

  // Another run may have deleted it first; the app then says it couldn't find the list.
  const notFound = page.getByText(/list wasn.t deleted/i);
  const dialog = page.getByRole('heading', { name: /^Delete “/ });
  await expect
    .poll(async () => (await notFound.isVisible()) || !(await dialog.isVisible()))
    .toBe(true);
  if (await notFound.isVisible()) await page.reload();
  await expect.poll(() => savedListNames(page)).not.toContain(name);
}

const QA_LIST = /^QA Auto (?:List|Brand) (\d+)$/;
const STALE_AFTER_MS = 20 * 60 * 1000;

/**
 * Remove QA Auto lists left behind by earlier runs (a run that timed out never
 * reaches its own cleanup). Only lists older than 20 minutes are removed, so a
 * run going on in parallel keeps its own list. Never touches My Portfolio,
 * Test 1, or Test 2.
 */
async function deleteStaleQaLists(page) {
  const isStale = (name) => {
    const match = name.match(QA_LIST);
    return !!match && Date.now() - Number(match[1]) > STALE_AFTER_MS;
  };
  for (const name of (await savedListNames(page)).filter(isStale)) {
    // A run in parallel may be clearing the same lists, so re-check before each delete.
    if (!(await savedListNames(page)).includes(name)) continue;
    try {
      await deleteList(page, name);
    } catch {
      await page.goto('/lender/portfolio');
    }
  }
}

/** Lists the read-only portfolio cases rely on. Created once if an account lacks them, never deleted. */
const FIXTURE_LISTS = ['Test 1', 'Test 2'];

async function ensureFixtureLists(page) {
  await page.goto('/lender/portfolio');
  for (const name of FIXTURE_LISTS) {
    if ((await savedListNames(page)).includes(name)) continue;
    await createQaList(page, name);
    await page.goto('/lender/portfolio');
  }
}

/**
 * Create a list. Old QA Auto lists are cleared first so the 25-list cap does
 * not block the create.
 */
async function createQaList(page, name) {
  await page.goto('/lender/portfolio');
  await deleteStaleQaLists(page);

  await dismissNewListDialog(page);
  await page.getByRole('button', { name: 'New list' }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill(name);
  await page.getByRole('button', { name: 'Create list' }).click();
  const heading = page.getByRole('heading', { name, exact: true });
  const blocked = page.getByText(/list wasn.t created/i);
  await expect(heading.or(blocked)).toBeVisible();
  if (await blocked.isVisible()) {
    throw new Error(
      'The account is at the 25-list limit. Only QA Auto lists older than 20 minutes are removed automatically; delete other unused lists on this account.'
    );
  }
}

/**
 * Delete a list created by this run. No-op when the list was never created.
 * Confirms the delete dialog so the shared account does not keep the list.
 */
async function deleteListIfPresent(page, name) {
  if (page.isClosed()) return;
  await dismissNewListDialog(page);
  if (!(await savedListNames(page)).includes(name)) return;
  await deleteList(page, name);
}

/** @param {string} value */
function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Paused with the Document Request case. Withdraws an open FUND request for a
// brand, and does nothing when the inbox has none.
// async function withdrawFundRequestIfPresent(page, brand) {
//   await page.goto('/lender/inbox');
//   const withdraw = page.getByRole('button', {
//     name: `Withdraw your request for the FUND Report for ${brand}`,
//   });
//   if ((await withdraw.count()) === 0) return;
//
//   await withdraw.click();
//   await page.getByRole('button', { name: 'Withdraw request' }).click();
//   await expect(page.getByRole('heading', { name: 'Withdraw your request?' })).toBeHidden({
//     timeout: 20_000,
//   });
//   await expect(withdraw).toHaveCount(0);
// }

/**
 * End-to-end automation for the Lender user (portal: /lender).
 *
 * Most cases only read the page. The portfolio write cases create a uniquely
 * named list and delete it before the case ends. Before creating, they delete
 * QA Auto lists older than 20 minutes left by earlier runs, so the 25-list cap
 * does not block them. The document-request case
 * (request a FUND report, check the inbox, then withdraw it) is commented
 * out for now. These cases do not change My Portfolio, Test 1, or Test 2,
 * and they do not send support tickets.
 * Each `check(...)` is a named test case in the PDF report. API capture is
 * handled by the caller (e2e-flows.spec.js).
 *
 * @param {import('@playwright/test').Page} page
 * @param {{key: string, label: string, landingPath: string}} currentUser
 */
export async function runLenderFlow(page, currentUser) {
  const results = [];

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Login Page',
        title: 'Verify the lender portal loads successfully after login.',
        expected: 'After signing in, the authenticated portal shell with its main navigation should load.',
        actual: 'Login succeeded and the authenticated portal shell with its main navigation was displayed.',
      },
      async () => {
        await openMainNav(page);
      }
    )
  );

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Navigate All Pages',
        title: 'Verify every available navigation page is reachable.',
        expected: 'Clicking each link in the main navigation should open its page without errors.',
        actual: 'All available navigation links opened their respective pages successfully.',
      },
      async () => {
        await clickAllNavLinksExceptLast(page, currentUser);
      }
    )
  );

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Lender Home',
        title: 'Verify the lender home dashboard loads.',
        expected:
          'The home page should show the welcome heading plus Requests, Alerts, My portfolio, and Recently viewed.',
        actual: 'The home dashboard loaded with the welcome heading and all four summary sections.',
      },
      async () => {
        await page.goto('/lender');
        await expect(page.getByRole('heading', { name: /Welcome back/ })).toBeVisible();
        await expect(page.getByRole('region', { name: 'Requests' })).toBeVisible();
        await expect(page.getByRole('region', { name: 'Alerts' })).toBeVisible();
        await expect(page.getByRole('region', { name: 'My portfolio', exact: true })).toBeVisible();
        await expect(page.getByRole('region', { name: 'Recently viewed' })).toBeVisible();
      }
    )
  );

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Find Brands Loads',
        title: 'Verify Find Brands loads and shows the brand count.',
        expected: 'The Find Brands page should load and display how many brands are in the directory.',
        actual: 'Find Brands loaded and the brand count was displayed.',
      },
      async () => {
        await page.goto('/lender/find');
        await expect(page.getByRole('heading', { name: 'Find Brands', exact: true })).toBeVisible();
        await expect(page.getByText(/[\d,]+\s+brands/).first()).toBeVisible();
      }
    )
  );

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Find Brands Search',
        title: 'Verify a brand search returns matching results.',
        expected: 'Searching the brand directory by name should display the matching brand.',
        actual: 'The brand search returned the matching brand in the results.',
      },
      async () => {
        await page.goto('/lender/find');
        await page.getByRole('searchbox', { name: 'Search brands' }).fill('Kiddie');
        await expect(page.getByRole('link', { name: 'Kiddie Academy' }).first()).toBeVisible();
      }
    )
  );

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Find Brands Views',
        title: 'Verify the Underwriting and Opportunity views both open.',
        expected: 'Both Find Brands views should be selectable, and the Opportunity view should become active.',
        actual: 'The Opportunity view opened and was marked as the active view.',
      },
      async () => {
        await page.goto('/lender/find');
        const opportunity = page.getByRole('link', { name: /^Opportunity/ });
        await opportunity.click();
        await expect(opportunity).toHaveAttribute('aria-current', 'page');
        await expect(page.getByRole('link', { name: /^Underwriting/ })).toBeVisible();
      }
    )
  );

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Find Brands Filters',
        title: 'Verify the Filters panel is available.',
        expected: 'The Find Brands page should show the Filters panel and its filter groups.',
        actual: 'The Filters panel was displayed with its filter groups.',
      },
      async () => {
        await page.goto('/lender/find');
        await expect(page.getByText(/[\d,]+\s+brands/).first()).toBeVisible();
        // On a phone the panel is closed behind a Filters button.
        const filtersButton = page.getByRole('button', { name: 'Filters', exact: true });
        if (await filtersButton.isVisible()) await filtersButton.click();
        await expect(page.getByText('Industry & sector').filter({ visible: true }).first()).toBeVisible();
      }
    )
  );

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Find Brands Sort',
        title: 'Verify a column sort updates the results.',
        expected: 'Sorting by FUND score should mark that column as the active sort.',
        actual: 'The FUND score column was sorted and remained the active sort.',
      },
      async () => {
        await page.goto('/lender/find');
        await expect(page.getByText(/[\d,]+\s+brands/).first()).toBeVisible();
        const fundScore = page.getByRole('button', { name: 'FUND score', exact: true });
        if (await fundScore.isVisible()) {
          await fundScore.click();
          await expect(fundScore).toHaveClass(/text-primary/);
        } else {
          // Phones show cards with a Sort dropdown instead of sortable columns.
          const sort = page
            .getByRole('combobox')
            .filter({ has: page.locator('option', { hasText: 'FUND score' }) })
            .filter({ visible: true })
            .first();
          await sort.selectOption({ label: 'Brand name' });
          await sort.selectOption({ label: 'FUND score' });
          await expect(sort.locator('option:checked')).toHaveText('FUND score');
        }
      }
    )
  );

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Find Brands Pagination',
        title: 'Verify pagination moves to the next page of results.',
        expected: 'Choosing the next page should show page 2 of the brand results.',
        actual: 'Page 2 of the brand results was displayed.',
      },
      async () => {
        await page.goto('/lender/find');
        const next = page.getByRole('link', { name: 'Go to next page' });
        const onPage2 = /[?&]page=2(&|$)/;
        // Production can be slow to load the next page; retry the click until the URL changes.
        await expect(async () => {
          if (!onPage2.test(page.url())) await next.click({ timeout: 10_000 });
          await expect(page).toHaveURL(onPage2, { timeout: 10_000 });
        }).toPass({ timeout: 45_000 });
        // Desktop marks the "Page 2" link as current; phones show "Page 2 of N" text instead.
        const desktopPage2 = page.getByRole('link', { name: 'Page 2', exact: true }).and(page.locator('[aria-current="page"]'));
        const phonePage2 = page.getByText(/^Page 2 of \d/).filter({ visible: true });
        await expect(desktopPage2.or(phonePage2).first()).toBeVisible();
      }
    )
  );

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Brand Profile',
        title: 'Verify opening a brand from the results shows that brand profile.',
        expected: 'Selecting a brand in the results should open that brand’s profile.',
        actual: 'The selected brand profile opened and displayed the brand name.',
      },
      async () => {
        await page.goto('/lender/find');
        const brandLink = page.getByRole('link', { name: 'Kiddie Academy' }).filter({ visible: true }).first();
        const onFind = /\/lender\/find\/?(\?.*)?$/;
        // The results list can still be redrawing on first load; retry until the profile opens.
        await expect(async () => {
          if (onFind.test(page.url())) await brandLink.click({ timeout: 10_000 });
          await expect(page).not.toHaveURL(onFind, { timeout: 10_000 });
        }).toPass({ timeout: 45_000 });
        await expect(page.getByRole('heading', { name: /Kiddie Academy/ }).first()).toBeVisible();
      }
    )
  );

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Sectors Page',
        title: 'Verify the Sectors and Industries page loads.',
        expected: 'The Sectors and Industries page should load with a search box for industries and sectors.',
        actual: 'The Sectors and Industries page loaded with its search box.',
      },
      async () => {
        await page.goto('/lender/sectors');
        await expect(page.getByRole('searchbox', { name: /Industries and/ })).toBeVisible();
      }
    )
  );

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Sectors Search',
        title: 'Verify searching an industry or sector returns matches.',
        expected: 'Searching for an industry or sector should display matching results.',
        actual: 'The sector search returned matching results.',
      },
      async () => {
        await page.goto('/lender/sectors');
        await page.getByRole('searchbox', { name: /Industries and/ }).fill('Pizza');
        await expect(page.getByRole('link', { name: /Pizza/ }).first()).toBeVisible();
      }
    )
  );

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Industry Overview',
        title: 'Verify an industry overview page opens.',
        expected: 'Selecting an industry should open that industry’s overview.',
        actual: 'The industry overview opened and displayed the industry name.',
      },
      async () => {
        await page.goto('/lender/sectors');
        await page.getByRole('link', { name: /Automotive.*industry overview/ }).click();
        await expect(page.getByRole('heading', { name: /Automotive/ }).first()).toBeVisible();
      }
    )
  );

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Portfolio Lists',
        title: 'Verify the Portfolio page loads the existing lists.',
        expected: 'The Portfolio page should show the existing lists, including My Portfolio.',
        actual: 'The Portfolio page loaded and the existing lists were displayed.',
      },
      async () => {
        await ensureFixtureLists(page);
        await expect(page.getByRole('heading', { name: 'Portfolio', exact: true })).toBeVisible();
        const names = await savedListNames(page);
        expect(names, 'Saved lists on this account').toEqual(expect.arrayContaining(['My Portfolio', 'Test 1', 'Test 2']));
      }
    )
  );

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Portfolio Switch List',
        title: 'Verify switching between lists shows that list.',
        expected: 'Selecting another list should display that list’s heading and brands.',
        actual: 'The selected list opened and its heading was displayed.',
      },
      async () => {
        await ensureFixtureLists(page);
        await openList(page, 'Test 1');
      }
    )
  );

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Portfolio Search',
        title: 'Verify searching within a list filters the brands.',
        expected: 'Searching a list by brand name should show the matching brand.',
        actual: 'The list search showed the matching brand.',
      },
      async () => {
        await page.goto('/lender/portfolio');
        await savedListNames(page);
        await openList(page, 'My Portfolio');
        // Search for a brand that is actually in this account's list, since staging and production differ.
        const brandLinks = page.locator('main a[href*="/brands/"]').filter({ visible: true });
        await expect(brandLinks.first()).toBeVisible();
        const brand = (await brandLinks.first().innerText()).trim();
        await page.getByRole('searchbox', { name: 'Search this list' }).fill(brand);
        await expect(page.getByRole('link', { name: brand, exact: true }).filter({ visible: true })).toBeVisible();
      }
    )
  );

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Portfolio Sort',
        title: 'Verify changing the sort order reorders the list.',
        expected: 'Choosing FUND score as the sort should apply that sort to the list.',
        actual: 'The list sort was changed to FUND score.',
      },
      async () => {
        await page.goto('/lender/portfolio');
        const sort = page.getByRole('combobox', { name: 'Sort by' });
        await sort.selectOption('fund');
        await expect(sort).toHaveValue('fund');
      }
    )
  );

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Portfolio Alerts',
        title: 'Verify the Portfolio Alerts view opens.',
        expected: 'The Alerts view should open from the Portfolio page.',
        actual: 'The Portfolio Alerts view opened.',
      },
      async () => {
        await page.goto('/lender/portfolio');
        const alerts = page.getByRole('link', { name: 'Alerts', exact: true });
        await alerts.click();
        await expect(alerts).toHaveAttribute('aria-current', 'page');
      }
    )
  );

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Portfolio Export',
        title: 'Verify the Portfolio export control is available.',
        expected: 'The Portfolio page should offer an export control. The file is not downloaded.',
        actual: 'The export control was available on the Portfolio page.',
      },
      async () => {
        await page.goto('/lender/portfolio');
        await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeVisible();
      }
    )
  );

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Create and Delete List',
        title: 'Verify a lender can create a portfolio list and delete it.',
        expected:
          'Creating a new list should show it in Portfolio, and deleting it should remove it from the account.',
        actual: 'The new list was created and then deleted, so the shared account was left unchanged.',
      },
      async () => {
        const name = uniqueListName('List');
        try {
          await createQaList(page, name);
          await expect.poll(() => savedListNames(page)).toContain(name);
        } finally {
          await deleteListIfPresent(page, name);
        }
      }
    )
  );

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Add and Remove Brand',
        title: 'Verify a lender can add a brand to a list and remove it.',
        expected:
          'Adding a brand to a new list should show that brand, and removing it should take the brand back out. The list is deleted afterward.',
        actual: 'The brand was added to a new list, removed, and the list was deleted.',
      },
      async () => {
        const name = uniqueListName('Brand');
        try {
          await createQaList(page, name);

          await page.getByRole('button', { name: 'Add a brand' }).click();
          await page.getByRole('searchbox', { name: /Search for a brand to add/ }).fill('Smoothie King');
          await page.getByRole('button', { name: /^Smoothie King/ }).click();
          // On a phone the add panel stays open until Done.
          const done = page.getByRole('button', { name: 'Done', exact: true });
          if (await done.isVisible()) await done.click();
          await expect(page.getByRole('link', { name: 'Smoothie King' }).filter({ visible: true })).toBeVisible();

          // On a phone the remove button is inside the card's "More" section.
          const remove = page.getByRole('button', { name: /Remove Smoothie King/ });
          if (!(await remove.isVisible())) {
            await page.getByText('More', { exact: true }).filter({ visible: true }).first().click();
          }
          await remove.click();
          await page.getByRole('button', { name: 'Remove brand' }).click();
          await expect(page.getByRole('link', { name: 'Smoothie King' })).toHaveCount(0);
        } finally {
          await deleteListIfPresent(page, name);
        }
      }
    )
  );

  // Paused for now: requests a FUND report, checks the inbox status steps, then withdraws it.
  // results.push(
  //   await check(
  //     page,
  //     currentUser,
  //     {
  //       name: 'Document Request',
  //       title: 'Verify a lender can request a document, see its status, and withdraw it.',
  //       expected:
  //         'Requesting a FUND report should place it in the inbox with its status steps. Withdrawing it should remove it again.',
  //       actual:
  //         'The FUND request appeared in the inbox with its status steps, and it was withdrawn so the inbox was left empty.',
  //     },
  //     async () => {
  //       const brand = 'Smoothie King';
  //       try {
  //         await page.goto('/lender/find');
  //         await page.getByRole('searchbox', { name: 'Search brands' }).fill(brand);
  //         await expect(page.getByRole('button', { name: /Remove filter: Matches/ })).toBeVisible();
  //         const brandLink = page
  //           .getByRole('link', { name: brand, exact: true })
  //           .filter({ visible: true });
  //         await expect(brandLink).toBeVisible();
  //         await page.goto(await brandLink.getAttribute('href'));
  //         await expect(page).toHaveURL(/\/brands\/\d+/);
  //
  //         await page
  //           .getByRole('navigation', { name: 'Brand sections' })
  //           .getByRole('link', { name: 'Requests' })
  //           .click();
  //         const requestButton = page.getByRole('button', { name: 'Request the FUND Report' });
  //         await requestButton.click();
  //         await expect(requestButton).toBeHidden({ timeout: 20_000 });
  //
  //         const openRequest = page.getByRole('button', {
  //           name: `Withdraw your request for the FUND Report for ${brand}`,
  //         });
  //         await expect(async () => {
  //           await page.goto('/lender/inbox');
  //           await expect(openRequest).toBeVisible({ timeout: 5_000 });
  //         }).toPass({ timeout: 30_000 });
  //         await expect(page.getByRole('heading', { name: 'Requests', exact: true })).toBeVisible();
  //         await expect(page.getByRole('combobox', { name: /Document/ })).toBeVisible();
  //         await expect(page.getByRole('combobox', { name: /Status/ })).toBeVisible();
  //         await expect(page.getByText('FUND Report').filter({ visible: true }).first()).toBeVisible();
  //         await expect(page.getByText('Requested').filter({ visible: true }).first()).toBeVisible();
  //         await expect(page.getByText('Acknowledged').filter({ visible: true }).first()).toBeVisible();
  //         await expect(page.getByText('Fulfilled').filter({ visible: true }).first()).toBeVisible();
  //
  //         await withdrawFundRequestIfPresent(page, brand);
  //         await page.goto('/lender/inbox');
  //         await expect(page.getByText('No requests yet')).toBeVisible();
  //       } finally {
  //         await withdrawFundRequestIfPresent(page, brand);
  //       }
  //     }
  //   )
  // );

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Help and Support',
        title: 'Verify Help and Support loads the ticket list.',
        expected:
          'The Help and Support page should load the ticket list, a status filter, and the option to start a new request.',
        actual: 'Help and Support loaded with the ticket list, status filter, and new-request option.',
      },
      async () => {
        await page.goto('/support');
        await expect(page.getByRole('heading', { name: 'Help & Support', exact: true })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Your tickets' })).toBeVisible();
        // Production labels the button "New request"; staging labels it "Contact Support".
        await expect(page.getByRole('button', { name: /^(New request|Contact Support)$/ })).toBeVisible();
        await expect(page.getByRole('combobox', { name: /Status/ })).toBeVisible();
      }
    )
  );

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Support Ticket',
        title: 'Verify opening an existing support ticket shows the conversation.',
        expected: 'Selecting an existing ticket should open that ticket. No new message is sent.',
        actual: 'The existing support ticket opened.',
      },
      async () => {
        await page.goto('/support');
        const ticket = page.getByRole('link', { name: 'Email Test' });
        const heading = page.getByRole('heading', { name: /Email Test/ });
        // Safari can take the click before the page is interactive, so retry until it opens.
        await expect(async () => {
          if (!(await heading.isVisible())) await ticket.click();
          await expect(heading).toBeVisible({ timeout: 5_000 });
        }).toPass({ timeout: 30_000 });
      }
    )
  );

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Global Search',
        title: 'Verify the global brand search opens results.',
        expected: 'Searching from the header should show a matching brand result.',
        actual: 'The header search returned a matching brand result.',
      },
      async () => {
        await page.goto('/lender');
        // On a phone the header search is behind a "Search brands" button.
        const searchButton = page.getByRole('button', { name: 'Search brands', exact: true });
        await expect(page.getByRole('button', { name: 'My account' })).toBeVisible();
        if (await searchButton.isVisible()) await searchButton.click();
        const search = page.getByRole('combobox', { name: /Search brands, sectors and owners/ });
        await search.click();
        await search.fill('Kiddie');
        await expect(page.getByRole('option', { name: /Kiddie/ }).first()).toBeVisible();
      }
    )
  );

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'Notifications',
        title: 'Verify the notifications panel opens.',
        expected: 'Opening notifications from the header should display the notifications panel.',
        actual: 'The notifications panel opened.',
      },
      async () => {
        await page.goto('/lender');
        await page.getByRole('button', { name: /Notifications/ }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
      }
    )
  );

  results.push(
    await check(
      page,
      currentUser,
      {
        name: 'My Account',
        title: 'Verify the My account menu opens.',
        expected: 'Opening My account should display the account menu.',
        actual: 'The My account menu opened.',
      },
      async () => {
        await page.goto('/lender');
        await page.getByRole('button', { name: 'My account' }).click();
        await expect(page.getByRole('menu')).toBeVisible();
      }
    )
  );

  assertAllPassed(results);
}
