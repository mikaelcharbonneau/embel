import { expect, test, type Page } from "@playwright/test";
import { openSidebar, sidebar, signedInSession } from "./account-check";

// Workspaces, part 3 (docs/workspaces-part3-contract.md): the workspace switcher under the brand, on desktop
// (expanded and as the icon strip) and in the phone drawer. Synthetic same-origin responses; the person and both
// workspaces have different ids, so a mixed-up owner would show.
const PERSON = "a1a1a1a1-2222-4222-8222-2222222222a1";
const FIRST = "f1f1f1f1-2222-4222-8222-2222222222f1";
const STUDIO = "5d5d5d5d-2222-4222-8222-22222222225d";
const CREATED = "c4c4c4c4-2222-4222-8222-2222222222c4";

type Workspace = { id: string; name: string; role: "owner" | "member"; first: boolean; memberCount: number };
async function signedIn(page: Page) {
  const state = {
    saved: FIRST,
    workspaces: [
      { id: FIRST, name: "Ada’s workspace", role: "owner", first: true, memberCount: 1 },
      { id: STUDIO, name: "Studio", role: "owner", first: false, memberCount: 1 },
    ] as Workspace[],
    requests: [] as { path: string; method: string; workspace: string | null; account: string | null; body: unknown }[],
  };
  await page.route("**/api/**", async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname,
      workspace = (await request.headerValue("x-embel-workspace")) ?? null,
      body = request.postData() ? (JSON.parse(request.postData()!) as unknown) : undefined;
    state.requests.push({
      path,
      method: request.method(),
      workspace,
      account: (await request.headerValue("x-embel-account")) ?? null,
      body,
    });
    if (path === "/api/session") {
      const current = workspace && state.workspaces.some((entry) => entry.id === workspace) ? workspace : state.saved;
      return route.fulfill({ json: signedInSession(PERSON, current, state.workspaces) });
    }
    if (path === "/api/billing")
      return route.fulfill({
        json: {
          billing: {
            planId: "free",
            balance: workspace === STUDIO ? 7 : 30,
            periodEnd: "2026-12-31T00:00:00Z",
            subscription: null,
            plans: [],
          },
        },
      });
    if (path === "/api/account/profile")
      return route.fulfill({
        json: {
          profile: {
            ownerId: PERSON,
            email: "switcher-fixture@example.invalid",
            revision: 1,
            updatedAt: "2026-11-30T00:00:00Z",
            values: { fullName: "Ada Fixture", timeZone: "America/Toronto", dateFormat: "friendly" },
          },
        },
      });
    if (path === "/api/workspaces/current" && request.method() === "PUT") {
      state.saved = (body as { workspaceId: string }).workspaceId;
      return route.fulfill({ json: { workspaceId: state.saved, workspaces: state.workspaces } });
    }
    if (path === "/api/workspaces" && request.method() === "POST") {
      const created = {
        id: CREATED,
        name: (body as { name: string }).name,
        role: "owner" as const,
        first: false,
        memberCount: 1,
      };
      state.workspaces = [...state.workspaces, created];
      state.saved = CREATED;
      return route.fulfill({
        status: 201,
        json: { workspace: created, workspaceId: CREATED, workspaces: state.workspaces },
      });
    }
    return route.fulfill({ status: 404, json: { error: { code: "not_found" } } });
  });
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  return state;
}
const switcher = (page: Page) => sidebar(page).locator("[data-workspace-switcher]");
const menu = (page: Page) => page.getByRole("menu", { name: "Workspaces", exact: true });

