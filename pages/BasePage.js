/**
 * BasePage holds behavior shared by every page object:
 * navigation helpers, common waits, and access to the Playwright `page`.
 * Concrete page objects should extend this class.
 */
export class BasePage {
  /**
   * @param {import('@playwright/test').Page} page
   */
  constructor(page) {
    this.page = page;
  }

  /**
   * Navigate to a path relative to the configured baseURL.
   * @param {string} path
   */
  async goto(path = '/') {
    await this.page.goto(path);
  }

  /** Wait until there are no network connections for at least 500ms. */
  async waitForPageLoad() {
    await this.page.waitForLoadState('networkidle');
  }

  /** @returns {Promise<string>} the current page title */
  async getTitle() {
    return this.page.title();
  }

  /** @returns {Promise<string>} the current URL */
  getUrl() {
    return this.page.url();
  }
}
