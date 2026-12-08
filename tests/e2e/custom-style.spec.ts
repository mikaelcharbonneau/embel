import { expect, test, type Page } from "@playwright/test";
import { watchNormalAppErrors } from "./account-check";

// The Create a custom style screen: Unsplash stock (a stand-in route here), a stand-in Build style and styles kept for
// the visit. Signed out, so every other API call is refused and nothing is written.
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

const studio = (page: Page) => page.getByRole("dialog", { name: "Create a custom style" });
const board = (page: Page) => studio(page).getByRole("region", { name: "Moodboard" });

test("builds a style from a moodboard and saves it to the Styles page", async ({ page }, testInfo) => {
  const errors = watchNormalAppErrors(page);
  const writes = await signedOut(page);
  const searches = await stockPhotos(page);
  const mobile = testInfo.project.name === "mobile";
  await page.goto("/styles");
  await page.getByRole("link", { name: /Create a custom style/u }).click();
  await expect(page).toHaveURL(/\/styles\/new$/u);
  await expect(studio(page)).toBeVisible();
  await expect(board(page).getByText("Start your moodboard")).toBeVisible();

  // Three stock images: the build waits for the third.
  const build = studio(page).getByRole("button", { name: "Build style" });
  await expect(build).toBeDisabled();
  for (const name of ["Linen in morning light", "Window shadow on plaster", "Stoneware cup"])
    await studio(page)
      .getByRole("button", { name: `Add to board: ${name}` })
      .click();
  await expect(studio(page).getByRole("button", { name: "On the board: Stoneware cup" })).toBeVisible();
  await expect(board(page).getByRole("button", { name: "Stoneware cup" })).toHaveAttribute("aria-pressed", "true");

  // Category and filters narrow the stock list.
  await studio(page).getByRole("group", { name: "Categories" }).getByRole("button", { name: "Ceramics" }).click();
  await expect(studio(page).getByRole("button", { name: /Clay vase$/u })).toBeVisible();
  await expect(studio(page).getByRole("button", { name: /Desert sun$/u })).toHaveCount(0);
  expect(searches).toEqual(["aesthetic", "ceramics"]);
  await expect(studio(page).getByRole("link", { name: "Test Photographer" }).first()).toHaveAttribute(
    "href",
    "https://unsplash.com/@test?utm_source=embel&utm_medium=referral",
  );

  // A note about the selected image, then one about the whole board.
  const composer = studio(page).getByRole("form", { name: "Tell Embel about your moodboard" });
  await composer.getByRole("textbox", { name: "Message" }).fill("The soft glaze and the shadow");
  await composer.getByRole("textbox", { name: "Message" }).press("Enter");
  await expect(board(page).getByRole("button", { name: "Stoneware cup, has a note" })).toBeVisible();
  await composer.getByRole("button", { name: "Remove this image from the message" }).click();
  await expect(composer.getByRole("textbox", { name: "Message" })).toHaveAttribute(
    "placeholder",
    "What do you like about these images?",
  );

  if (!mobile) {
    // The composer minimizes to a small bar and opens again.
    await composer.getByRole("button", { name: "Minimize" }).click();
    await studio(page).getByRole("button", { name: "Open the composer" }).click();
    await expect(composer).toBeVisible();
    // An image moves with the keyboard.
    const linen = board(page).getByRole("button", { name: "Linen in morning light" });
    const before = await linen.boundingBox();
    await linen.focus();
    await page.keyboard.press("Shift+ArrowRight");
    await expect.poll(async () => (await linen.boundingBox())?.x).toBe((before?.x ?? 0) + 32);
    await testInfo.attach("board", { body: await page.screenshot(), contentType: "image/png" });
  }

  await expect(build).toBeEnabled();
  await build.click();
  await expect(studio(page).getByRole("heading", { level: 2, name: "Linen and window" })).toBeVisible();
  await expect(studio(page).getByText(/These are example rules/u)).toBeVisible();
  await expect(studio(page).getByRole("heading", { name: "Logo" })).toBeVisible();
  const level = studio(page).getByRole("button", { name: "MUST, change level" }).first();
  await level.click();
  await expect(studio(page).getByRole("button", { name: "SHOULD, change level" })).toHaveCount(6);
  await studio(page).getByRole("textbox", { name: "Logo rule 1" }).fill("A stamped monogram");
  await expect(studio(page).getByText(/The logo: a stamped monogram/u)).toBeVisible();
  await expect(studio(page).getByRole("complementary", { name: "Moodboard" })).toContainText("3 images");
  if (!mobile) await testInfo.attach("rules", { body: await page.screenshot(), contentType: "image/png" });

  // Rebuilding over edited rules asks first.
  await studio(page).getByRole("button", { name: "Rebuild from moodboard" }).click();
  await page.getByRole("dialog", { name: "Rebuild the rules?" }).getByRole("button", { name: "Keep my edits" }).click();
  await expect(studio(page).getByRole("textbox", { name: "Logo rule 1" })).toHaveValue("A stamped monogram");

  await studio(page).getByRole("button", { name: "Preview samples" }).click();
  await expect(studio(page).getByRole("heading", { name: "Preview" })).toBeVisible();
  for (const caption of ["Social post", "Poster", "Billboard"])
    await expect(studio(page).getByText(caption, { exact: true })).toBeVisible();
  if (!mobile) await testInfo.attach("preview", { body: await page.screenshot(), contentType: "image/png" });

  await studio(page).getByRole("button", { name: "Save style" }).click();
  await expect(page).toHaveURL(/\/styles$/u);
  await expect(studio(page)).toHaveCount(0);
  await expect(page.getByText("Style saved. It’s on your Styles page.")).toBeVisible();
  await expect(page.getByText("Custom style · 3 images")).toBeVisible();
  expect(writes).toEqual([]);
  expect(errors.pageErrors).toEqual([]);
  // Signed out on purpose: the session check answers 401.
  expect(errors.consoleErrors.filter((text) => !/status of 401\b/u.test(text))).toEqual([]);
});

test("asks before leaving a moodboard, and shows Library only when signed in", async ({ page }) => {
  await signedOut(page);
  await stockPhotos(page);
  await page.goto("/styles/new");
  await expect(studio(page)).toBeVisible();
  await studio(page).getByRole("tab", { name: "Library" }).click();
  await expect(studio(page).getByText("Sign in to add pictures from your Library.")).toBeVisible();
  await studio(page).getByRole("tab", { name: "Stock" }).click();
  await studio(page).getByRole("button", { name: "Add to board: Clay vase" }).click();
  await page.keyboard.press("Escape");
  const leave = page.getByRole("dialog", { name: "Leave without saving?" });
  await expect(leave).toBeVisible();
  await leave.getByRole("button", { name: "Keep editing" }).click();
  await expect(board(page).getByRole("button", { name: "Clay vase" })).toBeVisible();
  await studio(page).getByRole("button", { name: "Close" }).click();
  await leave.getByRole("button", { name: "Leave" }).click();
  await expect(page).toHaveURL(/\/styles$/u);
  await expect(studio(page)).toHaveCount(0);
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
