import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { cancelSubscriptionsForDeletion, cancelSubscriptionsForWorkspace } from "@/server/billing/account-deletion";
import type { StripeClient } from "@/server/billing/stripe";
import { getStripeSecretKey, getStripeWebhookSecret } from "@/server/config";

// Obvious fake values only.
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
afterEach(() => vi.restoreAllMocks());

describe("Stripe configuration", () => {
  it("accepts test keys, and live keys only in Vercel production", () => {
    expect(getStripeSecretKey({ STRIPE_SECRET_KEY: "sk_test_FakeKeyForTests123" })).toBe("sk_test_FakeKeyForTests123");
    expect(() => getStripeSecretKey({ STRIPE_SECRET_KEY: "sk_live_FakeKeyForTests123" })).toThrow(
      expect.objectContaining({ code: "integration_unavailable" }),
    );
    expect(() =>
      getStripeSecretKey({ STRIPE_SECRET_KEY: "sk_live_FakeKeyForTests123", VERCEL_ENV: "preview" }),
    ).toThrow();
    expect(getStripeSecretKey({ STRIPE_SECRET_KEY: "sk_live_FakeKeyForTests123", VERCEL_ENV: "production" })).toBe(
      "sk_live_FakeKeyForTests123",
    );
    for (const bad of [undefined, "", "pk_test_FakeKeyForTests123", "sk_test_short", "whsec_FakeKeyForTests123"])
      expect(() => getStripeSecretKey({ STRIPE_SECRET_KEY: bad })).toThrow();
  });
  it("requires a webhook signing secret", () => {
    expect(getStripeWebhookSecret({ STRIPE_WEBHOOK_SECRET: "whsec_FakeSigningSecret" })).toBe(
      "whsec_FakeSigningSecret",
    );
    for (const bad of [undefined, "", "   ", "sk_test_FakeKeyForTests123"])
      expect(() => getStripeWebhookSecret({ STRIPE_WEBHOOK_SECRET: bad })).toThrow();
  });
});

describe("cancelling billing before a deletion", () => {
  // Workspaces have random ids; the person who owns them is A.
  const W1 = "3b9f6c1d-2e4a-4d7b-8c5e-1a2b3c4d5e6f";
  const W2 = "7e2d4f6a-9b1c-4e3d-a5f7-6b8c9d0e1f2a";
  const W3 = "c4a1e7b9-5d2f-4a6c-9e8b-3f1d2c5a7b60";
  const admin = (answers: Record<string, unknown>) => {
    const rpc = vi.fn(async (name: string, args: unknown) => ({
      data: args ? (answers[name] ?? null) : null,
      error: null,
    }));
    return { client: { rpc } as never, rpc };
  };
  function stripeWith(statuses: Record<string, string[]>) {
    return {
      subscriptions: {
        list: vi.fn(async ({ customer }: { customer: string }) => ({
          data: (statuses[customer] ?? []).map((status, index) => ({ id: `sub_${customer}_${index}`, status })),
        })),
        cancel: vi.fn(async () => ({})),
      },
    };
  }
  const cancelled = (stripe: ReturnType<typeof stripeWith>) =>
    stripe.subscriptions.cancel.mock.calls.map((call) => (call as unknown[])[0]);

  it("cancels every subscription of one workspace that is not already over", async () => {
    const { client, rpc } = admin({ billing_owner_state: { customerId: "cus_W1", subscription: null } });
    const stripe = stripeWith({ cus_W1: ["active", "canceled", "past_due", "incomplete_expired"] });
    expect(await cancelSubscriptionsForWorkspace(W1, client, () => stripe as unknown as StripeClient)).toBe(2);
    expect(rpc).toHaveBeenCalledWith("billing_owner_state", { p_owner: W1 });
    expect(stripe.subscriptions.list).toHaveBeenCalledWith({ customer: "cus_W1", status: "all", limit: 100 });
    expect(cancelled(stripe)).toEqual(["sub_cus_W1_0", "sub_cus_W1_2"]);
  });

  it("does nothing for a workspace without a customer and never stops a workspace deletion on a failure", async () => {
    const make = vi.fn();
    const none = admin({ billing_owner_state: { customerId: null, subscription: null } });
    expect(await cancelSubscriptionsForWorkspace(W1, none.client, make)).toBe(0);
    expect(make).not.toHaveBeenCalled();
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failing = stripeWith({ cus_W1: ["active"] });
    failing.subscriptions.cancel.mockRejectedValueOnce(new Error("PRIVATE"));
    const { client } = admin({ billing_owner_state: { customerId: "cus_W1", subscription: null } });
    expect(await cancelSubscriptionsForWorkspace(W1, client, () => failing as unknown as StripeClient)).toBe(0);
    expect(log.mock.calls.flat().join(" ")).toContain("workspace_deletion_billing_cancel");
    expect(log.mock.calls.flat().join(" ")).not.toContain("PRIVATE");
  });

  it("cancels the plans of every workspace the person owns alone before their account is deleted", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { client, rpc } = admin({
      billing_owned_customers: [
        { workspaceId: W1, customerId: "cus_W1", memberCount: 1 },
        { workspaceId: W2, customerId: "cus_W2", memberCount: 1 },
        // Shared with other people: its plan is theirs too, and the deletion is refused while it is.
        { workspaceId: W3, customerId: "cus_W3", memberCount: 3 },
      ],
    });
    const stripe = stripeWith({ cus_W1: ["active"], cus_W2: ["past_due", "canceled"], cus_W3: ["active"] });
    expect(await cancelSubscriptionsForDeletion(client, A, () => stripe as unknown as StripeClient)).toBe(2);
    expect(rpc).toHaveBeenCalledWith("billing_owned_customers", { p_person: A });
    expect(cancelled(stripe)).toEqual(["sub_cus_W1_0", "sub_cus_W2_0"]);
    expect(log.mock.calls.flat().join(" ")).toContain("account_deletion_billing_shared_workspace");
  });

  it("goes on with the other workspaces when one fails, and never stops the account deletion", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { client } = admin({
      billing_owned_customers: [
        { workspaceId: W1, customerId: "cus_W1", memberCount: 1 },
        { workspaceId: W2, customerId: "cus_W2", memberCount: 1 },
      ],
    });
    const stripe = stripeWith({ cus_W1: ["active"], cus_W2: ["active"] });
    stripe.subscriptions.cancel.mockRejectedValueOnce(new Error("PRIVATE"));
    expect(await cancelSubscriptionsForDeletion(client, A, () => stripe as unknown as StripeClient)).toBe(1);
    expect(cancelled(stripe)).toEqual(["sub_cus_W1_0", "sub_cus_W2_0"]);
    // Nothing owned: Stripe is never asked.
    const make = vi.fn();
    expect(await cancelSubscriptionsForDeletion(admin({ billing_owned_customers: [] }).client, A, make)).toBe(0);
    expect(make).not.toHaveBeenCalled();
    // The list itself fails.
    const broken = { rpc: vi.fn(async () => ({ data: null, error: { code: "XX000", message: "PRIVATE" } })) } as never;
    expect(await cancelSubscriptionsForDeletion(broken, A, make)).toBe(0);
    expect(log.mock.calls.flat().join(" ")).toContain("account_deletion_billing_cancel");
    expect(log.mock.calls.flat().join(" ")).not.toContain("PRIVATE");
  });
});
