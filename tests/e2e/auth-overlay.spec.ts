import { test, expect, type Page } from "@playwright/test";
import {
  accountMenu,
  accountMenuButton,
  closeSidebar,
  openAccountMenu,
  openSidebar,
  sidebar,
  signedInSession,
} from "./account-check";

// Synthetic same-origin responses only. No provider authentication or account creation.
async function signedOut(page: Page) {
  await page.route("**/api/**", (route) =>
    route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({ error: { code: "unauthenticated" } }),
    }),
  );
}
/** Below 1024 px the sidebar is a drawer, closed until "Open the menu" is pressed. */
const menuButton = (page: Page) => page.getByRole("button", { name: "Open the menu", exact: true });

async function openOverlay(page: Page) {
  // Signed out, the sidebar offers Sign in and Create account directly; below 1024 px they are in the drawer.
  const drawer = await menuButton(page).isVisible();
  await openSidebar(page);
  const signIn = sidebar(page).getByRole("link", { name: "Sign in", exact: true });
  await expect(sidebar(page).getByRole("link", { name: "Create account", exact: true })).toHaveAttribute(
    "href",
    "/sign-up",
  );
  await expect(accountMenuButton(page)).toHaveCount(0);
  await signIn.click();
  const dialog = page.getByRole("dialog", { name: "Welcome back", exact: true });
  await expect(dialog).toBeVisible();
  // Following the link closed the drawer, so there the visible opener focus returns to is "Open the menu".
  const trigger = drawer ? menuButton(page) : signIn;
  // Where focus starts is covered by its own test below.
  return { dialog, trigger };
}

