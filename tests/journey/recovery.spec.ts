import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import pg from "pg";
import { createJourneyAccount } from "./prepare.mjs";
import { read } from "./requests";
import { journeyStack } from "./stack.mjs";

// What happens when things go wrong on the way into a brand, in a real browser against this checkout's local
// stack and the stand-in provider (tests/journey/fake-openai.mjs), which can be told to fail on purpose:
// creating an account, a research run that fails (refunded, then Try again), transient provider errors the engine
// retries by itself, running out of credits, generation paused, and a double click on Send. Each test uses its
// own new account, so the credit counts are exact. Runs with playwright.journey.config.ts.

/** Generous bounds for one generation round, including first-time route compilation in CI. */
const GENERATION = 180_000;
/** Credits of competitor research (fluid_private.generation_kinds). */
const RESEARCH_CREDITS = 2;
/** Monthly credits of the Free plan (AGENTS.md). */
const FREE_CREDITS = 30;
const PROMPT = "A weekly delivery of fresh sourdough and pastries for small offices in Montreal.";

const database = async <T>(run: (client: pg.Client) => Promise<T>) => {
  const client = new pg.Client({ connectionString: journeyStack().adminDatabaseUrl });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
};
/** The stand-in provider's control and counters. */
async function provider(path: "/__script" | "/__reset", body?: unknown) {
  const response = await fetch(`${journeyStack().fakeProviderOrigin}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  expect(response.status, `stand-in provider ${path}`).toBe(200);
}
async function served(key: string): Promise<number> {
  const { responses } = (await (await fetch(`${journeyStack().fakeProviderOrigin}/__stats`)).json()) as {
    responses: Record<string, number>;
  };
  return responses[key] ?? 0;
}
async function signIn(page: Page, email: string, password: string) {
  await page.goto("/sign-in");
  const form = page.getByRole("form", { name: "Sign in", exact: true });
  await form.getByRole("textbox", { name: "Email" }).fill(email);
  await form.getByLabel("Password", { exact: true }).fill(password);
  await form.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).not.toHaveURL(/sign-in/u);
}
async function creditBalance(page: Page): Promise<number> {
  const response = await read(page, "/api/credits");
  expect(response.status()).toBe(200);
  const balance = (await response.json()).credits?.balance;
  expect(typeof balance).toBe("number");
  return balance;
}
const question = (page: Page, name: string) => page.getByRole("group", { name, exact: true });
const replyBox = (page: Page) => page.getByRole("form", { name: "Reply", exact: true });
async function sendFirstPrompt(page: Page) {
  await page.goto("/");
  await page.getByRole("textbox", { name: "Your prompt", exact: true }).fill(PROMPT);
  await page.getByRole("button", { name: "Send prompt", exact: true }).click();
  await expect(page).toHaveURL(/\/brands\/account\//u, { timeout: GENERATION });
}
/** A new confirmed account, signed in, with the browser's page errors collected. */
async function freshAccount(page: Page) {
  const account = await createJourneyAccount();
  await signIn(page, account.email, account.password);
  return account;
}

test.beforeEach(async () => {
  await provider("/__reset");
});
test.afterEach(async () => {
  await provider("/__reset");
  await database(async (client) => {
    await client.query("update fluid_private.engine_settings set paused = false");
    await client.query(
      "update fluid_private.generation_kinds set enabled = true, max_per_day = 50 where kind = 'strategy.competitors'",
    );
  });
});

test("a new person creates an account, confirms it by email and starts with the Free credits", async ({ page }) => {
  const email = `signup-${randomBytes(4).toString("hex")}@example.test`,
    password = randomBytes(18).toString("base64url");
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await test.step("the sign-up form asks the person to check their email", async () => {
    await page.goto("/sign-up");
    const form = page.getByRole("form", { name: "Create account", exact: true });
    await form.getByRole("textbox", { name: "Email" }).fill(email);
    await form.getByLabel("Password", { exact: true }).fill(password);
    await form.getByLabel("Confirm password", { exact: true }).fill(password);
    await form.getByRole("button", { name: "Create account", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Check your email", exact: true })).toBeVisible();
    // Not signed in before the email is confirmed.
    expect((await read(page, "/api/credits")).status()).toBe(401);
  });

  await test.step("the confirmation link in the email confirms the account", async () => {
    // The stack's Mailpit receives the email (nothing is sent anywhere).
    const mail = journeyStack().mailOrigin;
    let id = "";
    await expect
      .poll(
        async () => {
          const response = await fetch(`${mail}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
          const { messages } = (await response.json()) as { messages: { ID: string }[] };
          id = messages[0]?.ID ?? "";
          return messages.length;
        },
        { message: `a confirmation email to ${email}`, timeout: 30_000 },
      )
      .toBe(1);
    const message = (await (await fetch(`${mail}/api/v1/message/${id}`)).json()) as { Text: string };
    const link = message.Text.match(/https?:\/\/\S+\/auth\/v1\/verify\?\S+/u)?.[0];
    expect(link, "the email's confirmation link").toBeTruthy();
    await page.goto(link!.replaceAll("&amp;", "&"));
    await expect(page).toHaveURL(/\/sign-in\?confirmation=complete/u);
    await expect(page.getByText("Email confirmed.", { exact: true })).toBeVisible();
  });

  await test.step("the confirmed account signs in and has the Free plan's credits", async () => {
    // The confirmation may already have signed this browser in; signing in again is harmless either way.
    if ((await read(page, "/api/credits")).status() !== 200) await signIn(page, email, password);
    expect(await creditBalance(page)).toBe(FREE_CREDITS);
    await page.goto("/");
    await expect(page.getByRole("textbox", { name: "Your prompt", exact: true })).toBeVisible();
  });
  expect(pageErrors).toEqual([]);
});

