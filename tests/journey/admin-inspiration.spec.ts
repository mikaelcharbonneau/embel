import { randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import pg from "pg";
import sharp from "sharp";
import { captureUiEvidence } from "../e2e/ui-evidence";
import { journeyStack } from "./stack.mjs";

// The admin area against the real local stack: the admin list in the database, a real
// upload through sharp into Storage, and the image served back to the gallery
// (docs/admin.md). Runs with playwright.journey.config.ts, before the brand journey.
const database = async <T>(run: (client: pg.Client) => Promise<T>) => {
  const client = new pg.Client({ connectionString: journeyStack().adminDatabaseUrl });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
};

test.afterEach(async ({ page }, info) => {
  await captureUiEvidence(page, info);
});
test.afterAll(async () => {
  // The brand journey that follows uses the same account as an ordinary one.
  await database((client) => client.query("delete from fluid_private.app_admins"));
});

test("only a listed admin opens the admin area; an uploaded logo reaches the gallery and can be removed", async ({
  page,
}) => {
  const email = process.env.EMBEL_JOURNEY_EMAIL,
    password = process.env.EMBEL_JOURNEY_PASSWORD,
    userId = process.env.EMBEL_JOURNEY_USER_ID;
  if (!email || !password || !userId)
    throw new Error("Run with playwright.journey.config.ts: its global setup creates the test account.");
  const name = `Journey Mark ${Date.now().toString(36)}`,
    color = `#${randomBytes(3).toString("hex")}`;

  await test.step("sign in as an ordinary account: no admin page", async () => {
    await page.goto("/sign-in");
    const form = page.getByRole("form", { name: "Sign in", exact: true });
    await form.getByRole("textbox", { name: "Email" }).fill(email);
    await form.getByLabel("Password", { exact: true }).fill(password);
    await form.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).not.toHaveURL(/sign-in/u);
    await page.goto("/admin");
    await expect(page.getByText("This page is not available to this account")).toBeVisible();
    expect((await page.request.get("/api/admin/inspiration")).status()).toBe(404);
  });

  await test.step("listed as an admin: the page opens with the whole catalog", async () => {
    await database((client) => client.query("insert into fluid_private.app_admins(user_id) values ($1)", [userId]));
    await page.goto("/admin/inspiration");
    await expect(page.getByRole("heading", { level: 1, name: "Admin" })).toBeVisible();
    await expect(page.locator(".admin-tile").first()).toBeVisible();
    await page.getByRole("button", { name: /^Logos · \d+$/u }).click();
  });

  const hash = await test.step("add a logo from a picture", async () => {
    await page.getByRole("button", { name: "Add logo" }).click();
    const dialog = page.getByRole("dialog", { name: "Add logos" });
    await dialog.getByLabel("Logo images").setInputFiles({
      name: "journey-mark.png",
      mimeType: "image/png",
      // A new color each run: the stored image is named by its content, and local runs keep their data.
      buffer: await sharp({ create: { width: 1800, height: 900, channels: 4, background: color } })
        .png()
        .toBuffer(),
    });
    await dialog.getByLabel("Name").fill(name);
    await dialog.getByRole("button", { name: "Add logo" }).click();
    await expect(dialog).toHaveCount(0);
    const tile = page.locator(".admin-tile").first();
    await expect(tile).toContainText(name);
    await expect(tile).toContainText("Uploaded");
    // The stored thumbnail is a real image served by the app.
    const image = tile.locator("img");
    await expect.poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBe(480);
    const source = await image.getAttribute("src");
    expect(source).toMatch(/^\/inspiration\/uploads\/[a-f0-9]{64}-small\.webp$/u);
    const served = await page.request.get(source!);
    expect(served.headers()["content-type"]).toBe("image/webp");
    expect(served.headers()["cache-control"]).toBe("public, max-age=31536000, immutable");
    return source!.slice("/inspiration/uploads/".length, -"-small.webp".length);
  });

  await test.step("the entry is a catalog row people can like, and the catalog state lists it", async () => {
    const rows = await database((client) =>
      client.query<{ brand: string; kind: string; uploaded: boolean; hidden: boolean }>(
        `select c.descriptor->>'brand' brand, c.descriptor->>'kind' kind, e.uploaded, e.hidden
           from fluid_private.inspiration_catalog c join fluid_private.inspiration_catalog_edits e on e.reference_id=c.id
          where c.descriptor->>'contentHash'=$1`,
        [hash],
      ),
    );
    expect(rows.rows).toEqual([{ brand: name, kind: "logo", uploaded: true, hidden: false }]);
    const state = await (await page.request.get("/api/admin/inspiration")).json();
    expect(state.catalog.added.some((entry: { brand: string }) => entry.brand === name)).toBe(true);
  });

  await test.step("rename it, then remove it from the gallery", async () => {
    await page.locator(".admin-tile").first().getByRole("button").click();
    const dialog = page.getByRole("dialog", { name });
    await dialog.getByLabel("Name").fill(`${name} Renamed`);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);
    const tile = page.locator(".admin-tile").first();
    await expect(tile).toContainText(`${name} Renamed`);
    await expect(tile).toContainText("Edited");

    await tile.getByRole("button").click();
    const renamed = page.getByRole("dialog", { name: `${name} Renamed` });
    await renamed.getByRole("button", { name: "Remove", exact: true }).click();
    await renamed.getByRole("button", { name: "Remove from the gallery" }).click();
    await expect(renamed.getByRole("button", { name: "Put back in the gallery" })).toBeVisible();
    await renamed.getByRole("button", { name: "Close" }).click();
    await expect(page.locator(".admin-tile").first()).toContainText("Removed");
    const hidden = await database((client) =>
      client.query<{ hidden: boolean }>(
        `select e.hidden from fluid_private.inspiration_catalog_edits e join fluid_private.inspiration_catalog c on c.id=e.reference_id
          where c.descriptor->>'contentHash'=$1`,
        [hash],
      ),
    );
    expect(hidden.rows).toEqual([{ hidden: true }]);
  });
});
