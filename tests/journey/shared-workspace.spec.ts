import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import pg from "pg";
import { captureUiEvidence } from "../e2e/ui-evidence";
import { createJourneyAccount } from "./prepare.mjs";
import { read } from "./requests";
import { journeyStack } from "./stack.mjs";

// Two people in one workspace (docs/workspaces.md): the owner invites a second account by email, the
// invitation arrives in this stack's Mailpit (the app's own mail goes there locally, never to anyone), the
// second account accepts, opens the owner's brand and works on it, paid from the workspace's credits.
// Runs with playwright.journey.config.ts after the brand journey, on the same owner account.

const PROMPT = "A weekly delivery of fresh sourdough and pastries for small offices in Montreal.";
/** Generous bounds for one generation round, including first-time route compilation in CI. */
const GENERATION = 180_000;
/** Credits of the audience step (fluid_private.generation_kinds). */
const AUDIENCE_CREDITS = 1;

const database = async <T>(run: (client: pg.Client) => Promise<T>) => {
  const client = new pg.Client({ connectionString: journeyStack().adminDatabaseUrl });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
};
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

/** The invitation link in the newest Mailpit message to this address (Mailpit's own HTTP API). */
async function invitationLink(to: string): Promise<{ url: string; subject: string }> {
  const mail = journeyStack().mailOrigin;
  let id = "";
  await expect
    .poll(
      async () => {
        const response = await fetch(`${mail}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
        const { messages } = (await response.json()) as { messages: { ID: string }[] };
        id = messages[0]?.ID ?? "";
        return messages.length;
      },
      { message: `an email to ${to} in Mailpit`, timeout: 30_000 },
    )
    .toBe(1);
  const message = (await (await fetch(`${mail}/api/v1/message/${id}`)).json()) as { Text: string; Subject: string };
  const url = message.Text.match(/https?:\/\/\S+\/invite#t=[\w-]+/u)?.[0];
  expect(url, "the email's invitation link").toBeTruthy();
  return { url: url!, subject: message.Subject };
}

test.afterEach(async ({ page }, info) => {
  await captureUiEvidence(page, info);
});

test("an invited person accepts by email, opens the shared brand and works on it with the workspace's credits", async ({
  page,
  browser,
}) => {
  const email = process.env.EMBEL_JOURNEY_EMAIL,
    password = process.env.EMBEL_JOURNEY_PASSWORD,
    ownerId = process.env.EMBEL_JOURNEY_USER_ID;
  if (!email || !password || !ownerId)
    throw new Error("Run with playwright.journey.config.ts: its global setup creates the test account.");
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  const guest = await createJourneyAccount();

  await signIn(page, email, password);
  const brand = await test.step("the owner starts a brand in their first workspace", async () => {
    await page.goto("/");
    await page.getByRole("textbox", { name: "Your prompt", exact: true }).fill(PROMPT);
    await page.getByRole("button", { name: "Send prompt", exact: true }).click();
    await expect(page).toHaveURL(/\/brands\/account\/[0-9a-f-]{36}(?:\?|$)/u, { timeout: GENERATION });
    await expect(question(page, "Which competitors should we keep in mind?")).toBeVisible({ timeout: GENERATION });
    return new URL(page.url()).pathname.split("/").at(-1)!;
  });

  await test.step("the workspace is on Pro, which has room for 3 people", async () => {
    // The brand is in the owner's first workspace (a random id since part 3, never the account's own).
    const workspace = (
      await database((client) =>
        client.query<{ id: string }>("select owner_id as id from public.projects where id = $1", [brand]),
      )
    ).rows[0]!.id;
    expect(workspace).not.toBe(ownerId);
    // Paid plans come from Stripe, which this stack doesn't run: record a Pro subscription and its paid invoice
    // with the database functions Stripe's webhook calls (src/server/billing).
    const tag = randomBytes(6).toString("hex"),
      customer = `cus_Journey${tag}`,
      subscription = `sub_Journey${tag}`;
    await database(async (client) => {
      await client.query("select public.billing_link_customer($1, $2)", [workspace, customer]);
      await client.query(
        `select public.billing_apply_subscription($1, $2, $3, 'pro', 'active', now() - interval '1 day',
                now() + interval '29 days', false, now(), null)`,
        [workspace, subscription, customer],
      );
      await client.query(
        "select public.billing_apply_invoice($1, $2, $3, 'pro', now() - interval '1 day', now() + interval '29 days')",
        [workspace, `in_Journey${tag}`, subscription],
      );
    });
  });

  await test.step("the owner invites the second account by email", async () => {
    await page.goto("/settings?tab=workspace");
    await expect(page.getByRole("tab", { name: "Workspace", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("workspace-seats")).toHaveText("1 of 3 people on the Pro plan");
    await page.getByRole("textbox", { name: "Email address", exact: true }).fill(guest.email);
    await page.getByRole("button", { name: "Send invitation", exact: true }).click();
    await expect(page.getByText(`Invitation sent to ${guest.email}. It works for 7 days.`)).toBeVisible();
    await expect(page.getByTestId("workspace-seats")).toHaveText(
      "2 of 3 people on the Pro plan, including 1 pending invitation",
    );
    await expect(page.getByRole("list", { name: "Pending invitations", exact: true })).toContainText(guest.email);
  });

  const invitation = await test.step("the email arrives with a link that names the workspace", async () => {
    const message = await invitationLink(guest.email);
    expect(message.url.startsWith(`${journeyStack().appOrigin}/invite#t=`)).toBe(true);
    return message;
  });

  const context = await browser.newContext({ baseURL: journeyStack().appOrigin });
  const second = await context.newPage();
  second.on("pageerror", (error) => pageErrors.push(error.message));
  try {
    await test.step("the second account opens the link, signs in and accepts", async () => {
      await second.goto(invitation.url);
      const heading = second.getByRole("heading", { level: 1, name: /^Join “.+”$/u });
      await expect(heading).toBeVisible();
      expect(invitation.subject).toContain((await heading.textContent())!.slice("Join “".length, -1));
      await expect(second.getByRole("button", { name: "Accept invitation" })).toHaveCount(0);
      await second.locator("main").getByRole("link", { name: "Sign in", exact: true }).click();
      const dialog = second.getByRole("dialog", { name: "Welcome back" });
      await expect(dialog.getByText("Your invitation is kept. You can accept it once you’re signed in.")).toBeVisible();
      await dialog.getByRole("textbox", { name: "Email" }).fill(guest.email);
      await dialog.getByLabel("Password", { exact: true }).fill(guest.password);
      await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
      await second.getByRole("button", { name: "Accept invitation", exact: true }).click();
      await expect(second).toHaveURL(/\/brands$/u);
    });

    await test.step("the shared brand is in their Projects and opens where the owner left it", async () => {
      const card = second.locator(`article[data-project-id="${brand}"]`);
      await expect(card).toBeVisible();
      await card.getByRole("link").click();
      await expect(second).toHaveURL(new RegExp(`/brands/account/${brand}(?:\\?|$)`, "u"));
      await expect(question(second, "Which competitors should we keep in mind?")).toBeVisible();
    });

    await test.step("they continue the brand, paid from the workspace's credits", async () => {
      const before = await creditBalance(second);
      // The owner reads the same workspace, so the same credits.
      expect(await creditBalance(page)).toBe(before);
      await question(second, "Which competitors should we keep in mind?")
        .getByRole("checkbox", { name: "Northloaf Bakery", exact: true })
        .check();
      await replyBox(second).getByRole("button", { name: "Continue to Audience", exact: true }).click();
      await expect(question(second, "Who should the brand speak to first?")).toBeVisible({ timeout: GENERATION });
      expect(before - (await creditBalance(second))).toBe(AUDIENCE_CREDITS);
      expect(await creditBalance(page)).toBe(before - AUDIENCE_CREDITS);
      // The run records who asked: the second account, in the owner's workspace.
      const asked = await database((client) =>
        client.query<{ requested_by: string }>(
          "select requested_by from public.generation_runs where project_id = $1 and kind = 'strategy.audience'",
          [brand],
        ),
      );
      expect(asked.rows).toEqual([{ requested_by: guest.userId }]);
    });

    await test.step("the owner sees them as a member and the invitation used", async () => {
      await page.reload();
      await expect(page.getByTestId("workspace-seats")).toHaveText("2 of 3 people on the Pro plan");
      const members = page.getByRole("list", { name: "Members", exact: true });
      await expect(members).toContainText(guest.email);
      await expect(page.getByRole("list", { name: "Pending invitations", exact: true })).toHaveCount(0);
    });
  } finally {
    await context.close();
  }
  expect(pageErrors).toEqual([]);
});
