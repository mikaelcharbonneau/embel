import { expect, test, type Page } from "@playwright/test";
import { DEFAULT_PROFILE_VALUES } from "../../src/domain/account-profile";
import type { SaveStyleChangesRequest } from "../../src/domain/custom-style-saving";
import type { CustomStyleDetail, CustomStyleSummary, StockPhoto } from "../../src/domain/custom-styles";
import { signedInSession, watchNormalAppErrors } from "./account-check";

// The Create a custom style screen and the Styles page: Unsplash stock (a stand-in route here), a stand-in Build
// style, and saving to the workspace through stand-ins for the /api/styles routes, which keep styles in memory. The
// routes themselves are tested in tests/server and the database functions in tests/database.

// Signed out, every API call is refused and nothing is written.
async function signedOut(page: Page) {
  const writes: string[] = [];
  await page.route("**/api/**", (route) => {
    if (route.request().method() !== "GET") writes.push(`${route.request().method()} ${route.request().url()}`);
    return route.fulfill({ status: 401, json: { error: { code: "unauthenticated" } } });
  });
  return writes;
}

// A stand-in for Embel's Unsplash search route: a few photos, filtered by the words searched. Unsplash's image
// addresses answer with a tiny picture, so nothing leaves the test.
const PHOTOS = [
  { id: "linen", alt: "linen in morning light", colour: "#efe8dc", tags: "interiors textures aesthetic" },
  { id: "window", alt: "window shadow on plaster", colour: "#e8e0d4", tags: "interiors architecture aesthetic" },
  { id: "cup", alt: "stoneware cup", colour: "#f0ebe3", tags: "ceramics objects aesthetic" },
  { id: "vase", alt: "clay vase", colour: "#d8c8b0", tags: "ceramics objects aesthetic" },
  { id: "sun", alt: "desert sun", colour: "#e8d8bc", tags: "nature landscapes aesthetic" },
];
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==",
  "base64",
);
async function stockPhotos(page: Page, answer: "photos" | 401 | 503 = "photos") {
  const searches: string[] = [];
  await page.route("https://images.unsplash.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "image/png", body: PIXEL }),
  );
  await page.route("**/api/stock/unsplash?**", (route) => {
    const query = new URL(route.request().url()).searchParams.get("query") ?? "";
    searches.push(query);
    if (answer !== "photos")
      return route.fulfill({
        status: answer,
        json: { error: { code: answer === 401 ? "unauthenticated" : "integration_unavailable" } },
      });
    const words = query.toLowerCase().split(/\s+/u);
    const photos = PHOTOS.filter((photo) => words.every((word) => `${photo.alt} ${photo.tags}`.includes(word))).map(
      (photo) => ({
        provider: "unsplash",
        id: photo.id,
        imageUrl: `https://images.unsplash.com/photo-${photo.id}?ixid=test&w=1080`,
        thumbUrl: `https://images.unsplash.com/photo-${photo.id}?ixid=test&w=400`,
        width: 1080,
        height: 1350,
        colour: photo.colour,
        alt: photo.alt,
        photographerName: "Test Photographer",
        photographerUrl: "https://unsplash.com/@test",
        photoUrl: `https://unsplash.com/photos/${photo.id}`,
        downloadLocation: `https://api.unsplash.com/photos/${photo.id}/download`,
        token: `token-${photo.id}`,
      }),
    );
    return route.fulfill({ status: 200, json: { photos, page: 1, totalPages: 1 } });
  });
  return searches;
}

const OWNER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const NOW = "2026-12-08T20:00:00.000Z";

const stockPhoto = (id: string): StockPhoto => {
  const photo = PHOTOS.find((entry) => entry.id === id)!;
  return {
    provider: "unsplash",
    id,
    imageUrl: `https://images.unsplash.com/photo-${id}?ixid=test&w=1080`,
    thumbUrl: `https://images.unsplash.com/photo-${id}?ixid=test&w=400`,
    width: 1080,
    height: 1350,
    colour: photo.colour,
    alt: photo.alt,
    photographerName: "Test Photographer",
    photographerUrl: "https://unsplash.com/@test",
    photoUrl: `https://unsplash.com/photos/${id}`,
    downloadLocation: `https://api.unsplash.com/photos/${id}/download`,
  };
};

type Fixture = {
  styles: Map<string, CustomStyleDetail>;
  /** Every write, in order: method, path and body. */
  writes: { method: string; path: string; body: unknown }[];
  /** How many writes to refuse with a 503 before answering again. */
  failWrites: number;
};

