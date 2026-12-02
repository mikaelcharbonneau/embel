// @vitest-environment jsdom
import { sessionStandIn } from "./session-stand-in";
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BillingSummary } from "@/domain/billing";

const fixture = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/components/workspace/account-session", () => ({
  useAccountSession: () =>
    sessionStandIn({
      session: { status: "ready", userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", generation: 1 },
    }),
}));
vi.mock("@/components/workspace/account-api", async (original) => ({
  ...(await original<typeof import("@/components/workspace/account-api")>()),
  accountRequest: fixture.request,
}));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: ComponentProps<"a">) => createElement("a", props, children),
}));
import { WorkspacePlanSection } from "@/components/workspaces/workspace-plan-section";

// A workspace with a random id, never its owner's account id.
const W = "2e7b9c4d-5a1f-4c3e-8b6d-0f9a8e7c6d5b";
const plans = [
  { id: "free", name: "Free", monthlyCredits: 30, maxMembers: 1 },
  { id: "pro", name: "Pro", monthlyCredits: 150, maxMembers: 3 },
  { id: "studio", name: "Studio", monthlyCredits: 500, maxMembers: 10 },
];
const pro: BillingSummary = {
  planId: "pro",
  balance: 112,
  periodEnd: "2026-12-05T00:00:00Z",
  subscription: { planId: "pro", status: "active", cancelAtPeriodEnd: false, currentPeriodEnd: "2026-12-05T00:00:00Z" },
  plans,
  workspace: {
    id: W,
    name: "Studio North",
    memberCount: 2,
    maxMembers: 3,
    freeAllowance: false,
    monthlyCredits: 150,
  },
};
let root: Root, host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture.request.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
// The workspace Settings shows: not the one the tab works in, so the section asks for it by id.
const render = (role: "owner" | "member" = "owner") =>
  act(async () =>
    root.render(
      createElement(WorkspacePlanSection, {
        workspace: { id: W, name: "Studio North", role, first: false, memberCount: 2 },
      }),
    ),
  );
const values = () => [...host.querySelectorAll("dd")].map((node) => node.textContent);

describe("Workspace settings: Plan and credits", () => {
  it("shows the plan, the credits left of the month's credits, people of the plan's limit and the renewal day", async () => {
    fixture.request.mockResolvedValue({ billing: pro });
    await render();
    expect(host.querySelector("h2")?.textContent).toBe("Plan and credits");
    expect([...host.querySelectorAll("dt")].map((node) => node.textContent)).toEqual([
      "Plan",
      "Credits left this month",
      "People",
    ]);
    expect(values()).toEqual(["Pro", "112 of 150", "2 of 3"]);
    expect(host.textContent).toContain("The plan renews on December 5.");
    expect(host.querySelector("a")?.getAttribute("href")).toBe("/plans");
    expect(host.querySelector("a")?.textContent).toBe("Change plan");
    expect(host.textContent).not.toMatch(/\$|USD|price/i);
    expect(fixture.request).toHaveBeenCalledWith(
      "/api/billing",
      expect.anything(),
      expect.objectContaining({ workspaceId: W }),
    );
  });

  it("tells a member who can change the plan", async () => {
    fixture.request.mockResolvedValue({ billing: pro });
    await render("member");
    expect(host.textContent).toContain("Only the workspace owner can change the plan.");
    expect(host.querySelector("a")?.textContent).toBe("See plans");
  });

  it("says why a workspace on Free without the Free allowance gets no credits", async () => {
    fixture.request.mockResolvedValue({
      billing: {
        ...pro,
        planId: "free",
        balance: 0,
        subscription: null,
        workspace: { ...pro.workspace!, memberCount: 1, maxMembers: 1, monthlyCredits: 0 },
      },
    });
    await render();
    expect(values()).toEqual(["Free", "0", "1 of 1"]);
    expect(host.textContent).toContain("Free monthly credits go to each person’s first workspace only.");
    expect(host.textContent).not.toContain("New credits arrive");
  });

  it("says nobody new can join while the workspace has more people than its plan allows", async () => {
    fixture.request.mockResolvedValue({ billing: pro });
    await render();
    expect(host.textContent).not.toContain("more people than its plan allows");
    await act(async () => root.unmount());
    root = createRoot(host);
    // Back on Free after Pro: nobody was removed.
    fixture.request.mockResolvedValue({
      billing: {
        ...pro,
        planId: "free",
        balance: 0,
        subscription: null,
        workspace: { ...pro.workspace!, memberCount: 3, maxMembers: 1, monthlyCredits: 0 },
      },
    });
    await render();
    expect(values()).toEqual(["Free", "0", "3 of 1"]);
    expect(host.textContent).toContain(
      "This workspace has more people than its plan allows. Nobody is removed, but nobody new can join until it fits its plan.",
    );
  });

  it("never shows another workspace's plan, and offers Try again when the plan can't be read", async () => {
    // The server answered about another workspace (the browser moved on meanwhile).
    fixture.request.mockResolvedValueOnce({
      billing: { ...pro, workspace: { ...pro.workspace!, id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" } },
    });
    await render();
    expect(host.textContent).toContain("This workspace’s plan couldn’t be shown.");
    expect(values()).toEqual([]);
    fixture.request.mockResolvedValueOnce({ billing: pro });
    const retry = [...host.querySelectorAll("button")].find((button) => button.textContent === "Try again")!;
    await act(async () => retry.click());
    expect(values()).toEqual(["Pro", "112 of 150", "2 of 3"]);
  });
});
