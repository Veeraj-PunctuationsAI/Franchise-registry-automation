import { BasePage } from './BasePage.js';

/**
 * Franchise Registry 2.0 sign-in page (served at "/").
 */
export class LoginPage extends BasePage {
  /**
   * @param {import('@playwright/test').Page} page
   */
  constructor(page) {
    super(page);
    this.emailInput = page.locator('#email');
    this.passwordInput = page.locator('#password');
    this.signInButton = page.locator("button[type='submit']");
  }

  async open() {
    await this.goto('/');
  }

  /**
   * Fill credentials and submit. Does not wait for redirect.
   * @param {string} email
   * @param {string} password
   */
  async login(email, password) {
    await this.emailInput.fill(email);
    await this.passwordInput.fill(password);
    await this.signInButton.click();
  }
}
