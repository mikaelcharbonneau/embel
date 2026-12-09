import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { expireOpenCheckouts, startCheckout, startPortal } from "@/server/billing/sessions";
import type { BillingOwnerState, BillingStore } from "@/server/billing/store";
import type { StripeClient } from "@/server/billing/stripe";
import { ApiError } from "@/server/http/errors";

// Obvious fakes only: no Stripe key, no network.
function fakeStripe(open: string[], hasMore = false) {
  const sessions = {
    list: vi.fn(async () => ({ data: open.map((id) => ({ id })), has_more: hasMore })),
    expire: vi.fn(async (id: string) => ({ id, status: "expired" })),
    retrieve: vi.fn(async (id: string) => ({ id, status: "open" })),
  };
  return { sessions, client: { checkout: { sessions } } as unknown as StripeClient };
}
async function refusal(run: Promise<unknown>) {
  const error = await run.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(ApiError);
  return (error as ApiError).code;
}

describe("closing earlier Checkout pages", () => {
  it("asks Stripe for the customer's open pages only and expires each one", async () => {
    const { sessions, client } = fakeStripe(["cs_test_a", "cs_test_b"]);
    await expireOpenCheckouts(client, "cus_Existing");
    expect(sessions.list).toHaveBeenCalledWith({ customer: "cus_Existing", status: "open", limit: 100 });
    expect(sessions.expire.mock.calls.map(([id]) => id)).toEqual(["cs_test_a", "cs_test_b"]);
    expect(sessions.retrieve).not.toHaveBeenCalled();
  });

  it("does nothing when no page is open", async () => {
    const { sessions, client } = fakeStripe([]);
    await expireOpenCheckouts(client, "cus_Existing");
    expect(sessions.expire).not.toHaveBeenCalled();
  });

  it("accepts a page that expired by itself in the meantime and goes on to the next", async () => {
    const { sessions, client } = fakeStripe(["cs_test_a", "cs_test_b"]);
    sessions.expire.mockRejectedValueOnce(new Error("not open"));
    sessions.retrieve.mockResolvedValueOnce({ id: "cs_test_a", status: "expired" });
    await expireOpenCheckouts(client, "cus_Existing");
    expect(sessions.expire).toHaveBeenCalledTimes(2);
  });

  it("refuses with billing_pending when a page was paid in the meantime", async () => {
    const { sessions, client } = fakeStripe(["cs_test_a"]);
    sessions.expire.mockRejectedValueOnce(new Error("not open"));
    sessions.retrieve.mockResolvedValueOnce({ id: "cs_test_a", status: "complete" });
    expect(await refusal(expireOpenCheckouts(client, "cus_Existing"))).toBe("billing_pending");
  });

  it("refuses as unavailable when a page may still be open", async () => {
    // The list fails.
    let fake = fakeStripe([]);
    fake.sessions.list.mockRejectedValueOnce(new Error("network"));
    expect(await refusal(expireOpenCheckouts(fake.client, "cus_Existing"))).toBe("integration_unavailable");
    // Expiring fails and the page still reads as open.
    fake = fakeStripe(["cs_test_a"]);
    fake.sessions.expire.mockRejectedValueOnce(new Error("timeout"));
    expect(await refusal(expireOpenCheckouts(fake.client, "cus_Existing"))).toBe("integration_unavailable");
    // Expiring fails and the page cannot be read either.
    fake = fakeStripe(["cs_test_a"]);
    fake.sessions.expire.mockRejectedValueOnce(new Error("timeout"));
    fake.sessions.retrieve.mockRejectedValueOnce(new Error("timeout"));
    expect(await refusal(expireOpenCheckouts(fake.client, "cus_Existing"))).toBe("integration_unavailable");
    // More open pages than one listing returns: the listed ones are closed, the request is refused.
    fake = fakeStripe(["cs_test_a"], true);
    expect(await refusal(expireOpenCheckouts(fake.client, "cus_Existing"))).toBe("integration_unavailable");
    expect(fake.sessions.expire).toHaveBeenCalledTimes(1);
  });
});