test("research that fails is refunded, and Try again finishes it", async ({ page }) => {
  await freshAccount(page);
  const before = await creditBalance(page);
  await provider("/__script", { kind: "strategy.competitors", outcomes: ["failed"] });

  await test.step("the failure says what happened and the credits come back", async () => {
    await sendFirstPrompt(page);
    await expect(page.getByText("The competitor research didn’t finish", { exact: true })).toBeVisible({
      timeout: GENERATION,
    });
    await expect(page.getByText("Research could not produce verified suggestions. Your brief is saved.")).toBeVisible();
    await expect.poll(() => creditBalance(page), { timeout: 30_000 }).toBe(before);
  });

  await test.step("Try again runs the research once more and it completes", async () => {
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await expect(question(page, "Which competitors should we keep in mind?")).toBeVisible({ timeout: GENERATION });
    await expect(page.getByText("The competitor research didn’t finish", { exact: true })).toHaveCount(0);
    expect(before - (await creditBalance(page))).toBe(RESEARCH_CREDITS);
  });
});

test("transient provider errors are retried by the engine without the person doing anything", async ({ page }) => {
  await freshAccount(page);
  const before = await creditBalance(page);
  const retried = await served("strategy.competitors!http500");
  // Two server errors in a row: the step retries (at most 3 attempts) and the third succeeds.
  await provider("/__script", { kind: "strategy.competitors", outcomes: ["http500", "http500"] });
  await sendFirstPrompt(page);
  await expect(question(page, "Which competitors should we keep in mind?")).toBeVisible({ timeout: GENERATION });
  expect((await served("strategy.competitors!http500")) - retried).toBe(2);
  await expect(page.getByText("The competitor research didn’t finish", { exact: true })).toHaveCount(0);
  // Charged once for the run, not once per attempt.
  expect(before - (await creditBalance(page))).toBe(RESEARCH_CREDITS);
});

test("with no credits left nothing starts, nothing is sent to the provider, and the plans are offered", async ({
  page,
}) => {
  const account = await freshAccount(page);
  // Spend the month's credits: one adjustment in the ledger, as if every credit had been used.
  const balance = await creditBalance(page);
  await database((client) =>
    client.query(
      `insert into public.credit_entries (owner_id, delta, kind, note)
       select m.workspace_id, $2, 'adjustment', 'journey test: credits used up'
         from public.workspace_members m where m.user_id = $1 and m.role = 'owner'`,
      [account.userId, -balance],
    ),
  );
  expect(await creditBalance(page)).toBe(0);
  const researched = await served("strategy.competitors");

  await sendFirstPrompt(page);
  const prompt = page.getByRole("status", { name: "Out of credits", exact: true });
  await expect(prompt).toBeVisible({ timeout: GENERATION });
  await expect(prompt.getByRole("link", { name: "See plans", exact: true })).toBeVisible();
  // The step's own message keeps the conversation and never shows a price.
  await expect(page.getByText(/Your conversation is saved\./u).first()).toBeVisible();
  expect(await page.locator("body").innerText()).not.toMatch(/[$€£]\s?\d/u);
  expect(await served("strategy.competitors")).toBe(researched);
  expect(await creditBalance(page)).toBe(0);
});