async function switchToStudio(page: Page, state: Awaited<ReturnType<typeof signedIn>>) {
  await switcher(page).click();
  await expect(menu(page).getByRole("menuitemradio")).toHaveText(["Ada’s workspace", "Studio"]);
  await expect(menu(page).getByRole("menuitemradio", { name: "Ada’s workspace" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(menu(page).getByRole("menuitem")).toHaveText(["Create workspace", "Workspace settings"]);
  await menu(page).getByRole("menuitemradio", { name: "Studio" }).click();
  await expect(switcher(page)).toHaveAccessibleName("Workspace: Studio. Switch workspace");
  await expect.poll(() => state.saved).toBe(STUDIO);
  const put = state.requests.find((entry) => entry.path === "/api/workspaces/current")!;
  expect(put).toMatchObject({ method: "PUT", account: PERSON, body: { workspaceId: STUDIO } });
  // From now on the tab's requests name Studio, and its credits show.
  await expect
    .poll(() => state.requests.filter((entry) => entry.path === "/api/billing").at(-1)?.workspace)
    .toBe(STUDIO);
}

test("desktop: the switcher sits under the brand, lists the workspaces and switches", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "The phone drawer has its own test.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const state = await signedIn(page);
  await expect(switcher(page)).toHaveAccessibleName("Workspace: Ada’s workspace. Switch workspace");
  await expect(switcher(page)).toContainText("Ada’s workspace");
  // Under the brand row and above New brand, as wide as the sidebar's rows; sharp corners, no shadow.
  const row = (await switcher(page).boundingBox())!;
  const brand = (await sidebar(page).getByRole("link", { name: "Embel home", exact: true }).boundingBox())!;
  const newBrand = (await sidebar(page).getByRole("link", { name: "New brand", exact: true }).boundingBox())!;
  expect(row.y).toBeGreaterThan(brand.y);
  expect(row.y + row.height).toBeLessThanOrEqual(newBrand.y);
  expect(Math.abs(row.width - newBrand.width)).toBeLessThanOrEqual(1);
  expect(await switcher(page).evaluate((element) => getComputedStyle(element).borderRadius)).toBe("6px");
  expect(await switcher(page).evaluate((element) => getComputedStyle(element).boxShadow)).toBe("none");
  await switchToStudio(page, state);
  await expect(sidebar(page).getByRole("link", { name: /^7 credits left/ })).toBeVisible();

  // Create workspace: a small dialog, then the new workspace opens.
  await switcher(page).click();
  await menu(page).getByRole("menuitem", { name: "Create workspace" }).click();
  const dialog = page.getByRole("dialog", { name: "Create workspace" });
  await dialog.getByLabel("Workspace name").fill("Client work");
  await dialog.getByRole("button", { name: "Create workspace" }).click();
  await expect(dialog).toBeHidden();
  await expect(switcher(page)).toHaveAccessibleName("Workspace: Client work. Switch workspace");
  expect(state.requests.find((entry) => entry.path === "/api/workspaces")).toMatchObject({
    method: "POST",
    account: PERSON,
    body: { name: "Client work" },
  });

  // Workspace settings opens the Workspace tab of Settings.
  await switcher(page).click();
  await menu(page).getByRole("menuitem", { name: "Workspace settings" }).click();
  await expect(page.getByRole("tab", { name: "Workspace", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("Workspace name")).toHaveValue("Client work");
});

test("desktop icon strip: the initial alone, named by the workspace", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "The icon strip is a desktop layout.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const state = await signedIn(page);
  await sidebar(page).getByRole("button", { name: "Collapse the sidebar", exact: true }).click();
  await expect(page.locator(".app-shell")).toHaveAttribute("data-sidebar", "collapsed");
  await expect(switcher(page)).toHaveAccessibleName("Workspace: Ada’s workspace. Switch workspace");
  await expect(switcher(page)).toHaveAttribute("title", "Ada’s workspace");
  const shown = () => switcher(page).evaluate((element) => (element as HTMLElement).innerText.trim());
  await expect.poll(shown).toBe("A");
  const strip = (await sidebar(page).boundingBox())!;
  const row = (await switcher(page).boundingBox())!;
  expect(row.x).toBeGreaterThanOrEqual(strip.x);
  expect(row.x + row.width).toBeLessThanOrEqual(strip.x + strip.width + 0.5);
  await switchToStudio(page, state);
  await expect.poll(shown).toBe("S");
});

test("phone: the same row in the drawer switches the workspace", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "The drawer is the phone layout.");
  const state = await signedIn(page);
  await expect(switcher(page)).toBeHidden();
  await openSidebar(page);
  await expect(switcher(page)).toBeVisible();
  await expect(switcher(page)).toContainText("Ada’s workspace");
  expect((await switcher(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await switchToStudio(page, state);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );
});