describe("billing per workspace", () => {
  // Two workspaces with random ids, owned by the same person (never the person's account id).
  const first = "5c1e9a7b-3d2f-4e8a-9b6c-2a4d6f8e0b13";
  const second = "8e2d4c6a-1b3f-4a5e-8d7c-9f0b2e4a6c81";
  const free: BillingOwnerState = { customerId: null, subscription: null };

  function fakes(states: Record<string, BillingOwnerState>) {
    const customers = {
      create: vi.fn<(params: unknown, options: unknown) => Promise<{ id: string }>>(async () => ({ id: "cus_New" })),
    };
    const sessions = {
      list: vi.fn(async () => ({ data: [], has_more: false })),
      create: vi.fn<(params: unknown) => Promise<{ url: string }>>(async () => ({
        url: "https://checkout.stripe.test/c/pay",
      })),
    };
    const portal = {
      create: vi.fn<(params: unknown) => Promise<{ url: string }>>(async () => ({
        url: "https://billing.stripe.test/p/session",
      })),
    };
    const stripe = {
      customers,
      prices: {
        list: vi.fn(async () => ({
          data: [{ id: "price_pro", lookup_key: "embel_pro_monthly", recurring: { interval: "month" } }],
        })),
      },
      checkout: { sessions },
      billingPortal: { sessions: portal },
    } as unknown as StripeClient;
    const linked: Array<[string, string]> = [];
    const store = {
      ownerState: vi.fn(async (ownerId: string) => states[ownerId] ?? free),
      linkCustomer: vi.fn(async (ownerId: string, customerId: string) => {
        linked.push([ownerId, customerId]);
        return customerId;
      }),
      claimCheckout: vi.fn(async () => true),
      releaseCheckout: vi.fn(async () => undefined),
    } as unknown as BillingStore;
    return { deps: { stripe, store, origin: "https://embel.test" }, customers, sessions, portal, linked };
  }

  it("creates one Stripe customer per workspace, named by its id, with the owner's email", async () => {
    const { deps, customers, sessions, linked } = fakes({});
    await startCheckout(deps, { id: first, email: "owner@example.invalid" }, "pro");
    await startCheckout(deps, { id: second, email: "owner@example.invalid" }, "pro");
    expect(customers.create.mock.calls).toEqual([
      [
        { email: "owner@example.invalid", metadata: { embel_owner_id: first, embel_workspace_id: first } },
        { idempotencyKey: `embel-customer-${first}` },
      ],
      [
        { email: "owner@example.invalid", metadata: { embel_owner_id: second, embel_workspace_id: second } },
        { idempotencyKey: `embel-customer-${second}` },
      ],
    ]);
    expect(linked.map(([owner]) => owner)).toEqual([first, second]);
    expect(
      sessions.create.mock.calls.map(([params]) => (params as { client_reference_id: string }).client_reference_id),
    ).toEqual([first, second]);
  });

  it("reuses the workspace's customer and refuses a second paid plan for the same workspace only", async () => {
    const { deps, customers, sessions } = fakes({
      [first]: {
        customerId: "cus_First",
        subscription: { id: "sub_first", planId: "pro", status: "active", cancelAtPeriodEnd: false, live: true },
      },
      [second]: { customerId: "cus_Second", subscription: null },
    });
    expect(await refusal(startCheckout(deps, { id: first, email: null }, "pro"))).toBe("billing_active");
    await startCheckout(deps, { id: second, email: null }, "pro");
    expect(customers.create).not.toHaveBeenCalled();
    expect((sessions.create.mock.calls[0]![0] as { customer: string }).customer).toBe("cus_Second");
  });

  it("refuses Checkout and the portal for a workspace that pays through Apple", async () => {
    const { deps, sessions } = fakes({
      [first]: { customerId: null, subscription: null, appleLive: true },
    });
    expect(await refusal(startCheckout(deps, { id: first, email: null }, "pro"))).toBe("billing_active_apple");
    expect(await refusal(startPortal(deps, first))).toBe("billing_active_apple");
    expect(sessions.create).not.toHaveBeenCalled();
  });

  it("refuses Checkout and the portal for a workspace that pays through Google Play", async () => {
    const { deps, sessions } = fakes({
      [first]: { customerId: null, subscription: null, googleLive: true },
    });
    expect(await refusal(startCheckout(deps, { id: first, email: null }, "pro"))).toBe("billing_active_google");
    expect(await refusal(startPortal(deps, first))).toBe("billing_active_google");
    expect(sessions.create).not.toHaveBeenCalled();
  });

  it("opens the portal on the workspace's own customer, and refuses a workspace that never paid", async () => {
    const { deps, portal } = fakes({ [second]: { customerId: "cus_Second", subscription: null } });
    expect(await refusal(startPortal(deps, first))).toBe("not_found");
    await startPortal(deps, second);
    expect((portal.create.mock.calls[0]![0] as { customer: string }).customer).toBe("cus_Second");
  });
});
