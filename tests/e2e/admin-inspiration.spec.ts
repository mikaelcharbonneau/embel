import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import {
  inspirationBrands,
  inspirationLogoLibrary,
  INSPIRATION_CATALOG_VERSION,
  resolveInspirationCatalog,
  type InspirationCatalogState,
} from "../../src/domain/inspiration";
import { DEFAULT_PROFILE_VALUES } from "../../src/domain/account-profile";
import { contextSnapshotSchema } from "../../src/domain/projects";
import { accountMenu, openAccountMenu, signedInSession } from "./account-check";
// Fixture API state only; the real admin page, gallery components and client requests.
// The database rules are exercised in tests/database/admin-inspiration.test.ts and the
// routes in tests/server/admin-inspiration.test.ts.
const ownerId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  projectId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  HASH = "c".repeat(64);
// Inspiration shows in the brand conversation once Voice is finished.
const when = "2026-10-13T00:00:00Z";
const finishedVoice = contextSnapshotSchema.parse({
  description: "Explicit local inspiration fixture",
  selectedName: "Fixture",
  intake: {
    guidedInterview: {
      version: 1,
      stage: "complete",
      turns: [{ id: "slogan-turn", userMessageId: null, stage: "slogan", purpose: "propose", inputRevision: 1 }],
      answers: [{ stage: "slogan", turnId: "slogan-turn", optionIds: [], customText: null, confirmedAt: when }],
    },
  },
});
const [first, second, third] = inspirationBrands as [
  (typeof inspirationBrands)[number],
  (typeof inspirationBrands)[number],
  (typeof inspirationBrands)[number],
];