/**
 * Signed in, with stand-ins for the custom style routes. They check what the real ones check that the screen relies
 * on (the revision a save was made from, the token of a stock photo) and answer with the saved style.
 */
async function signedInWithStyles(page: Page) {
  const fixture: Fixture = { styles: new Map(), writes: [], failWrites: 0 };
  const summary = ({ style, board }: CustomStyleDetail): CustomStyleSummary => {
    const cover = board.find((item) => item.id === style.coverItemId) ?? board[0];
    return {
      id: style.id,
      name: style.name,
      description: style.description,
      status: style.status,
      palette: style.palette,
      coverUrl: !cover ? null : cover.source.kind === "stock" ? cover.source.photo.thumbUrl : cover.previewUrl,
      updatedAt: style.updatedAt,
    };
  };
  const touched = (detail: CustomStyleDetail): CustomStyleDetail => ({
    ...detail,
    style: { ...detail.style, revision: detail.style.revision + 1 },
  });
  await page.route("**/api/**", async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = url.pathname,
      method = request.method();
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/api/session") return json(signedInSession(OWNER_ID));
    if (path === "/api/account/profile")
      return json({
        profile: {
          ownerId: OWNER_ID,
          email: "fixture@example.invalid",
          revision: 0,
          updatedAt: null,
          values: DEFAULT_PROFILE_VALUES,
        },
      });
    const match = /^\/api\/styles(?:\/([^/]+))?(\/.*)?$/u.exec(path);
    if (!match) return json({}, 503);
    const [, styleId, rest = ""] = match;
    if (method !== "GET") {
      const body = request.headers()["content-type"]?.startsWith("application/json")
        ? request.postDataJSON()
        : { file: request.headers()["x-embel-file-name"], type: request.headers()["content-type"] };
      fixture.writes.push({ method, path: `${path}${url.search}`, body });
      if (fixture.failWrites > 0) {
        fixture.failWrites -= 1;
        return json({ error: { code: "service_unavailable" } }, 503);
      }
    }
    if (!styleId) {
      if (method === "GET") return json({ styles: [...fixture.styles.values()].reverse().map(summary) });
      const { id } = request.postDataJSON() as { id: string };
      const detail: CustomStyleDetail = {
        style: {
          id,
          workspaceId: OWNER_ID,
          createdBy: OWNER_ID,
          name: "Untitled style",
          description: null,
          status: "draft",
          palette: [],
          rules: [],
          stylePrompt: null,
          boardNote: null,
          coverItemId: null,
          revision: 1,
          createdAt: NOW,
          updatedAt: NOW,
        },
        board: [],
      };
      fixture.styles.set(id, detail);
      return json(detail, 201);
    }
    const detail = fixture.styles.get(styleId);
    if (!detail) return json({ error: { code: "not_found" } }, 404);
    const save = (next: CustomStyleDetail, status = 200) => {
      fixture.styles.set(styleId, touched(next));
      return json(fixture.styles.get(styleId), status);
    };
    if (/^\/items\/[^/]+\/image$/u.test(rest))
      return route.fulfill({ status: 200, contentType: "image/png", body: PIXEL });
    if (rest === "/items/stock") {
      const { id, x, y, w, z, token } = request.postDataJSON();
      const photo = stockPhoto(String(token).replace(/^token-/u, ""));
      const item = { id, source: { kind: "stock" as const, photo }, x, y, w, z, note: null, addedAt: NOW };
      return save({ ...detail, board: [...detail.board, { ...item, previewUrl: null }] }, 201);
    }
    if (rest === "/items/upload") {
      const id = url.searchParams.get("id")!;
      const place = Object.fromEntries(["x", "y", "w", "z"].map((key) => [key, Number(url.searchParams.get(key))]));
      const item = {
        id,
        source: {
          kind: "file" as const,
          origin: "upload" as const,
          fileId: id,
          name: decodeURIComponent(request.headers()["x-embel-file-name"] ?? "Picture"),
          mimeType: "image/webp" as const,
          width: 1,
          height: 1,
        },
        x: place.x!,
        y: place.y!,
        w: place.w!,
        z: place.z!,
        note: null,
        addedAt: NOW,
        previewUrl: `/api/styles/${styleId}/items/${id}/image`,
      };
      return save({ ...detail, board: [...detail.board, item] }, 201);
    }
    if (rest === "/duplicate") {
      const { id } = request.postDataJSON() as { id: string };
      const copy = { ...detail, style: { ...detail.style, id, name: `${detail.style.name} copy`, revision: 1 } };
      fixture.styles.set(id, copy);
      return json(copy, 201);
    }
    if (rest) return json({}, 503);
    if (method === "GET") return json(detail);
    if (method === "DELETE") {
      fixture.styles.delete(styleId);
      return json({ deleted: true });
    }
    const body = request.postDataJSON() as SaveStyleChangesRequest;
    if (body.expectedRevision !== null && body.expectedRevision !== detail.style.revision)
      return json({ error: { code: "style_changed" } }, 409);
    const removed = new Set(body.removeItemIds ?? []);
    const board = detail.board
      .filter((item) => !removed.has(item.id))
      .map((item) => {
        const change = body.upsertItems?.find((entry) => entry.id === item.id);
        return change
          ? { ...item, ...change, note: change.note === undefined ? item.note : change.note || null }
          : item;
      });
    return save({ style: { ...detail.style, ...body.style }, board });
  });
  return fixture;
}

