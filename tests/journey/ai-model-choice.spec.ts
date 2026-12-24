import { expect, test, type Page } from "@playwright/test";
import pg from "pg";
import { createJourneyAccount } from "./prepare.mjs";
import { read } from "./requests";
import { journeyStack } from "./stack.mjs";

// Choosing the AI model that answers (docs/ai-models.md), in a real browser against this checkout's local stack.
// Claude is the stand-in in tests/journey/fake-openai.mjs, which the engine calls instead of Anthropic.
// Each test uses its own new account, so the credit counts are exact.

/** Generous bounds for one generation round, including first-time route compilation in CI. */
const GENERATION = 180_000;
/** Competitor research costs 2 credits, and Claude Opus uses twice a step's credits. */
const RESEARCH_CREDITS = 2;
const OPUS_RESEARCH_CREDITS = 4;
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
async function creditBalance(page: Page): Promise<number> {
  const response = await read(page, "/api/credits");
  expect(response.status()).toBe(200);
  return (await response.json()).credits.balance;
}
async function freshAccount(page: Page) {
  const account = await createJourneyAccount();
  await page.goto("/sign-in");
  const form = page.getByRole("form", { name: "Sign in", exact: true });
  await form.getByRole("textbox", { name: "Email" }).fill(account.email);
  await form.getByLabel("Password", { exact: true }).fill(account.password);
  await form.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).not.toHaveURL(/sign-in/u);
  await page.goto("/");
}
const picker = (page: Page) => page.getByRole("button", { name: /^AI model:/u });
async function choose(page: Page, model: string) {
  await picker(page).click();
  await page.getByRole("menu", { name: "AI model" }).getByRole("menuitemradio", { name: model }).click();
  await expect(picker(page)).toHaveText(`AI model: ${model}`);
}
async function sendFirstPrompt(page: Page) {
  await page.getByRole("textbox", { name: "Your prompt", exact: true }).fill(PROMPT);
  await page.getByRole("button", { name: "Send prompt", exact: true }).click();
  await expect(page).toHaveURL(/\/brands\/account\//u, { timeout: GENERATION });
}
const competitors = (page: Page) =>
  page.getByRole("group", { name: "Which competitors should we keep in mind?", exact: true });
const setModels = (enabled: boolean) =>
  database((client) => client.query("update fluid_private.generation_models set enabled = $1", [enabled]));

test.beforeEach(() => provider("/__reset"));
test.afterEach(async () => {
  await provider("/__reset");
  await setModels(true);
});

test("the model chosen on Home answers the first prompt, at its own credits, and stays chosen", async ({ page }) => {
  await freshAccount(page);
  const before = await creditBalance(page),
    claude = await served("claude.strategy.competitors"),
    openai = await served("strategy.competitors");

  await test.step("the menu lists Embel's default and each Claude model with what it costs", async () => {
    await expect(picker(page)).toHaveText("AI model: Embel default");
    await picker(page).click();
    const menu = page.getByRole("menu", { name: "AI model" });
    await expect(menu.getByRole("menuitemradio")).toHaveCount(4);
    await expect(menu.getByRole("menuitemradio", { name: "Embel default" })).toHaveAttribute("aria-checked", "true");
    await expect(menu.getByRole("menuitemradio", { name: "Claude Opus 5.6" })).toContainText("2× the credits");
    await expect(menu.getByRole("menuitemradio", { name: "Claude Sonnet 5.6" })).not.toContainText("credits");
    await expect(menu).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
  });

  await test.step("Claude Opus researches the competitors", async () => {
    await choose(page, "Claude Opus 5.6");
    await sendFirstPrompt(page);
    await expect(competitors(page)).toBeVisible({ timeout: GENERATION });
    expect((await served("claude.strategy.competitors")) - claude).toBe(1);
    expect(await served("strategy.competitors")).toBe(openai);
    expect(before - (await creditBalance(page))).toBe(OPUS_RESEARCH_CREDITS);
    const saved = await database((client) =>
      client.query<{ provider: string; model: string; cost: string }>(
        `select o.output->>'provider' provider, o.output->>'model' model, o.cost_microusd cost
           from public.generation_outputs o join public.generation_runs r on r.id = o.run_id
          where o.output_key = 'result' order by o.created_at desc limit 1`,
      ),
    );
    expect(saved.rows[0]).toMatchObject({ provider: "anthropic", model: "claude-opus-5-6" });
    expect(Number(saved.rows[0]!.cost)).toBeGreaterThan(0);
  });

  await test.step("the choice is still there in the conversation, after a reload and on Home", async () => {
    await expect(picker(page)).toHaveText("AI model: Claude Opus 5.6");
    // The reply box is at the bottom of the window, so its menu opens above it, whole.
    await picker(page).click();
    await expect(page.getByRole("menu", { name: "AI model" })).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await page.reload();
    await expect(picker(page)).toHaveText("AI model: Claude Opus 5.6");
    await page.goto("/");
    await expect(picker(page)).toHaveText("AI model: Claude Opus 5.6");
  });
});

test("a busy Claude is asked again by the engine, and the run is charged once", async ({ page }) => {
  await freshAccount(page);
  const before = await creditBalance(page),
    claude = await served("claude.strategy.competitors");
  await provider("/__script", { kind: "claude.strategy.competitors", outcomes: ["http500", "http500"] });
  await choose(page, "Claude Sonnet 5.6");
  await sendFirstPrompt(page);
  await expect(competitors(page)).toBeVisible({ timeout: GENERATION });
  expect((await served("claude.strategy.competitors")) - claude).toBe(1);
  expect(before - (await creditBalance(page))).toBe(RESEARCH_CREDITS);
});

test("an answer lost part way is refunded, and Try again finishes it on the same model", async ({ page }) => {
  await freshAccount(page);
  const before = await creditBalance(page),
    claude = await served("claude.strategy.competitors");
  await provider("/__script", { kind: "claude.strategy.competitors", outcomes: ["failed"] });
  await choose(page, "Claude Sonnet 5.6");
  await sendFirstPrompt(page);
  await expect(page.getByText("The competitor research didn’t finish", { exact: true })).toBeVisible({
    timeout: GENERATION,
  });
  await expect.poll(() => creditBalance(page), { timeout: 30_000 }).toBe(before);
  // Sent once: a lost answer may already have been paid for, so only the person can ask again.
  expect((await served("claude.strategy.competitors")) - claude).toBe(1);
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(competitors(page)).toBeVisible({ timeout: GENERATION });
  expect((await served("claude.strategy.competitors")) - claude).toBe(2);
  expect(before - (await creditBalance(page))).toBe(RESEARCH_CREDITS);
});

test("a model switched off meanwhile is explained, charges nothing, and Embel goes back to its default", async ({
  page,
}) => {
  await freshAccount(page);
  const before = await creditBalance(page),
    claude = await served("claude.strategy.competitors");
  await choose(page, "Claude Opus 5.6");
  await setModels(false);
  await sendFirstPrompt(page);
  await expect(page.getByText(/That AI model isn’t available right now/u).first()).toBeVisible({ timeout: GENERATION });
  expect(await creditBalance(page)).toBe(before);
  expect(await served("claude.strategy.competitors")).toBe(claude);
  // Only the default is left, so there is nothing to choose.
  await expect(picker(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Retry request", exact: true }).click();
  await expect(competitors(page)).toBeVisible({ timeout: GENERATION });
  expect(before - (await creditBalance(page))).toBe(RESEARCH_CREDITS);
});