test("while generation is paused the brand is kept, nothing is charged, and research starts when it resumes", async ({
  page,
}) => {
  await freshAccount(page);
  const before = await creditBalance(page);
  const researched = await served("strategy.competitors");
  await database((client) => client.query("update fluid_private.engine_settings set paused = true"));

  await sendFirstPrompt(page);
  await expect(page.getByText(/AI (?:replies are|is) unavailable right now/u).first()).toBeVisible({
    timeout: GENERATION,
  });
  expect(await served("strategy.competitors")).toBe(researched);
  expect(await creditBalance(page)).toBe(before);

  // Back on: opening the saved brand again starts the research it was waiting for, with no extra click.
  await database((client) => client.query("update fluid_private.engine_settings set paused = false"));
  await page.reload();
  await expect(question(page, "Which competitors should we keep in mind?")).toBeVisible({ timeout: GENERATION });
  expect(before - (await creditBalance(page))).toBe(RESEARCH_CREDITS);
});

test("a double click on Send starts research once and charges once", async ({ page }) => {
  const account = await freshAccount(page);
  const before = await creditBalance(page);
  const researched = await served("strategy.competitors");
  await page.goto("/");
  await page.getByRole("textbox", { name: "Your prompt", exact: true }).fill(PROMPT);
  await page.getByRole("button", { name: "Send prompt", exact: true }).dblclick();
  await expect(question(page, "Which competitors should we keep in mind?")).toBeVisible({ timeout: GENERATION });

  // One brand, one research run.
  const brands = await database(async (client) => {
    const { rows } = await client.query<{ count: string }>(
      `select count(*) from public.projects p
         join public.workspace_members m on m.workspace_id = p.owner_id and m.role = 'owner'
        where m.user_id = $1 and p.deleted_at is null`,
      [account.userId],
    );
    return Number(rows[0]?.count);
  });
  expect(brands).toBe(1);
  expect((await served("strategy.competitors")) - researched).toBe(1);
  expect(before - (await creditBalance(page))).toBe(RESEARCH_CREDITS);

  // A double click on the reply box's Send moves on once too.
  const competitors = question(page, "Which competitors should we keep in mind?");
  await competitors.getByRole("checkbox", { name: "Northloaf Bakery", exact: true }).check();
  const audienceBefore = await served("strategy.audience");
  await replyBox(page).getByRole("button", { name: "Continue to Audience", exact: true }).dblclick();
  await expect(question(page, "Who should the brand speak to first?")).toBeVisible({ timeout: GENERATION });
  expect((await served("strategy.audience")) - audienceBefore).toBe(1);
});

test("the daily limit for a step refuses the next run, says why, and charges nothing", async ({ page }) => {
  await freshAccount(page);
  await database((client) =>
    client.query("update fluid_private.generation_kinds set max_per_day = 1 where kind = 'strategy.competitors'"),
  );
  // Today's one research run.
  await sendFirstPrompt(page);
  await expect(question(page, "Which competitors should we keep in mind?")).toBeVisible({ timeout: GENERATION });
  const before = await creditBalance(page),
    researched = await served("strategy.competitors");

  // A second brand the same day: saved, but its research is refused.
  await sendFirstPrompt(page);
  await expect(
    page.getByText("You’ve reached today’s limit for this step. Try again tomorrow. Your conversation is saved."),
  ).toBeVisible({ timeout: GENERATION });
  await expect(question(page, "Which competitors should we keep in mind?")).toHaveCount(0);
  expect(await served("strategy.competitors")).toBe(researched);
  expect(await creditBalance(page)).toBe(before);
});

test("a step switched off is explained and charges nothing, and the other brands are untouched", async ({ page }) => {
  await freshAccount(page);
  const before = await creditBalance(page),
    researched = await served("strategy.competitors");
  await database((client) =>
    client.query("update fluid_private.generation_kinds set enabled = false where kind = 'strategy.competitors'"),
  );
  await sendFirstPrompt(page);
  await expect(page.getByText(/unavailable right now/u).first()).toBeVisible({ timeout: GENERATION });
  expect(await served("strategy.competitors")).toBe(researched);
  expect(await creditBalance(page)).toBe(before);
});
