// @vitest-environment jsdom
import { sessionStandIn } from "./session-stand-in";
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  session: {
    status: "ready",
    userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    generation: 1,
  } as Record<string, unknown>,
}));
vi.mock("next/link", () => ({
  default: ({ children, href, onClick, className }: ComponentProps<"a">) =>
    createElement("a", { href, className, onClick }, children),
}));
vi.mock("@/components/workspace/account-session", () => ({
  useAccountSession: () => sessionStandIn({ session: fixture.session }),
}));
import { PlansWorkspace, type PlansReturnState } from "@/components/billing/plans-workspace";

const plans = [
  { id: "free", name: "Free", monthlyCredits: 30 },
  { id: "pro", name: "Pro", monthlyCredits: 150 },
  { id: "studio", name: "Studio", monthlyCredits: 500 },
];
const freeSummary = { planId: "free", balance: 12, periodEnd: "2026-12-01T00:00:00Z", subscription: null, plans };
const proSummary = {
  planId: "pro",
  balance: 140,
  periodEnd: "2026-12-05T00:00:00Z",
  subscription: { planId: "pro", status: "active", cancelAtPeriodEnd: false, currentPeriodEnd: "2026-12-05T00:00:00Z" },
  plans,
};

let root: Root, host: HTMLDivElement;
let requests: { path: string; init: RequestInit }[];
let summary: unknown;
const assign = vi.fn();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  requests = [];
  summary = freeSummary;
  fixture.session = {
    status: "ready",
    userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    generation: 1,
  };
  assign.mockReset();
  vi.stubGlobal("location", { ...window.location, assign });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init: RequestInit) => {
      requests.push({ path, init });
      if (path === "/api/billing") return Response.json({ billing: summary });
      return Response.json({ url: "https://checkout.stripe.com/c/pay/cs_test_fake" });
    }),
  );
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function render(returnState: PlansReturnState = null) {
  await act(async () => root.render(createElement(PlansWorkspace, { returnState })));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}
const buttons = () => [...host.querySelectorAll("button")].map((button) => button.textContent);

