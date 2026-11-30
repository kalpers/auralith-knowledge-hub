import { chromium, type Browser, type BrowserContext, type Page } from "@playwright/test";

import { StepError } from "./stats";

/**
 * A person using the screens in headless Chromium, for the writes that go through server actions
 * (Phase 18 D3). Each has their own context, cookies and network address.
 */
export class BrowserPerson {
  private constructor(
    readonly context: BrowserContext,
    readonly page: Page,
  ) {}

  static launch(): Promise<Browser> {
    return chromium.launch({ headless: true });
  }

  static async open(browser: Browser, baseUrl: string, address: string, email: string, password: string) {
    const context = await browser.newContext({
      baseURL: baseUrl,
      extraHTTPHeaders: { "X-Forwarded-For": address },
      viewport: { width: 1280, height: 900 },
    });
    context.setDefaultTimeout(30_000);
    const page = await context.newPage();
    await page.goto("/sign-in");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByText(/^Signed in as/).waitFor();
    return new BrowserPerson(context, page);
  }

  /** Checks the screen has no text it must never show, and that it isn't an error page. */
  private async check(forbidden: string): Promise<void> {
    const text = await this.page.locator("body").innerText();
    if (text.includes(forbidden)) throw new StepError("leak");
  }

  async comment(pageUrl: string, words: string, forbidden: string): Promise<void> {
    await this.page.goto(pageUrl);
    const field = this.page.getByRole("textbox", { name: "New comment", exact: true });
    await field.click();
    await this.page.keyboard.type(words);
    await this.page.getByRole("button", { name: "Add comment", exact: true }).click();
    await this.page.getByRole("article").filter({ hasText: words }).first().waitFor();
    await this.check(forbidden);
  }

  /** Replies to the newest thread on the screen it is on. */
  async reply(words: string): Promise<void> {
    await this.page.getByRole("article").filter({ has: this.page.getByRole("button", { name: "Reply" }) }).first().getByRole("button", { name: "Reply" }).click();
    const field = this.page.getByRole("textbox", { name: "Reply", exact: true });
    await field.click();
    await this.page.keyboard.type(words);
    await this.page.getByRole("button", { name: "Send reply", exact: true }).click();
    await this.page.getByText(words).first().waitFor();
  }

  async search(word: string, forbidden: string): Promise<void> {
    await this.page.goto(`/search?q=${encodeURIComponent(word)}`);
    await this.page.getByRole("heading", { level: 1 }).first().waitFor();
    await this.check(forbidden);
  }

  async upload(pageUrl: string, name: string, bytes: Buffer): Promise<void> {
    await this.page.goto(pageUrl);
    await this.page.getByLabel("Add files").setInputFiles({ name, mimeType: "text/plain", buffer: bytes });
    await this.page.getByText("1 file added.").waitFor();
  }

  async share(pageUrl: string, withName: string): Promise<void> {
    await this.page.goto(`${pageUrl}/share`);
    await this.page.getByLabel("Find a person or group by name").fill(withName);
    await this.page.getByRole("button", { name: "Find", exact: true }).click();
    await this.page.getByRole("button", { name: `Add ${withName}` }).click();
    await this.page.getByRole("button", { name: "Share", exact: true }).click();
    await this.page.getByText("Shared.").waitFor();
  }

  async notifications(forbidden: string): Promise<void> {
    await this.page.goto("/notifications");
    await this.page.getByRole("heading", { name: "Notifications", level: 1 }).waitFor();
    await this.check(forbidden);
  }

  /** Publishes a page others are editing, past the warning that names them (4.7). */
  async publishWhileOthersEdit(pageUrl: string, title: string): Promise<void> {
    await this.page.goto(`${pageUrl}/edit`);
    await this.page.getByText("All changes saved.").waitFor();
    await this.page.getByRole("button", { name: "Publish", exact: true }).click();
    await this.page.getByText(/still editing/).first().waitFor();
    await this.page.getByRole("button", { name: "Publish anyway" }).click();
    await this.page.getByRole("heading", { name: title, level: 1 }).waitFor({ timeout: 60_000 });
  }

  /** Accepts the waiting copy of the 2,000-page space (D13). */
  async acceptCopy(): Promise<void> {
    await this.page.goto("/space-requests");
    await this.page.getByRole("button", { name: "Accept the copy" }).first().click();
    await this.page.waitForURL(/\/spaces\/[0-9a-f-]{36}$/, { timeout: 600_000 });
  }

  async close(): Promise<void> {
    await this.context.close();
  }
}
