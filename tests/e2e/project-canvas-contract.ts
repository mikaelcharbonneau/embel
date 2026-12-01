import { expect, test, type Page } from "@playwright/test";

/**
 * The project canvas fills the main area beside the sidebar (December 1 shell). The old project bars were removed
 * rather than hidden, and there is no top bar: the canvas starts at the top of the main area. Below 1024 px the
 * sidebar is a closed drawer and the main area keeps clear of the "Open the menu" button at its top left.
 */
export async function expectProjectCanvas(page: Page) {
  await expect(
    page.locator(".project-workspace-header, .project-stage-navigation, .logo-journey-navigation"),
  ).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Project stages", exact: true })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Logo and identity pages", exact: true })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Brand journey", exact: true })).toHaveCount(0);
  // The sidebar is the only banner: no project bar or top bar sits over the canvas. Below 1024 px it is a closed
  // drawer, hidden from the accessibility tree until opened, so hidden banners count too.
  await expect(page.getByRole("banner", { includeHidden: true })).toHaveCount(1);
  await expect(page.locator("header#app-sidebar")).toHaveCount(1);
  const owned = await page.locator(".project-workspace").count();
  const shell = page.locator(owned ? ".project-workspace" : ".project-strategy-workspace"),
    content = owned ? page.locator(".project-workspace-content") : shell;
  await expect(shell).toBeVisible();
  await expect(content).toBeVisible();
  const bounds = (await shell.boundingBox())!,
    canvas = (await content.boundingBox())!,
    main = await page.locator("#main-content").evaluate((element) => {
      const box = element.getBoundingClientRect(),
        style = getComputedStyle(element);
      return {
        top: box.top + parseFloat(style.paddingTop),
        left: box.left + parseFloat(style.paddingLeft),
        right: box.right - parseFloat(style.paddingRight),
      };
    }),
    drawer = await page.getByRole("button", { name: "Open the menu", exact: true }).isVisible(),
    sidebar = drawer ? null : await page.locator("header#app-sidebar").boundingBox();
  expect(bounds.width).toBeGreaterThan(0);
  expect(canvas.height).toBeGreaterThan(0);
  expect(Math.abs(bounds.y - main.top)).toBeLessThanOrEqual(1);
  expect(Math.abs(bounds.x - main.left)).toBeLessThanOrEqual(1);
  expect(Math.abs(bounds.x + bounds.width - main.right)).toBeLessThanOrEqual(1);
  // Beside the sidebar on desktop; the full window width when the sidebar is a closed drawer.
  if (sidebar) expect(Math.abs(main.left - sidebar.x - sidebar.width)).toBeLessThanOrEqual(1);
  else expect(main.left).toBeLessThanOrEqual(1);
  // Existing actionable notices may precede the canvas; deleted bars reserve no space.
  const noticeBottom = await shell.evaluate((element) =>
    Math.max(
      element.getBoundingClientRect().top,
      ...Array.from(element.children)
        .filter((child) => child.classList.contains("project-read-notice"))
        .map((child) => child.getBoundingClientRect().bottom),
    ),
  );
  expect(Math.abs(canvas.y - noticeBottom)).toBeLessThanOrEqual(1);
  expect(Math.abs(canvas.y + canvas.height - bounds.y - bounds.height)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );
  await test.info().attach("project-canvas-geometry", {
    contentType: "application/json",
    body: Buffer.from(
      JSON.stringify(
        {
          route: new URL(page.url()).pathname,
          viewport: page.viewportSize(),
          sidebar,
          main,
          shell: bounds,
          content: canvas,
          noticeBottom,
          documentWidth: await page.evaluate(() => document.documentElement.scrollWidth),
          removedBarCount: 0,
        },
        null,
        2,
      ),
    ),
  });
  return { shell: bounds, content: canvas };
}
