import { test, expect, type Page, type Route } from "@playwright/test";

// Workspaces, part 5: the /invite page (docs/workspace-invitations.md) with synthetic same-origin responses only. No
// database, no email. The full invite → email → accept journey with Mailpit is part 7.
const person = "aaaaaaaa-5555-4555-8555-555555555555";
const first = "bbbbbbbb-5555-4555-8555-555555555555";
const joined = "cccccccc-5555-4555-8555-555555555555";
const token = "E2e_invitation_token_synthetic".padEnd(43, "z");
// A week from the run, not a fixed day: the browser keeps an open invitation only until it expires.
const inAWeek = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

type Fixture = {
  signedIn: boolean;
  preview: Record<string, unknown>;
  accept: { status: number; body: unknown };
  calls: { path: string; method: string; body: string | null; headers: Record<string, string> }[];
};

const reply = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

async function open(page: Page, over: Partial<Fixture> = {}) {
  const fixture: Fixture = {
    signedIn: false,
    preview: {
      kind: "email",
      state: "open",
      workspaceName: "Studio North",
      inviterName: "Ada Lovelace",
      sentTo: "g•••@e•••.test",
      expiresAt: inAWeek,
    },
    accept: { status: 200, body: { workspace: { id: joined, name: "Studio North" }, alreadyMember: false } },
    calls: [],
    ...over,
  };
  const workspaces = (withJoined: boolean) => ({
    workspaceId: withJoined ? joined : first,
    workspaces: [
      { id: first, name: "My workspace", role: "owner", first: true, memberCount: 1 },
      ...(withJoined ? [{ id: joined, name: "Studio North", role: "member", first: false, memberCount: 2 }] : []),
    ],
  });
  let joinedYet = false;
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    fixture.calls.push({ path, method: request.method(), body: request.postData(), headers: request.headers() });
    if (path === "/api/session")
      return fixture.signedIn
        ? reply(route, { user: { id: person }, ...workspaces(joinedYet) })
        : reply(route, { error: { code: "unauthenticated" } }, 401);
    if (path === "/api/invitations/preview") return reply(route, { invitation: fixture.preview });
    if (path === "/api/invitations/accept") {
      if (fixture.accept.status === 200) joinedYet = true;
      return reply(route, fixture.accept.body, fixture.accept.status);
    }
    if (path === "/api/workspaces") return reply(route, workspaces(joinedYet));
    // Anything else (the sidebar's credits, a page's lists) is unavailable: never "signed out" for a signed-in tab.
    if (!fixture.signedIn) return reply(route, { error: { code: "unauthenticated" } }, 401);
    return reply(route, { error: { code: "integration_unavailable" } }, 503);
  });
  await page.goto(`/invite#t=${token}`);
  return { fixture, errors };
}

const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);

test("signed out: shows the invitation, keeps the token out of the address and offers sign-in", async ({
  page,
}, testInfo) => {
  const { fixture, errors } = await open(page);
  await expect(page.getByRole("heading", { name: "Join “Studio North”", level: 1 })).toBeVisible();
  await expect(page.getByText("Ada Lovelace invited you to join the workspace “Studio North” on Embel.")).toBeVisible();
  await expect(page.getByText("This invitation is for g•••@e•••.test.")).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
  const previews = fixture.calls.filter((call) => call.path === "/api/invitations/preview");
  expect(previews.length).toBeGreaterThan(0);
  for (const call of fixture.calls) expect(call.path).not.toContain(token);
  expect(JSON.parse(previews[0]!.body!)).toEqual({ token });
  await expect(page.getByRole("button", { name: "Accept invitation" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Create account", exact: true }).last()).toHaveAttribute(
    "href",
    "/sign-up",
  );
  await noSideScroll(page);
  await page.screenshot({ path: testInfo.outputPath("invite-signed-out.png"), scale: "css" });
  // Sign in opens over the page and says the invitation is kept.
  await page.locator("main").getByRole("link", { name: "Sign in", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Welcome back" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Your invitation is kept. You can accept it once you’re signed in.")).toBeVisible();
  expect(await page.evaluate(() => window.localStorage.getItem("embel.invitation.v1"))).toContain(token);
  expect(errors).toEqual([]);
});

test("signed in: accepts with the person fence, moves into the workspace and opens Projects", async ({ page }) => {
  const { fixture } = await open(page, { signedIn: true });
  const accept = page.getByRole("button", { name: "Accept invitation" });
  await expect(accept).toBeVisible();
  await noSideScroll(page);
  await accept.click();
  await expect(page).toHaveURL(/\/brands$/u);
  const call = fixture.calls.find((entry) => entry.path === "/api/invitations/accept")!;
  expect(call.method).toBe("POST");
  expect(JSON.parse(call.body!)).toEqual({ token });
  expect(call.headers["x-embel-account"]).toBe(person);
  expect(await page.evaluate(() => window.localStorage.getItem("embel.invitation.v1"))).toBeNull();
});

test("a wrong account is told which address, masked, and can sign out with the invitation kept", async ({ page }) => {
  await open(page, { signedIn: true, accept: { status: 403, body: { error: { code: "invitation_wrong_email" } } } });
  await page.getByRole("button", { name: "Accept invitation" }).click();
  await expect(
    page.getByText("This invitation was sent to g•••@e•••.test, and you’re signed in with another email address.", {
      exact: false,
    }),
  ).toBeVisible();
  await expect(page.locator("main").getByRole("button", { name: "Sign out", exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.localStorage.getItem("embel.invitation.v1"))).toContain(token);
});

for (const [state, label, text] of [
  ["expired", "an expired invitation", "This invitation has expired. Ask Ada Lovelace for a new one."],
  ["revoked", "a cancelled invitation", "This invitation was cancelled. Ask Ada Lovelace for a new one."],
  ["used", "a used invitation", "This invitation has already been used."],
  ["full", "an invitation to a full workspace", "“Studio North” has no free place on its plan right now."],
] as const) {
  test(`${label} says so, with no Accept`, async ({ page }) => {
    await open(page, {
      signedIn: true,
      preview: {
        // Only an email invitation is used up; a link works until it expires.
        kind: state === "used" ? "email" : "link",
        state,
        workspaceName: "Studio North",
        inviterName: "Ada Lovelace",
        sentTo: state === "used" ? "g•••@e•••.test" : null,
        expiresAt: inAWeek,
      },
    });
    await expect(page.getByText(text, { exact: false })).toBeVisible();
    await expect(page.getByRole("button", { name: "Accept invitation" })).toHaveCount(0);
    await noSideScroll(page);
  });
}
