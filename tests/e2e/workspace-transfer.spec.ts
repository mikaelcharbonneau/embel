import { expect, test, type Page } from "@playwright/test";
import { openSidebar, signedInSession, sidebar } from "./account-check";
import { captureUiEvidence } from "./ui-evidence";

// Workspaces, part 6 (docs/workspaces.md): Settings → Workspace → Transfer ownership, in the place part 3's panel keeps
// for it. Synthetic same-origin responses; the person, the member and the workspaces all have different ids.
const PERSON = "a6a6a6a6-2222-4222-8222-2222222222a6";
const MEMBER = "c6c6c6c6-2222-4222-8222-2222222222c6";
const FIRST = "f6f6f6f6-2222-4222-8222-2222222222f6";
const STUDIO = "56565656-2222-4222-8222-222222222256";

type Workspace = { id: string; name: string; role: "owner" | "member"; first: boolean; memberCount: number };

async function signedIn(page: Page) {
  const state = {
    workspaces: [
      { id: FIRST, name: "Ada’s workspace", role: "owner", first: true, memberCount: 1 },
      { id: STUDIO, name: "Studio", role: "owner", first: false, memberCount: 2 },
    ] as Workspace[],
    requests: [] as { path: string; method: string; account: string | null; body: unknown }[],
  };
  await page.route("**/api/**", async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname,
      body = request.postData() ? (JSON.parse(request.postData()!) as unknown) : undefined;
    state.requests.push({
      path,
      method: request.method(),
      account: (await request.headerValue("x-embel-account")) ?? null,
      body,
    });
    if (path === "/api/session") return route.fulfill({ json: signedInSession(PERSON, STUDIO, state.workspaces) });
    if (path === "/api/billing")
      return route.fulfill({
        json: {
          billing: { planId: "free", balance: 30, periodEnd: "2026-12-31T00:00:00Z", subscription: null, plans: [] },
        },
      });
    if (path === "/api/account/profile")
      return route.fulfill({
        json: {
          profile: {
            ownerId: PERSON,
            email: "transfer-fixture@example.invalid",
            revision: 1,
            updatedAt: "2026-12-01T00:00:00Z",
            values: { fullName: "Ada Fixture", timeZone: "America/Toronto", dateFormat: "friendly" },
          },
        },
      });
    // Part 5's Members section, above Transfer ownership.
    if (path === `/api/workspaces/${STUDIO}/members` && request.method() === "GET") {
      const role = state.workspaces.find((entry) => entry.id === STUDIO)!.role;
      return route.fulfill({
        json: {
          workspace: { id: STUDIO, name: "Studio", role },
          plan: { id: "pro", name: "Pro" },
          seats: { members: 2, pending: 0, limit: 3 },
          members: [
            {
              userId: role === "owner" ? PERSON : MEMBER,
              name: role === "owner" ? "Ada Fixture" : "Cy Member",
              email: role === "owner" ? "transfer-fixture@example.invalid" : "cy-fixture@example.invalid",
              role: "owner",
              joinedAt: "2026-12-01T00:00:00Z",
            },
            {
              userId: role === "owner" ? MEMBER : PERSON,
              name: role === "owner" ? "Cy Member" : "Ada Fixture",
              email: role === "owner" ? "cy-fixture@example.invalid" : "transfer-fixture@example.invalid",
              role: "member",
              joinedAt: "2026-12-02T00:00:00Z",
            },
          ],
          invitations: role === "owner" ? [] : null,
          link: null,
        },
      });
    }
    if (path === `/api/workspaces/${STUDIO}/transfer` && request.method() === "GET")
      return route.fulfill({
        json: { members: [{ userId: MEMBER, email: "cy-fixture@example.invalid", name: "Cy Member" }] },
      });
    if (path === `/api/workspaces/${STUDIO}/transfer` && request.method() === "POST") {
      state.workspaces = state.workspaces.map((entry) =>
        entry.id === STUDIO ? { ...entry, role: "member" as const } : entry,
      );
      return route.fulfill({
        json: { workspaceId: STUDIO, ownerId: MEMBER, freeAllowanceEnded: false, workspaces: state.workspaces },
      });
    }
    return route.fulfill({ status: 404, json: { error: { code: "not_found" } } });
  });
  await page.goto("/settings?tab=workspace");
  await expect(page.getByRole("tab", { name: "Workspace", exact: true })).toHaveAttribute("aria-selected", "true");
  return state;
}

test.afterEach(async ({ page }, info) => captureUiEvidence(page, info));

test("Settings → Workspace: the owner hands a shared workspace to a member and stays a member", async ({ page }) => {
  const state = await signedIn(page);
  const section = page.locator("section").filter({ has: page.getByRole("heading", { name: "Transfer ownership" }) });
  await expect(section.getByText("Make another member the owner of Studio. You stay a member.")).toBeVisible();
  const transfer = section.getByRole("button", { name: "Transfer ownership", exact: true });
  await expect(transfer).toBeDisabled();
  await section.getByLabel("New owner").selectOption(MEMBER);
  await transfer.click();

  const dialog = page.getByRole("dialog", { name: "Make Cy Member the owner?" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("You stay a member and keep working on its brands.");
  await dialog.getByRole("button", { name: "Transfer ownership", exact: true }).click();

  await expect(page.getByText("Cy Member is now the owner of Studio. You’re a member.")).toBeVisible();
  await expect(dialog).toHaveCount(0);
  // A member: no transfer, no rename, no deletion of the workspace.
  await expect(page.getByRole("heading", { name: "Transfer ownership" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Delete workspace" })).toHaveCount(0);
  // Members reads the workspace again: no owner controls are left.
  await expect(page.getByRole("button", { name: "Send invitation" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Remove/u })).toHaveCount(0);
  const post = state.requests.find((entry) => entry.method === "POST")!;
  expect(post).toMatchObject({
    path: `/api/workspaces/${STUDIO}/transfer`,
    account: PERSON,
    body: { newOwnerId: MEMBER },
  });
  // The switcher still shows the workspace: the person stays in it.
  await openSidebar(page);
  await expect(sidebar(page).locator("[data-workspace-switcher]")).toHaveAccessibleName(
    "Workspace: Studio. Switch workspace",
  );
});