describe("Plans page", () => {
  it("shows the three plans with prices and monthly credits, and the current plan", async () => {
    await render();
    const text = host.textContent ?? "";
    for (const expected of ["Free", "$0", "Pro", "$7.99", "Studio", "$27.99", "150 credits every month", "500 credits"])
      expect(text).toContain(expected);
    expect(host.querySelector('[data-selected="true"] h2')?.textContent).toBe("Free");
    expect(text).toContain("Credits left this month");
    expect(text).toContain("12");
    expect(text).toContain("New credits arrive on December 1.");
    expect(text).toContain("Recommended");
    // Each plan card holds its name, price, monthly credits and action only.
    expect(text).not.toMatch(/complete brands? a month|For people working on several brands/);
    expect(buttons()).toEqual(["Upgrade to Pro", "Upgrade to Studio"]);
    expect(host.querySelector(".e-button--primary")?.textContent).toBe("Upgrade to Pro");
  });

  it("lists what a credit buys, in credits only", async () => {
    await render();
    const rows = [...host.querySelectorAll("table tbody tr")].map((row) => row.textContent);
    expect(rows).toContain("Strategy · CompetitorsCompetitor research for your idea2");
    expect(rows).toContain("Identity · LogoSix logo concepts6");
    expect(host.textContent).toContain(
      "A complete brand with every step done once uses 19 credits, or 18 without a slogan.",
    );
    expect(host.querySelector("table")?.textContent).not.toContain("$");
  });

  it("states a zero balance in one sentence with the renewal date and the upgrade beside it", async () => {
    summary = { ...freeSummary, balance: 0 };
    await render();
    expect(host.textContent).toContain(
      "You’ve used this month’s 30 credits. New credits arrive on December 1. Your work is saved.",
    );
    expect(host.textContent).not.toContain("Credits left this month");
    const upgrade = host.querySelector<HTMLButtonElement>(".plans-out-of-credits button")!;
    expect(upgrade.textContent).toBe("Upgrade to Pro");
    await act(async () => upgrade.click());
    const checkout = requests.find((request) => request.path === "/api/billing/checkout")!;
    expect(JSON.parse(String(checkout.init.body))).toEqual({ plan: "pro" });
  });

  it("opens Checkout with one click, for the chosen plan and the signed-in account", async () => {
    await render();
    const upgrade = [...host.querySelectorAll("button")].find((button) => button.textContent === "Upgrade to Studio")!;
    await act(async () => upgrade.click());
    const checkout = requests.find((request) => request.path === "/api/billing/checkout")!;
    expect(JSON.parse(String(checkout.init.body))).toEqual({ plan: "studio" });
    expect((checkout.init.headers as Record<string, string>)["X-Embel-Account"]).toBe(fixture.session.userId);
    expect(assign).toHaveBeenCalledWith("https://checkout.stripe.com/c/pay/cs_test_fake");
  });

  it("offers Manage and Switch once subscribed", async () => {
    summary = proSummary;
    await render();
    expect(buttons()).toEqual(["Manage plan", "Cancel plan", "Switch to Studio"]);
    expect(host.textContent).toContain("If you cancel Pro, you return to Free when the month you paid for ends.");
    expect(host.textContent).toContain("Your plan renews on December 5 with 150 new credits.");
    // Cancel is quieter than Manage plan (D-076).
    const classes = (label: string) =>
      [...host.querySelectorAll("button")].find((button) => button.textContent === label)!.className;
    expect(classes("Manage plan")).toContain("e-button--secondary");
    expect(classes("Cancel plan")).toContain("e-button--quiet");
    expect(host.textContent).not.toContain("Recommended");
    const manage = [...host.querySelectorAll("button")].find((button) => button.textContent === "Manage plan")!;
    await act(async () => manage.click());
    const portal = requests.find((request) => request.path === "/api/billing/portal")!;
    expect(JSON.parse(String(portal.init.body))).toEqual({});
  });

  it("shows a switch to a smaller plan that waits for the renewal, and offers no second switch", async () => {
    summary = {
      planId: "studio",
      balance: 420,
      periodEnd: "2026-12-05T00:00:00Z",
      subscription: {
        planId: "studio",
        status: "active",
        cancelAtPeriodEnd: false,
        currentPeriodEnd: "2026-12-05T00:00:00Z",
        pendingPlanId: "pro",
      },
      plans,
    };
    await render("portal_updated");
    expect(host.textContent).toContain("Your plan change is saved. Pro starts on December 5.");
    expect(host.textContent).toContain("Your plan changes to Pro on December 5, with 150 new credits.");
    expect(host.textContent).not.toContain("renews");
    expect(host.textContent).toContain("Starts on December 5. To keep Studio, use Manage plan.");
    expect(buttons()).toEqual(["Manage plan", "Cancel plan"]);
  });

  it("says after a plan change that a larger plan's credits follow the payment and a smaller plan the renewal", async () => {
    summary = proSummary;
    await render("portal_updated");
    expect(host.textContent).toContain(
      "Your plan change is saved. A larger plan’s credits appear here once the payment is confirmed; a smaller plan starts at your next renewal.",
    );
  });

  it("opens the cancellation of the current plan with one click", async () => {
    summary = proSummary;
    await render();
    const cancel = [...host.querySelectorAll("button")].find((button) => button.textContent === "Cancel plan")!;
    await act(async () => cancel.click());
    const portal = requests.find((request) => request.path === "/api/billing/portal")!;
    expect(JSON.parse(String(portal.init.body))).toEqual({ action: "cancel" });
    expect((portal.init.headers as Record<string, string>)["X-Embel-Account"]).toBe(fixture.session.userId);
  });

  it("explains a cancellation at the period end and the return states", async () => {
    summary = { ...proSummary, subscription: { ...proSummary.subscription, cancelAtPeriodEnd: true } };
    await render("checkout_success");
    expect(buttons()).not.toContain("Cancel plan");
    expect(host.textContent).toContain("Your plan ends on December");
    expect(host.textContent).toContain("Thank you. Your Pro plan is active.");
    await act(async () => root.unmount());
    root = createRoot(host);
    summary = freeSummary;
    await render("checkout_cancelled");
    expect(host.textContent).toContain("Checkout was cancelled. Nothing was charged.");
    expect(host.querySelector(".e-message")?.getAttribute("role")).toBe("status");
  });

  it("shows a payment failure in the same inline message as the success, with Try again", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (path: string, init: RequestInit) => {
        requests.push({ path, init });
        if (path === "/api/billing") return Response.json({ billing: summary });
        return new Response(null, { status: 503 });
      }),
    );
    await render();
    const upgrade = [...host.querySelectorAll("button")].find((button) => button.textContent === "Upgrade to Pro")!;
    await act(async () => upgrade.click());
    const alert = host.querySelector('.e-message--danger[role="alert"]')!;
    expect(alert.textContent).toContain(
      "Checkout couldn’t open because payments are unavailable right now. Nothing was charged.",
    );
    expect(assign).not.toHaveBeenCalled();
    const retry = [...alert.querySelectorAll("button")].find((button) => button.textContent === "Try again")!;
    await act(async () => retry.click());
    expect(requests.filter((request) => request.path === "/api/billing/checkout")).toHaveLength(2);
  });

  it("frees the plan buttons when the browser brings the page back from Stripe as it was left", async () => {
    await render();
    const upgrade = () =>
      [...host.querySelectorAll("button")].find((button) => button.textContent === "Upgrade to Pro")!;
    const other = () =>
      [...host.querySelectorAll("button")].find((button) => button.textContent === "Upgrade to Studio")!;
    await act(async () => upgrade().click());
    expect(assign).toHaveBeenCalledOnce();
    // On the way to Stripe every plan button waits.
    expect(upgrade().getAttribute("aria-busy")).toBe("true");
    expect(other().disabled).toBe(true);
    // An ordinary page show (not a restored page) changes nothing.
    await act(async () => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false })));
    expect(other().disabled).toBe(true);
    await act(async () => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(upgrade().getAttribute("aria-busy")).toBeNull();
    expect(other().disabled).toBe(false);
    // The plan may have changed at Stripe, so it is read again.
    expect(requests.filter((request) => request.path === "/api/billing")).toHaveLength(2);
    await act(async () => other().click());
    expect(requests.filter((request) => request.path === "/api/billing/checkout")).toHaveLength(2);
  });

  describe("after returning from Checkout", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());
    const open = async () => {
      await act(async () => root.render(createElement(PlansWorkspace, { returnState: "checkout_success" })));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
    };
    const reads = () => requests.filter((request) => request.path === "/api/billing").length;
    const checkAgain = () =>
      [...host.querySelectorAll("button")].find((button) => button.textContent === "Check again");

    it("says the payment is still being confirmed when the subscription has not appeared, and offers Check again", async () => {
      await open();
      expect(host.textContent).toContain("Thank you. Your payment is being confirmed.");
      expect(checkAgain()).toBeUndefined();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15 * 2000);
      });
      expect(reads()).toBe(16);
      // It never claims the payment went through, and no longer looks like nothing happened.
      expect(host.textContent).toContain(
        "Your payment is still being confirmed, so your plan and credits here haven’t changed yet.",
      );
      expect(host.textContent).not.toContain("Thank you");
      expect(host.textContent).not.toMatch(/plan is active/u);
      expect(host.querySelector('[data-selected="true"] h2')?.textContent).toBe("Free");
      // Check again looks for it anew, and the billing summary alone confirms the plan.
      summary = proSummary;
      await act(async () => {
        checkAgain()!.click();
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(reads()).toBe(17);
      expect(host.textContent).toContain("Thank you. Your Pro plan is active.");
      expect(checkAgain()).toBeUndefined();
    });

    it("stops waiting as soon as the subscription appears", async () => {
      await open();
      summary = proSummary;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(host.textContent).toContain("Thank you. Your Pro plan is active.");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(reads()).toBe(2);
    });

    it("does not call a payment confirmed when the plan can't be read", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (path: string, init: RequestInit) => {
          requests.push({ path, init });
          return new Response(null, { status: 500 });
        }),
      );
      await open();
      expect(host.textContent).toContain("Your payment is still being confirmed");
      expect(host.textContent).toContain("Your plan can’t be shown right now.");
      expect(host.textContent).not.toContain("Thank you");
      // One way to look again, not two.
      expect(checkAgain()).toBeUndefined();
      expect([...host.querySelectorAll("button")].map((button) => button.textContent)).toContain("Try again");
    });
  });

  it("offers a signed-out visitor account creation and never calls the billing API", async () => {
    fixture.session = { status: "signed_out", generation: 1 };
    await render();
    // Sign in stays in the navigation; the page does not repeat it.
    expect([...host.querySelectorAll("a")].map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["Create free account", "/sign-up"],
      ["Create account to choose Pro", "/sign-up"],
      ["Create account to choose Studio", "/sign-up"],
    ]);
    expect(requests).toEqual([]);
  });
});