test("auth overlay: keyboard, history and backdrop preserve the underlying workspace", async ({ page }, testInfo) => {
  await signedOut(page);
  await page.goto("/settings");
  await page.getByRole("tab", { name: "Usage", exact: true }).click();
  const { dialog, trigger } = await openOverlay(page);
  await expect(page.locator(".app-shell")).toHaveClass(/concept-settings/);
  await expect(page.getByRole("tab", { name: "Usage", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(dialog.getByLabel("Password", { exact: true })).toHaveAttribute("autocomplete", "current-password");
  await expect(dialog.getByRole("link", { name: "Create account", exact: true })).toHaveAttribute("href", "/sign-up");
  for (let i = 0; i < 7; i++) {
    await page.keyboard.press("Tab");
    expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  await page.screenshot({ path: testInfo.outputPath("sign-in-overlay.png"), scale: "css" });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/settings$/);
  await expect(trigger).toBeVisible();
  await expect(trigger).toBeFocused();
  await page.goForward();
  await expect(dialog).toBeVisible();
  await page.mouse.click(2, 2);
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Usage", exact: true })).toHaveAttribute("aria-selected", "true");
});

test("auth overlay: focus starts in Email, the first field (D-010)", async ({ page }) => {
  // Without sign-in configured the fields are disabled and focus rightly stays on Close.
  test.skip(process.env.FLUID_TEST_CONFIGURED_AUTH !== "1", "Inert configured server with every API intercepted.");
  await signedOut(page);
  await page.goto("/settings");
  const { dialog } = await openOverlay(page);
  await expect(dialog.getByLabel("Email", { exact: true })).toBeFocused();
});

test("auth overlay: closing returns focus to a visible Home opener without changing the prompt", async ({ page }) => {
  await signedOut(page);
  await page.goto("/");
  const prompt = page.getByRole("textbox", { name: "Your prompt", exact: true });
  await prompt.fill("A neighborhood workshop for learning practical repair skills.");
  // Under the prompt box: "You’ll sign in before we start."
  const trigger = page.getByRole("main").getByRole("link", { name: "sign in", exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Welcome back", exact: true });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeVisible();
  await expect(trigger).toBeFocused();
  await expect(prompt).toHaveValue("A neighborhood workshop for learning practical repair skills.");
});

test("auth overlay: focus restoration to the sidebar's opener works without checkVisibility", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Element.prototype, "checkVisibility", { configurable: true, value: undefined });
  });
  await signedOut(page);
  await page.goto("/settings");
  const { dialog, trigger } = await openOverlay(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeVisible();
  await expect(trigger).toBeFocused();
});

test("auth overlay: continuation clears the slot; direct visits and reloads use the standalone card", async ({
  page,
}, testInfo) => {
  if (testInfo.project.name === "desktop") await page.setViewportSize({ width: 1440, height: 900 });
  await signedOut(page);
  await page.goto("/settings");
  const { dialog } = await openOverlay(page);
  await dialog.getByRole("button", { name: "Close sign-in", exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(dialog).toHaveCount(0);
  await openOverlay(page);
  await page.reload();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".app-shell")).toHaveClass(/concept-sign-in/);
  const card = page.locator(".auth-card");
  await expect(card.getByRole("heading", { name: "Sign in to Embel" })).toBeVisible();
  const box = await card.boundingBox();
  if (testInfo.project.name === "desktop") {
    // The same 440 px card as the dialog, centred in the page area beside the sidebar.
    const main = (await page.locator("#main-content").boundingBox())!;
    expect(box?.width).toBe(440);
    expect(Math.abs(box!.x + box!.width / 2 - (main.x + main.width / 2))).toBeLessThanOrEqual(1);
    expect(box!.x).toBeGreaterThanOrEqual(main.x);
  }
  // The standalone card has no link of its own back to Home; the sidebar's Home is the way back. The sidebar
  // does not repeat Sign in and Create account on the sign-in page itself.
  await openSidebar(page);
  await expect(
    sidebar(page)
      .getByRole("navigation", { name: "Main navigation", exact: true })
      .getByRole("link", { name: "Home", exact: true }),
  ).toHaveAttribute("href", "/");
  await expect(sidebar(page).getByRole("link", { name: /^(Sign in|Create account)$/ })).toHaveCount(0);
  await closeSidebar(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  await page.screenshot({ path: testInfo.outputPath("sign-in-page.png"), scale: "css" });
});

test("auth overlay: pending dismissal retains the global cookie-mutation fence and clears passwords", async ({
  page,
}) => {
  test.skip(process.env.FLUID_TEST_CONFIGURED_AUTH !== "1", "Inert configured server with every API intercepted.");
  let authed = false;
  let submissions = 0;
  let sessionReads = 0;
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/session") {
      sessionReads++;
      return route.fulfill({
        status: authed ? 200 : 401,
        json: authed ? signedInSession("aaaaaaaa-2222-4222-8222-222222222222") : { error: { code: "unauthenticated" } },
      });
    }
    if (path === "/api/auth/sign-in") {
      submissions++;
      expect(route.request().postDataJSON()).toEqual({
        email: "overlay@example.invalid",
        password: "  inert overlay fixture  ",
      });
      await pending;
      authed = true;
      return route.fulfill({ json: { authenticated: true } });
    }
    return route.fulfill({ status: 503, json: { error: { code: "integration_unavailable" } } });
  });
  await page.goto("/settings");
  const { dialog } = await openOverlay(page);
  await dialog.getByLabel("Email", { exact: true }).fill("overlay@example.invalid");
  await dialog.getByLabel("Password", { exact: true }).fill("  inert overlay fixture  ");
  await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect.poll(() => submissions).toBe(1);
  const password = dialog.getByLabel("Password", { exact: true });
  await expect(password).toHaveValue("  inert overlay fixture  ");
  const detachedPassword = await password.elementHandle();
  const before = sessionReads;
  await dialog.getByRole("button", { name: "Close sign-in" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await detachedPassword?.evaluate((element) => (element as HTMLInputElement).value)).toBe("");
  await expect(page).toHaveURL(/\/settings$/);
  // The Sign in link became the account row. Focus returns to it, or below 1024 px (where the drawer is closed)
  // to "Open the menu".
  const accountButton = accountMenuButton(page);
  await expect(accountButton).toHaveCount(1);
  if (await menuButton(page).isVisible()) await expect(menuButton(page)).toBeFocused();
  else {
    await expect(accountButton).toBeVisible();
    await expect(accountButton).toBeFocused();
  }
  await openAccountMenu(page);
  await expect(accountMenu(page).getByRole("status")).toHaveText("Signing in…");
  await expect(accountMenu(page).getByRole("menuitem")).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  expect(sessionReads).toBe(before);
  const storage = await page.evaluate(() =>
    JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }),
  );
  expect(storage).not.toContain("overlay@example.invalid");
  expect(storage).not.toContain("inert overlay fixture");
  release();
  await expect(accountMenu(page).getByRole("menuitem", { name: "Sign out", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/settings$/);
  expect(submissions).toBe(1);
});