async function setup(page: Page, { admin = true, catalog = { edits: [], added: [] } as InspirationCatalogState } = {}) {
  const fixture = { catalog, requests: [] as { method: string; path: string; body: unknown }[], uploads: 0 };
  const edit = (id: string) =>
    fixture.catalog.edits.find((item) => item.referenceId === id) ?? {
      referenceId: id,
      hidden: false,
      rank: null,
      overrides: {},
    };
  const put = (next: InspirationCatalogState["edits"][number]) => {
    const kept = next.hidden || next.rank !== null || Object.keys(next.overrides).length > 0;
    fixture.catalog = {
      ...fixture.catalog,
      edits: [
        ...fixture.catalog.edits.filter((item) => item.referenceId !== next.referenceId),
        ...(kept ? [next] : []),
      ],
    };
  };
  await page.route("**/inspiration/uploads/**", async (route) =>
    route.fulfill({
      status: 200,
      contentType: "image/webp",
      body: await sharp({ create: { width: 40, height: 20, channels: 3, background: "#224466" } })
        .webp()
        .toBuffer(),
    }),
  );
  await page.route("**/api/**", async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname,
      method = request.method();
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/api/session") return json(signedInSession(ownerId));
    if (path === "/api/account/profile")
      return json({
        profile: {
          ownerId,
          email: "fixture@example.invalid",
          revision: 0,
          updatedAt: null,
          values: DEFAULT_PROFILE_VALUES,
        },
      });
    if (path === "/api/admin/access") return json({ admin });
    if (path.startsWith("/api/admin/") && !admin) return json({}, 404);
    if (path === "/api/admin/inspiration" && method === "GET") return json({ catalog: fixture.catalog });
    if (path === "/api/admin/inspiration/images" && method === "POST") {
      fixture.uploads++;
      return json(
        {
          image: `/inspiration/uploads/${HASH}.webp`,
          thumbnail: `/inspiration/uploads/${HASH}-small.webp`,
          width: 1200,
          height: 600,
          contentHash: HASH,
        },
        201,
      );
    }
    if (path === "/api/admin/inspiration" && method === "POST") {
      const body = request.postDataJSON();
      fixture.requests.push({ method, path, body });
      const id = `dddddddd-dddd-4ddd-8ddd-${String(fixture.catalog.added.length).padStart(12, "0")}`;
      const description = body.description ?? `${body.brand} logo`;
      const section = resolveInspirationCatalog(fixture.catalog).entries.filter(
        (entry) => entry.section === (body.kind === "logo" ? "logos" : "brands"),
      );
      fixture.catalog = {
        edits: [
          ...fixture.catalog.edits,
          { referenceId: id, hidden: false, rank: (section[0]?.rank ?? 0) - 1, overrides: {} },
        ],
        added: [
          ...fixture.catalog.added,
          {
            id,
            slug: `fixture-${id.slice(-4)}`,
            brand: body.brand,
            kind: body.kind === "logo" ? "logo" : "identity",
            description,
            image: body.parts[0].image.image,
            width: 1200,
            height: 600,
            contentHash: HASH,
            elements: ["logo"],
            tags: body.tags,
            availableSince: "admin.2026-11-30",
            parts: body.parts.map((part: { part: "logo"; image: object; description?: string }) => ({
              part: part.part,
              ...part.image,
              description: part.description ?? description,
            })),
          },
        ],
      };
      return json({ catalog: fixture.catalog }, 201);
    }
    if (path === "/api/admin/inspiration" && method === "PATCH") {
      const body = request.postDataJSON() as { ids: string[]; hidden?: boolean; addTags?: string[]; position?: number };
      fixture.requests.push({ method, path, body });
      const entries = resolveInspirationCatalog(fixture.catalog).entries,
        moved = entries.filter((item) => body.ids.includes(item.design.id)),
        others = entries.filter((item) => item.section === moved[0]!.section && !body.ids.includes(item.design.id));
      const at = Math.min(body.position ?? 0, others.length);
      const before = others[at - 1]?.rank,
        after = others[at]?.rank;
      moved.forEach((entry, index) =>
        put({
          ...edit(entry.design.id),
          ...(body.hidden !== undefined ? { hidden: body.hidden } : {}),
          ...(body.addTags
            ? { overrides: { ...entry.overrides, tags: [...new Set([...entry.design.tags, ...body.addTags])] } }
            : {}),
          ...(body.position !== undefined
            ? {
                rank:
                  before === undefined
                    ? (after ?? 0) - (moved.length - index)
                    : after === undefined
                      ? before + index + 1
                      : before + ((after - before) * (index + 1)) / (moved.length + 1),
              }
            : {}),
        }),
      );
      return json({ catalog: fixture.catalog });
    }
    if (path.startsWith("/api/admin/inspiration/") && method === "PATCH") {
      const id = path.split("/").at(-1)!,
        body = request.postDataJSON();
      fixture.requests.push({ method, path, body });
      const entries = resolveInspirationCatalog(fixture.catalog).entries,
        entry = entries.find((item) => item.design.id === id)!;
      const others = entries.filter((item) => item.section === entry.section && item.design.id !== id);
      const before = others[body.position - 1]?.rank,
        after = others[body.position]?.rank;
      put({
        ...edit(id),
        ...(body.hidden !== undefined ? { hidden: body.hidden } : {}),
        ...(body.overrides
          ? {
              overrides: Object.fromEntries(
                Object.entries(body.overrides as Record<string, unknown>).filter(
                  ([key, value]) =>
                    JSON.stringify(value) !== JSON.stringify((entry.base as never)[key]) && key !== "parts",
                ),
              ),
            }
          : {}),
        ...(body.position !== undefined
          ? { rank: before === undefined ? (after ?? 0) - 1 : after === undefined ? before + 1 : (before + after) / 2 }
          : {}),
      });
      return json({ catalog: fixture.catalog });
    }
    // The brand conversation that shows the gallery (as in inspiration.spec.ts).
    if (path === `/api/projects/${projectId}`)
      return json({
        project: {
          id: projectId,
          owner_id: ownerId,
          title: "Inspiration prototype",
          scope: "complete_brand",
          current_revision: 1,
          created_at: when,
          context: finishedVoice,
        },
      });
    if (path === `/api/projects/${projectId}/strategy`)
      return json({
        availability: {
          status: "available",
          operations: [{ operation: "strategy.reformulate", maximumCostMicrousd: 100000, interviewVersion: 1 }],
        },
        jobs: [],
      });
    if (path === `/api/projects/${projectId}/generations` && method === "GET") return json({ runs: [] });
    if (path === `/api/projects/${projectId}/inspiration`)
      return json({
        ownerId,
        projectId,
        projectTitle: "Inspiration prototype",
        projectScope: "complete_brand",
        projectRevision: 1,
        catalogVersion: INSPIRATION_CATALOG_VERSION,
        selectionRevision: 0,
        choices: [],
        availableReferenceIds: [...inspirationBrands, ...fixture.catalog.added].map((item) => item.id),
        ...(fixture.catalog.edits.length || fixture.catalog.added.length ? { catalog: fixture.catalog } : {}),
      });
    return json({}, 503);
  });
  return fixture;
}
const tiles = (page: Page) => page.locator(".admin-tile");
const tile = (page: Page, name: string) => tiles(page).filter({ hasText: name });
const openEditor = async (page: Page, index: number) => {
  await tiles(page).nth(index).hover();
  await tiles(page)
    .nth(index)
    .getByRole("button", { name: /^Edit / })
    .click();
};