const studio = (page: Page, name = "Create a custom style") => page.getByRole("dialog", { name });
const board = (page: Page, name?: string) => studio(page, name).getByRole("region", { name: "Moodboard" });
const writesTo = (fixture: Fixture, pattern: RegExp) =>
  fixture.writes.filter((write) => pattern.test(`${write.method} ${write.path}`));

test("builds a style from a moodboard and saves it to the workspace as it goes", async ({ page }, testInfo) => {
  const errors = watchNormalAppErrors(page);
  const fixture = await signedInWithStyles(page);
  const searches = await stockPhotos(page);
  const mobile = testInfo.project.name === "mobile";
  await page.goto("/styles");
  await expect(page.getByRole("list", { name: "Styles" })).not.toHaveAttribute("aria-busy");
  await page.getByRole("link", { name: /Create a custom style/u }).click();
  await expect(page).toHaveURL(/\/styles\/new$/u);
  await expect(studio(page)).toBeVisible();
  await expect(board(page).getByText("Start your moodboard")).toBeVisible();

  // Three stock images: the style is made with the first, and each one is saved with its Unsplash token.
  const build = studio(page).getByRole("button", { name: "Build style" });
  await expect(build).toBeDisabled();
  for (const name of ["Linen in morning light", "Window shadow on plaster"])
    await studio(page)
      .getByRole("button", { name: `Add to board: ${name}` })
      .click();
  await expect(studio(page).getByRole("button", { name: "On the board: Window shadow on plaster" })).toBeVisible();

  // An upload goes as the picture itself, with its name.
  await studio(page).getByRole("tab", { name: "Upload" }).click();
  await studio(page)
    .locator('input[type="file"]')
    .setInputFiles({ name: "glaze detail.png", mimeType: "image/png", buffer: PIXEL });
  await expect(board(page).getByRole("button", { name: "glaze detail.png" })).toBeVisible();
  await studio(page).getByRole("tab", { name: "Stock" }).click();
  await expect
    .poll(() => fixture.writes.map((write) => `${write.method} ${write.path.split("?")[0]}`))
    .toEqual([
      "POST /api/styles",
      expect.stringMatching(/^POST \/api\/styles\/[^/]+\/items\/stock$/u),
      expect.stringMatching(/^POST \/api\/styles\/[^/]+\/items\/stock$/u),
      expect.stringMatching(/^POST \/api\/styles\/[^/]+\/items\/upload$/u),
    ]);
  const [style] = [...fixture.styles.values()];
  expect(fixture.writes.slice(1, 3).map((write) => (write.body as { token: string }).token)).toEqual([
    "token-linen",
    "token-window",
  ]);
  expect(fixture.writes[3]?.body).toEqual({ file: "glaze%20detail.png", type: "image/png" });

  // Category and filters narrow the stock list.
  await studio(page).getByRole("group", { name: "Categories" }).getByRole("button", { name: "Ceramics" }).click();
  await expect(studio(page).getByRole("button", { name: /Clay vase$/u })).toBeVisible();
  await expect(studio(page).getByRole("button", { name: /Desert sun$/u })).toHaveCount(0);
  expect(searches).toEqual(["aesthetic", "ceramics"]);
  await expect(studio(page).getByRole("link", { name: "Test Photographer" }).first()).toHaveAttribute(
    "href",
    "https://unsplash.com/@test?utm_source=embel&utm_medium=referral",
  );
  // Photos show without their descriptions; the Unsplash credit is under the selected photo on the board.
  await expect(studio(page).getByText("Clay vase", { exact: true })).toHaveCount(0);
  await studio(page).getByRole("button", { name: "Add to board: Stoneware cup" }).click();
  await expect(board(page).getByRole("button", { name: "Stoneware cup" })).toHaveAttribute("aria-pressed", "true");
  await expect(board(page).getByText("Photo by Test Photographer on Unsplash")).toBeVisible();
  await expect(board(page).getByRole("link", { name: "Unsplash" })).toHaveAttribute(
    "href",
    "https://unsplash.com/?utm_source=embel&utm_medium=referral",
  );
  if (!mobile) {
    const tile = studio(page).getByRole("button", { name: "Add to board: Clay vase" });
    await tile.hover();
    const credit = studio(page)
      .getByRole("listitem")
      .filter({ has: page.getByRole("button", { name: "Add to board: Clay vase" }) })
      .getByText("Photo by Test Photographer on Unsplash");
    await expect(credit).toHaveCSS("opacity", "1");
    await testInfo.attach("stock", { body: await page.screenshot(), contentType: "image/png" });
  }

  // A note about the selected image is saved with it.
  const composer = studio(page).getByRole("form", { name: "Tell Embel about your moodboard" });
  await composer.getByRole("textbox", { name: "Message" }).fill("The soft glaze and the shadow");
  await composer.getByRole("textbox", { name: "Message" }).press("Enter");
  await expect(board(page).getByRole("button", { name: "Stoneware cup, has a note" })).toBeVisible();
  await expect
    .poll(() => fixture.styles.get(style!.style.id)?.board.map((item) => item.note))
    .toEqual([null, null, null, "The soft glaze and the shadow"]);
  await composer.getByRole("button", { name: "Remove this image from the message" }).click();

  if (!mobile) {
    // An image moved with the keyboard is saved where it lands, in one save.
    const linen = board(page).getByRole("button", { name: "Linen in morning light" });
    const before = fixture.styles.get(style!.style.id)!.board[0]!.x;
    await linen.focus();
    await page.keyboard.press("Shift+ArrowRight");
    await expect.poll(() => fixture.styles.get(style!.style.id)?.board[0]?.x).toBe(before + 32);
    await testInfo.attach("board", { body: await page.screenshot(), contentType: "image/png" });
  }

  // The sample rules are saved once built, edits included.
  await expect(build).toBeEnabled();
  await build.click();
  await expect(studio(page).getByRole("heading", { level: 2, name: "Linen and window" })).toBeVisible();
  await expect(studio(page).getByText(/These are example rules/u)).toBeVisible();
  await studio(page).getByRole("textbox", { name: "Logo rule 1" }).fill("A stamped monogram");
  await expect
    .poll(() => fixture.styles.get(style!.style.id)?.style.rules.find((rule) => rule.heading === "logo")?.text)
    .toBe("A stamped monogram");
  expect(fixture.styles.get(style!.style.id)?.style).toMatchObject({
    name: "Linen and window",
    status: "draft",
    stylePrompt: expect.stringContaining("The logo: a stamped monogram"),
  });
  if (!mobile) await testInfo.attach("rules", { body: await page.screenshot(), contentType: "image/png" });

  await studio(page).getByRole("button", { name: "Preview samples" }).click();
  for (const caption of ["Social post", "Poster", "Billboard"])
    await expect(studio(page).getByText(caption, { exact: true })).toBeVisible();
  await studio(page).getByRole("button", { name: "Save style" }).click();
  await expect(page).toHaveURL(/\/styles$/u);
  await expect(studio(page)).toHaveCount(0);
  await expect(page.getByText("Style saved. It’s on your Styles page.")).toBeVisible();
  expect(fixture.styles.get(style!.style.id)?.style.status).toBe("saved");

  // The Styles page lists it, and it opens again as it was left.
  const card = page.getByRole("article", { name: "Linen and window" });
  await expect(card).toContainText("Custom style");
  await card.getByRole("link", { name: "Linen and window" }).click();
  await expect(page).toHaveURL(new RegExp(`/styles/${style!.style.id}$`, "u"));
  const edit = "Edit Linen and window";
  await expect(board(page, edit).getByRole("button", { name: "Stoneware cup, has a note" })).toBeVisible();
  await expect(board(page, edit).getByRole("button", { name: "glaze detail.png" })).toBeVisible();
  await expect(studio(page, edit).getByRole("button", { name: "On the board: Clay vase" })).toHaveCount(0);
  await expect(studio(page, edit).getByRole("button", { name: "On the board: Stoneware cup" })).toBeVisible();
  const writes = fixture.writes.length;
  await studio(page, edit).getByRole("button", { name: "Close" }).click();
  await expect(page).toHaveURL(/\/styles$/u);
  expect(fixture.writes.length).toBe(writes);

  // Rename, duplicate and delete from the card's menu.
  await card.getByRole("button", { name: "Style options for Linen and window" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  const rename = page.getByRole("dialog", { name: "Rename style" });
  await rename.getByRole("textbox", { name: "Style name" }).fill("Soft clay");
  await rename.getByRole("button", { name: "Save name" }).click();
  await expect(page.getByRole("article", { name: "Soft clay" })).toBeVisible();
  expect(fixture.writes.at(-1)?.body).toEqual({ expectedRevision: null, style: { name: "Soft clay" } });
  await page.getByRole("button", { name: "Style options for Soft clay" }).click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(page.getByRole("article", { name: "Soft clay copy" })).toBeVisible();
  await page.getByRole("button", { name: "Style options for Soft clay copy" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page
    .getByRole("dialog", { name: "Delete “Soft clay copy”?" })
    .getByRole("button", { name: "Delete style" })
    .click();
  await expect(page.getByRole("article", { name: "Soft clay copy" })).toHaveCount(0);
  await expect(page.getByRole("article", { name: "Soft clay" })).toBeVisible();
  expect(writesTo(fixture, /^DELETE /u)).toHaveLength(1);

  expect(errors.pageErrors).toEqual([]);
  expect(errors.consoleErrors).toEqual([]);
});

test("keeps the changes when a save fails, and says so before leaving", async ({ page }) => {
  const fixture = await signedInWithStyles(page);
  await stockPhotos(page);
  await page.goto("/styles/new");
  await studio(page).getByRole("button", { name: "Add to board: Clay vase" }).click();
  await expect.poll(() => writesTo(fixture, /items\/stock$/u).length).toBe(1);

  fixture.failWrites = 1;
  await studio(page).getByRole("button", { name: "Add to board: Desert sun" }).click();
  await expect(studio(page).getByRole("alert")).toContainText("Couldn’t save your latest changes.");
  await studio(page).getByRole("button", { name: "Close" }).click();
  const leave = page.getByRole("dialog", { name: "Leave without saving your latest changes?" });
  await expect(leave).toBeVisible();
  await leave.getByRole("button", { name: "Keep editing" }).click();

  await studio(page).getByRole("button", { name: "Try again" }).click();
  await expect(studio(page).getByRole("alert")).toHaveCount(0);
  const [saved] = [...fixture.styles.values()];
  expect(saved?.board.map((item) => (item.source.kind === "stock" ? item.source.photo.id : null))).toEqual([
    "vase",
    "sun",
  ]);
  await studio(page).getByRole("button", { name: "Close" }).click();
  await expect(page).toHaveURL(/\/styles$/u);
  await expect(page.getByRole("article", { name: "Untitled style" })).toContainText("Draft · custom style");
});

test("asks before leaving a moodboard when signed out, where nothing can be saved", async ({ page }) => {
  const writes = await signedOut(page);
  await stockPhotos(page);
  await page.goto("/styles/new");
  await expect(studio(page)).toBeVisible();
  await expect(studio(page).getByText("Sign in to save styles")).toBeVisible();
  await studio(page).getByRole("tab", { name: "Library" }).click();
  await expect(studio(page).getByText("Sign in to add pictures from your Library.")).toBeVisible();
  await studio(page).getByRole("tab", { name: "Stock" }).click();
  for (const name of ["Clay vase", "Desert sun", "Stoneware cup"])
    await studio(page)
      .getByRole("button", { name: `Add to board: ${name}` })
      .click();
  await studio(page).getByRole("button", { name: "Build style" }).click();
  await expect(studio(page).getByRole("button", { name: "Save style" })).toBeDisabled();
  await page.keyboard.press("Escape");
  const leave = page.getByRole("dialog", { name: "Leave without saving?" });
  await expect(leave).toBeVisible();
  await leave.getByRole("button", { name: "Keep editing" }).click();
  await expect(studio(page).getByRole("heading", { level: 2, name: "Clay and desert" })).toBeVisible();
  await studio(page).getByRole("button", { name: "Close" }).click();
  await leave.getByRole("button", { name: "Leave" }).click();
  await expect(page).toHaveURL(/\/styles$/u);
  await expect(studio(page)).toHaveCount(0);
  expect(writes).toEqual([]);
});

test("explains when stock photos can't be searched", async ({ page }) => {
  await signedOut(page);
  await stockPhotos(page, 401);
  await page.goto("/styles/new");
  await expect(studio(page).getByText("Sign in to search stock photos from Unsplash.")).toBeVisible();
  // Routes added later win: now the search answers as it does before the Unsplash key is set.
  await stockPhotos(page, 503);
  await studio(page).getByRole("searchbox", { name: "Search stock photos" }).fill("olive");
  await expect(studio(page).getByText("Stock photos aren’t available right now.")).toBeVisible();
});
