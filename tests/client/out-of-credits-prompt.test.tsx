// @vitest-environment jsdom
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

vi.mock("next/link", () => ({
  default: ({ children, href, onClick, className }: ComponentProps<"a">) =>
    createElement("a", { href, className, onClick }, children),
}));
// The credits are the current workspace's; the prompt names it when the session lists it.
const fixture = vi.hoisted(() => ({ workspaceName: null as string | null }));
vi.mock("@/components/workspace/account-session", () => {
  const W = "5c0e8d1a-6b2f-4e7a-9d3c-1f4a2b6c8e90";
  return {
    useAccountSession: () => ({
      session: { status: "ready", userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", workspaceId: W, generation: 1 },
      workspaces: fixture.workspaceName
        ? [{ id: W, name: fixture.workspaceName, role: "member", first: false, memberCount: 2 }]
        : [],
    }),
  };
});
import { OutOfCreditsPrompt } from "../../src/components/billing/out-of-credits-prompt";
import { accountRequest } from "../../src/components/workspace/account-api";
import { runWithCreditsInPlace } from "../../src/components/billing/out-of-credits";

let host: HTMLDivElement;
let root: Root;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  fixture.workspaceName = null;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function refuse(status: number) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { code: "insufficient_credits", message: "x" } }), {
        status,
        headers: { "content-type": "application/json" },
      }),
    ),
  );
  await act(async () => {
    await accountRequest("/api/projects/p/generations", z.unknown(), {
      method: "POST",
      body: {},
      signal: new AbortController().signal,
    }).catch(() => undefined);
  });
}

describe("out-of-credits prompt", () => {
  it("offers the Plans page when a start is refused for lack of credits", async () => {
    act(() => root.render(createElement(OutOfCreditsPrompt, { pathname: "/brands/account/x/logo" })));
    expect(host.textContent).toBe("");
    await refuse(402);
    expect(host.textContent).toContain("You’re out of credits for this month");
    const link = host.querySelector("a");
    expect(link?.getAttribute("href")).toBe("/plans");
    expect(link?.textContent).toBe("See plans");
    // Never a cost estimate.
    expect(host.textContent).not.toMatch(/\$|cost|price/i);
  });

  it("names the workspace whose credits ran out", async () => {
    fixture.workspaceName = "My workspace";
    act(() => root.render(createElement(OutOfCreditsPrompt, { pathname: "/brands/account/x/logo" })));
    await refuse(402);
    expect(host.querySelector(".out-of-credits-title")?.textContent).toBe(
      "Out of credits in My workspace for this month",
    );
    // Set apart, so a name like "My workspace" never reads as part of the sentence.
    expect(host.querySelector(".out-of-credits-workspace")?.textContent).toBe("My workspace");
    expect(host.querySelector("a")?.getAttribute("href")).toBe("/plans");
  });

  it("stays hidden for other refusals and can be dismissed", async () => {
    act(() => root.render(createElement(OutOfCreditsPrompt, { pathname: "/" })));
    await refuse(429);
    await refuse(409);
    expect(host.textContent).toBe("");
    await refuse(402);
    const dismiss = [...host.querySelectorAll("button")].find((button) => button.textContent === "Not now")!;
    act(() => dismiss.click());
    expect(host.textContent).toBe("");
  });

  it("is not shown on the Plans page itself", async () => {
    act(() => root.render(createElement(OutOfCreditsPrompt, { pathname: "/plans" })));
    await refuse(402);
    expect(host.textContent).toBe("");
  });

  it("stays closed when the step that was refused shows the message in place, and tells that step", async () => {
    act(() => root.render(createElement(OutOfCreditsPrompt, { pathname: "/brands/account/x/logo" })));
    let outcome: { outOfCredits: boolean } | undefined;
    await act(async () => {
      outcome = await runWithCreditsInPlace(() => refuse(402));
    });
    expect(outcome?.outOfCredits).toBe(true);
    expect(host.textContent).toBe("");
    await act(async () => {
      outcome = await runWithCreditsInPlace(() => refuse(429));
    });
    expect(outcome?.outOfCredits).toBe(false);
    // Outside a step's own start, the app-wide prompt still answers.
    await refuse(402);
    expect(host.textContent).toContain("You’re out of credits for this month");
  });
});
