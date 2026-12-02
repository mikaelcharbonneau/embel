import { expect, type Page } from "@playwright/test";

export function watchNormalAppErrors(page: Page) {
  const pageErrors: string[] = [],
    consoleErrors: string[] = [],
    expectedNetworkErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    // These fixtures deliberately deny private/missing services and test a
    // revoked blob URL. They must not hide other application/runtime errors.
    if (
      /^Failed to load resource: (?:the server responded with a status of (?:403|404|503)\b|net::ERR_FILE_NOT_FOUND)/u.test(
        text,
      )
    )
      expectedNetworkErrors.push(text);
    else consoleErrors.push(text);
  });
  return { pageErrors, consoleErrors, expectedNetworkErrors };
}

/** The account row at the bottom of the sidebar. Below 1024 px it sits in the drawer, closed until opened. */
export const accountMenuButton = (page: Page) => page.locator("[data-account-menu-trigger]");

/** The account menu next to that button (it opens upward). Its rows exist only while it is open. */
export const accountMenu = (page: Page) => page.locator('[data-account-menu-trigger] + [role="menu"]');

/** The sidebar, the page's one banner landmark. */
export const sidebar = (page: Page) => page.locator("header#app-sidebar");

/** Below 1024 px the sidebar is a drawer; this opens it when it is closed. Wider windows show it already. */
export async function openSidebar(page: Page) {
  const menu = page.getByRole("button", { name: "Open the menu", exact: true });
  if (await menu.isVisible()) {
    if ((await menu.getAttribute("aria-expanded")) !== "true") await menu.click();
    await expect(page.getByRole("button", { name: "Close the menu", exact: true })).toBeVisible();
  }
  await expect(sidebar(page)).toBeVisible();
}

/** Closes the drawer if it is open (below 1024 px); the page behind it is inert until then. */
export async function closeSidebar(page: Page) {
  const close = page.getByRole("button", { name: "Close the menu", exact: true });
  if (await close.isVisible()) await close.click();
  await expect(close).toBeHidden();
}

export async function openAccountMenu(page: Page) {
  const button = accountMenuButton(page);
  await openSidebar(page);
  if ((await button.getAttribute("aria-expanded")) !== "true") await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "true");
}

export async function closeAccountMenu(page: Page) {
  const button = accountMenuButton(page);
  if ((await button.count()) && (await button.getAttribute("aria-expanded")) === "true") await button.click();
}

/**
 * Normal app account verification. A signed-in account's menu no longer has a "Check account" row
 * (it is only offered after a failed check), so this uses the check the app makes itself when the
 * window regains focus.
 */
export async function checkNormalAccount(page: Page) {
  await closeAccountMenu(page);
  const response = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/session" && response.request().method() === "GET",
  );
  await page.evaluate(() => {
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
  });
  expect((await response).status()).toBe(200);
}

/**
 * What a page shows in place of account content when nobody is signed in: an invitation whose
 * heading names what signing in shows ("Sign in to open this brand"), with Sign in and Create account.
 */
export const signedOutInvite = (page: Page) => page.locator("main").getByRole("heading", { name: /^Sign in to / });

/** The check the app makes by itself when the window regains focus, without waiting for its answer. */
export async function refocusWindow(page: Page) {
  await page.evaluate(() => {
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
  });
}

/** A signed-in `GET /api/session` answer: the person, the workspace the tab works in and their workspaces. Without
 * `workspaceId`, an account from before part 3 of workspaces, whose first workspace has its id. */
export function signedInSession(
  userId: string,
  workspaceId = userId,
  workspaces: { id: string; name: string; role: "owner" | "member"; first: boolean; memberCount: number }[] = [
    { id: workspaceId, name: "My workspace", role: "owner", first: true, memberCount: 1 },
  ],
) {
  return { user: { id: userId }, workspaceId, workspaces };
}