test("an admin finds the page from the account menu and sees every brand and logo", async ({ page }) => {
  await setup(page);
  await page.goto("/settings");
  // The account menu is at the bottom of the sidebar; below 1024 px the helper opens the drawer first.
  await openAccountMenu(page);
  await accountMenu(page).getByRole("menuitem", { name: "Admin" }).click();
  await expect(page).toHaveURL(/\/admin\/inspiration$/u);
  await expect(page.getByRole("heading", { level: 1, name: "Admin" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Inspiration" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("button", { name: `Brands · ${inspirationBrands.length}` })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(tiles(page)).toHaveCount(inspirationBrands.length);
  await expect(tiles(page).first()).toContainText(first.brand);
  await page.getByRole("button", { name: `Logos · ${inspirationLogoLibrary.length}` }).click();
  await expect(tiles(page)).toHaveCount(120);
  await page.getByRole("button", { name: "Show more" }).click();
  await expect(tiles(page)).toHaveCount(240);
  await page.getByRole("searchbox", { name: "Search logos" }).fill(inspirationLogoLibrary[0]!.brand);
  await expect(tiles(page).first()).toContainText(inspirationLogoLibrary[0]!.brand);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("other accounts see no Admin link and no admin page", async ({ page }) => {
  await setup(page, { admin: false });
  await page.goto("/settings");
  await openAccountMenu(page);
  await expect(accountMenu(page).getByRole("menuitem", { name: "Settings" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Admin" })).toHaveCount(0);
  await page.goto("/admin");
  await expect(page.getByText("This page is not available to this account")).toBeVisible();
  await expect(tiles(page)).toHaveCount(0);
});

test("editing saves only what changed, and removing asks first", async ({ page }) => {
  const fixture = await setup(page);
  await page.goto("/admin/inspiration");
  await openEditor(page, 0);
  const dialog = page.getByRole("dialog", { name: first.brand });
  await dialog.getByLabel("Name").fill("Renamed Brand");
  await dialog.getByLabel(/^Position/u).fill("3");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  expect(fixture.requests.at(-1)).toMatchObject({
    method: "PATCH",
    path: `/api/admin/inspiration/${first.id}`,
    body: { overrides: { brand: "Renamed Brand", description: first.description }, position: 2 },
  });
  await expect(tiles(page).nth(0)).toContainText(second.brand);
  await expect(tiles(page).nth(1)).toContainText(third.brand);
  await expect(tiles(page).nth(2)).toContainText("Renamed Brand");
  await expect(tiles(page).nth(2)).toContainText("Edited");

  await openEditor(page, 0);
  const removal = page.getByRole("dialog", { name: second.brand });
  await removal.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(removal.getByText(`Remove ${second.brand} from the gallery?`)).toBeVisible();
  expect(fixture.requests).toHaveLength(1);
  await removal.getByRole("button", { name: "Remove from the gallery" }).click();
  expect(fixture.requests.at(-1)).toMatchObject({ body: { hidden: true } });
  await expect(removal.getByRole("button", { name: "Put back in the gallery" })).toBeVisible();
  await removal.getByRole("button", { name: "Close" }).click();
  await expect(tiles(page).nth(0)).toContainText("Removed");
  await page.getByLabel("Show").selectOption("hidden");
  await expect(tiles(page)).toHaveCount(1);
});

test("adding a logo uploads its image first and puts it first in the library", async ({ page }) => {
  const fixture = await setup(page);
  await page.goto("/admin/inspiration");
  await page.getByRole("button", { name: `Logos · ${inspirationLogoLibrary.length}` }).click();
  await page.getByRole("button", { name: "Add logo" }).click();
  const dialog = page.getByRole("dialog", { name: "Add logos" });
  await expect(dialog.getByRole("button", { name: "Add logo" })).toBeDisabled();
  await dialog.getByLabel("Logo images").setInputFiles({
    name: "north-star.png",
    mimeType: "image/png",
    buffer: await sharp({ create: { width: 64, height: 32, channels: 3, background: "#224466" } })
      .png()
      .toBuffer(),
  });
  await expect(dialog.getByText("Leave empty to use “North Star” from the file name.")).toBeVisible();
  await dialog.getByRole("button", { name: "Add logo" }).click();
  await expect(dialog).toHaveCount(0);
  expect(fixture.uploads).toBe(1);
  expect(fixture.requests.at(-1)).toMatchObject({
    method: "POST",
    body: { kind: "logo", brand: "North Star", parts: [{ part: "logo", image: { contentHash: HASH } }] },
  });
  await expect(page.getByRole("button", { name: `Logos · ${inspirationLogoLibrary.length + 1}` })).toBeVisible();
  await expect(tiles(page).first()).toContainText("North Star");
  await expect(tiles(page).first()).toContainText("Uploaded");
});

test("the gallery shows the catalog as edited: removed brands are gone and renamed ones use their new name", async ({
  page,
}) => {
  await setup(page, {
    catalog: {
      edits: [
        { referenceId: first.id, hidden: true, rank: null, overrides: {} },
        { referenceId: second.id, hidden: false, rank: null, overrides: { brand: "Renamed Brand" } },
      ],
      added: [],
    },
  });
  await page.goto(`/brands/account/${projectId}/inspiration`);
  const cards = page.locator(".inspiration-brand");
  await expect(cards.first()).toContainText("Renamed Brand");
  await expect(page.getByText(first.brand, { exact: true })).toHaveCount(0);
});

test("the X on an image removes it at once, with Undo, and the same button puts it back", async ({ page }) => {
  const fixture = await setup(page);
  await page.goto("/admin/inspiration");
  await tiles(page).first().hover();
  await page.getByRole("button", { name: `Remove ${first.brand} from the gallery` }).click();
  await expect(tile(page, first.brand)).toContainText("Removed");
  expect(fixture.requests.at(-1)).toMatchObject({ path: `/api/admin/inspiration/${first.id}`, body: { hidden: true } });
  await expect(page.getByText(`${first.brand} removed from the gallery`)).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(tile(page, first.brand)).not.toContainText("Removed");
  expect(fixture.requests.at(-1)).toMatchObject({ body: { hidden: false } });

  await tile(page, second.brand).hover();
  await page.getByRole("button", { name: `Remove ${second.brand} from the gallery` }).click();
  await expect(tile(page, second.brand)).toContainText("Removed");
  await page.getByRole("button", { name: `Put ${second.brand} back in the gallery` }).click();
  await expect(tile(page, second.brand)).not.toContainText("Removed");
  // Neither button selected the image under it.
  await expect(page.getByRole("region", { name: "Selected images" })).toHaveCount(0);
});

test("clicking selects images; the bar removes, puts back and edits them together", async ({ page }) => {
  const fixture = await setup(page);
  await page.goto("/admin/inspiration");
  const check = (name: string) => page.getByRole("checkbox", { name: new RegExp(`^${name}, position`, "u") });
  await check(first.brand).click();
  await check(third.brand).click({ modifiers: ["Shift"] });
  const bar = page.getByRole("region", { name: "Selected images" });
  await expect(bar).toContainText("3 selected");
  await expect(check(second.brand)).toBeChecked();
  await check(second.brand).click();
  await expect(bar).toContainText("2 selected");

  await bar.getByRole("button", { name: "Remove" }).click();
  const confirm = page.getByRole("dialog", { name: "Remove 2 brands from the gallery?" });
  await expect(confirm).toContainText("likes saved on them are cleared");
  expect(fixture.requests).toHaveLength(0);
  await confirm.getByRole("button", { name: "Remove 2" }).click();
  await expect(confirm).toHaveCount(0);
  expect(fixture.requests.at(-1)).toMatchObject({
    method: "PATCH",
    path: "/api/admin/inspiration",
    body: { ids: [first.id, third.id], hidden: true },
  });
  await expect(tile(page, first.brand)).toContainText("Removed");
  await expect(tile(page, third.brand)).toContainText("Removed");
  await expect(tile(page, second.brand)).not.toContainText("Removed");
  await expect(bar).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(tile(page, first.brand)).not.toContainText("Removed");

  await check(first.brand).click();
  await check(second.brand).click();
  await bar.getByRole("button", { name: "Edit" }).click();
  const editor = page.getByRole("dialog", { name: "Edit 2 brands" });
  await expect(editor.getByRole("button", { name: "Save" })).toBeDisabled();
  await editor.getByLabel("Add tags").fill("Bold, fresh");
  await editor.getByLabel("Position").selectOption("last");
  await editor.getByRole("button", { name: "Save" }).click();
  await expect(editor).toHaveCount(0);
  expect(fixture.requests.at(-1)).toMatchObject({
    body: { ids: [first.id, second.id], addTags: ["bold", "fresh"], position: 100000 },
  });
  await expect(tiles(page).nth(inspirationBrands.length - 2)).toContainText(first.brand);
  await expect(tiles(page).last()).toContainText(second.brand);
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);

  await page.getByRole("button", { name: `Select all ${inspirationBrands.length}` }).click();
  await expect(bar).toContainText(`${inspirationBrands.length} selected`);
  await bar.getByRole("button", { name: "Clear selection" }).click();
  await expect(bar).toHaveCount(0);
});

test("dragging across images selects them, and dragging selected images moves them", async ({ page, isMobile }) => {
  test.skip(isMobile, "Dragging is for a mouse; touch selects by tapping.");
  const fixture = await setup(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/admin/inspiration");
  const boxOf = async (index: number) => (await tiles(page).nth(index).boundingBox())!;
  const a = await boxOf(0),
    b = await boxOf(1);
  // From the gap left of the first image, across the first two.
  await page.mouse.move(a.x + 20, a.y + 30);
  await page.mouse.down();
  await page.mouse.move(a.x + 60, a.y + 60, { steps: 3 });
  await expect(page.locator(".admin-box")).toBeVisible();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 5 });
  await page.mouse.up();
  const bar = page.getByRole("region", { name: "Selected images" });
  await expect(bar).toContainText("2 selected");
  await expect(tiles(page).nth(0)).toHaveAttribute("data-selected", "true");
  await expect(tiles(page).nth(1)).toHaveAttribute("data-selected", "true");
  await expect(tiles(page).nth(2)).not.toHaveAttribute("data-selected", "true");
  await expect(page.locator(".admin-box")).toHaveCount(0);

  // Drag the two selected images onto the fifth: they land just before it.
  const target = await boxOf(4);
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 8 });
  await expect(tiles(page).nth(4)).toHaveAttribute("data-drop", "true");
  await page.mouse.up();
  await expect(tiles(page).nth(0)).toContainText(third.brand);
  expect(fixture.requests.at(-1)).toMatchObject({ body: { ids: [first.id, second.id], position: 2 } });
  await expect(tiles(page).nth(2)).toContainText(first.brand);
  await expect(tiles(page).nth(3)).toContainText(second.brand);
  await expect(bar).toContainText("2 selected");
});
