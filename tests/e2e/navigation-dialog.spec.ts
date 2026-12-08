import { expect, test, type Page } from "@playwright/test";
import { sidebar } from "./account-check";

// The full-height sidebar (December 1 design, docs/app-shell-and-conversation-20261201.md) replaced the floating
// navigation pill. Every destination lives in it; it collapses to icons on desktop and is a drawer below 1024 px.
// Signed out, every API answers 401, and nothing here may write.

/** Every link the signed-out sidebar offers, top to bottom, with where it goes. */
const destinations = [
  ["Embel home", "/"],
  ["New brand", "/"],
  ["Home", "/"],
  ["Projects", "/brands"],
  ["Library", "/assets"],
  ["Styles", "/styles"],
  ["Sign in", "/sign-in"],
  ["Create account", "/sign-up"],
] as const;

async function signedOut(page: Page) {
  const writes: string[] = [];
  await page.route("**/api/**", (route) => {
    if (route.request().method() !== "GET") writes.push(route.request().method());
    return route.fulfill({ status: 401, json: { error: { code: "unauthenticated" } } });
  });
  return writes;
}

/** Each destination is shown inside the sidebar, by its name, with its address; the main pages sit in its navigation. */
async function expectEveryDestination(page: Page) {
  for (const [name, href] of destinations) {
    const link = sidebar(page).getByRole("link", { name, exact: true });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", href);
  }
  const pages = sidebar(page).getByRole("navigation", { name: "Main navigation", exact: true }).getByRole("link");
  await expect(pages).toHaveCount(4);
  for (const [index, name] of ["Home", "Projects", "Library", "Styles"].entries())
    await expect(pages.nth(index)).toHaveAccessibleName(name);
  await expect(pages.nth(2)).toHaveAttribute("aria-current", "page");
}

async function documentWidth(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth);
}

test("sidebar: desktop shows every destination, and collapsing to icons keeps their names", async ({ page }) => {
  const writes = await signedOut(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/assets");
  // At desktop width the sidebar is always there: no menu button, no drawer.
  await expect(page.getByRole("button", { name: "Open the menu", exact: true })).toBeHidden();
  await expect(page.getByRole("banner")).toHaveCount(1);
  await expectEveryDestination(page);
  const collapse = sidebar(page).getByRole("button", { name: "Collapse the sidebar", exact: true });
  await expect(collapse).toHaveAttribute("aria-expanded", "true");
  expect(Math.round((await sidebar(page).boundingBox())!.width)).toBe(264);

  await collapse.click();
  const expand = sidebar(page).getByRole("button", { name: "Open the sidebar", exact: true });
  await expect(expand).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".app-shell")).toHaveAttribute("data-sidebar", "collapsed");
  const strip = (await sidebar(page).boundingBox())!;
  expect(Math.round(strip.width)).toBe(64);
  // Icons only: the labels stay as the accessible names, each icon has a tooltip, and every control fits the strip.
  await expectEveryDestination(page);
  for (const [name] of destinations) {
    const link = sidebar(page).getByRole("link", { name, exact: true });
    await expect(link).toHaveAttribute("title", name);
    const box = (await link.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(strip.x);
    expect(box.x + box.width).toBeLessThanOrEqual(strip.x + strip.width + 0.5);
  }
  // The label is clipped to nothing on screen (it remains in the accessibility tree).
  expect((await sidebar(page).getByText("Projects", { exact: true }).boundingBox())!.width).toBeLessThanOrEqual(1);
  // The page beside it takes the room the sidebar gave up.
  const main = (await page.locator("#main-content").boundingBox())!;
  expect(Math.abs(main.x - strip.x - strip.width)).toBeLessThanOrEqual(1);
  expect(await documentWidth(page)).toBeLessThanOrEqual(1280);

  // The choice is remembered on this device.
  await page.reload();
  await expect(sidebar(page).getByRole("button", { name: "Open the sidebar", exact: true })).toBeVisible();
  await expect(page.locator(".app-shell")).toHaveAttribute("data-sidebar", "collapsed");
  await sidebar(page).getByRole("button", { name: "Open the sidebar", exact: true }).click();
  await expect(sidebar(page).getByRole("button", { name: "Collapse the sidebar", exact: true })).toBeFocused();
  expect((await sidebar(page).getByText("Projects", { exact: true }).boundingBox())!.width).toBeGreaterThan(40);
  expect(Math.round((await sidebar(page).boundingBox())!.width)).toBe(264);
  expect(writes).toEqual([]);
});

test("sidebar: below 1024 px the menu opens a drawer with every destination and closes back to its button", async ({
  page,
}) => {
  const writes = await signedOut(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/assets");
  const menu = page.getByRole("button", { name: "Open the menu", exact: true });
  const close = page.getByRole("button", { name: "Close the menu", exact: true });
  const projects = sidebar(page).getByRole("link", { name: "Projects", exact: true });
  // Closed, the drawer shows nothing and the page takes the full width.
  await expect(menu).toBeVisible();
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await expect(projects).toBeHidden();
  expect(await documentWidth(page)).toBeLessThanOrEqual(390);

  const openDrawer = async () => {
    await menu.click();
    await expect(close).toBeFocused();
    await expect(page.locator(".app-shell")).toHaveAttribute("data-drawer", "open");
    // The page behind the drawer is inert while it is open.
    await expect(page.locator(".workspace-main")).toHaveAttribute("inert", "");
  };
  const expectClosed = async () => {
    await expect(close).toHaveCount(0);
    await expect(projects).toBeHidden();
    await expect(page.locator(".workspace-main")).not.toHaveAttribute("inert", "");
    await expect(menu).toBeFocused();
  };

  await openDrawer();
  await expectEveryDestination(page);
  // The drawer slides in from the left edge; measure it once it has arrived.
  await expect.poll(async () => Math.round((await sidebar(page).boundingBox())!.x)).toBe(0);
  const drawer = (await sidebar(page).boundingBox())!;
  expect(drawer.x + drawer.width).toBeLessThanOrEqual(390);
  expect(await documentWidth(page)).toBeLessThanOrEqual(390);

  await page.keyboard.press("Escape");
  await expectClosed();

  await openDrawer();
  await close.click();
  await expectClosed();

  // A press on the scrim beside the drawer closes it too.
  await openDrawer();
  await page.mouse.click((drawer.x + drawer.width + 390) / 2, 422);
  await expectClosed();

  // Following a link closes the drawer, also for the page already shown.
  await openDrawer();
  await sidebar(page).getByRole("link", { name: "Library", exact: true }).click();
  await expectClosed();
  await expect(page).toHaveURL(/\/assets$/);
  await openDrawer();
  await projects.click();
  await expect(page).toHaveURL(/\/brands$/);
  await expectClosed();
  expect(await documentWidth(page)).toBeLessThanOrEqual(390);
  expect(writes).toEqual([]);
});
