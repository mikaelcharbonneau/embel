import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { SupabaseClient } from "@supabase/supabase-js";
import { followOwnerEmail } from "@/server/billing/customer-email";
import { listTransferCandidates, transferWorkspace } from "@/server/workspaces/transfer";
import type { StripeClient } from "@/server/billing/stripe";

// Transferring a workspace (src/server/workspaces/transfer.ts) and its billing follow-up
// (src/server/billing/customer-email.ts), against fake database and Stripe clients.

const W = "11111111-1111-4111-8111-111111111111";
const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const D = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

function client(answers: Record<string, { data?: unknown; error?: { code?: string; message?: string } | null }>) {
  const rpc = vi.fn(async (name: string) => answers[name] ?? { data: null, error: { code: "PGRST202" } });
  return { rpc, client: { rpc } as unknown as SupabaseClient };
}
const candidates = {
  data: [
    {
      user_id: C.toUpperCase(),
      email: "cy@example.test",
      full_name: "  Cy Member  ",
      joined_at: "2026-12-01T00:00:00Z",
    },
    { user_id: D, email: "di@example.test", full_name: null, joined_at: "2026-12-01T00:00:00Z" },
  ],
  error: null,
};

describe("transfer candidates", () => {
  it("names each member by what the owner may see", async () => {
    const { client: db } = client({ workspace_transfer_candidates: candidates });
    expect(await listTransferCandidates(db, W)).toEqual([
      { userId: C, email: "cy@example.test", name: "Cy Member" },
      { userId: D, email: "di@example.test", name: null },
    ]);
  });

  it("answers not found for a member or a stranger", async () => {
    const { client: db } = client({
      workspace_transfer_candidates: { error: { code: "P0002", message: "not_found" } },
    });
    await expect(listTransferCandidates(db, W)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("transferring", () => {
  let follow: ReturnType<typeof vi.fn<(workspaceId: string, email: string | null) => Promise<boolean>>>;
  beforeEach(() => {
    follow = vi.fn(async () => true);
  });

  it("hands the workspace to the chosen member and points billing at their email", async () => {
    const { client: db, rpc } = client({
      workspace_transfer_candidates: candidates,
      transfer_workspace_ownership: {
        data: { workspaceId: W, ownerId: C, previousOwnerId: D, freeAllowanceEnded: true },
      },
      list_my_workspaces: { data: [{ id: W, name: "Studio", role: "member", first: false, member_count: 2 }] },
    });
    expect(await transferWorkspace(db, W, C, follow)).toEqual({
      workspaceId: W,
      ownerId: C,
      freeAllowanceEnded: true,
      workspaces: [{ id: W, name: "Studio", role: "member", first: false, memberCount: 2 }],
    });
    expect(rpc).toHaveBeenCalledWith("transfer_workspace_ownership", { p_workspace_id: W, p_new_owner: C });
    expect(follow).toHaveBeenCalledWith(W, "cy@example.test");
  });

  it("refuses someone who is not a member before asking the database to change anything", async () => {
    const { client: db, rpc } = client({ workspace_transfer_candidates: candidates });
    await expect(transferWorkspace(db, W, "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", follow)).rejects.toMatchObject({
      code: "transfer_member_required",
    });
    expect(rpc).not.toHaveBeenCalledWith("transfer_workspace_ownership", expect.anything());
    expect(follow).not.toHaveBeenCalled();
  });

  it("passes on the database's refusals", async () => {
    for (const [message, code] of [
      ["transfer_owner_limit", "transfer_owner_limit"],
      ["transfer_member_required", "transfer_member_required"],
      ["not_found", "not_found"],
    ] as const) {
      const { client: db } = client({
        workspace_transfer_candidates: candidates,
        transfer_workspace_ownership: { error: { code: message === "not_found" ? "P0002" : "55000", message } },
      });
      await expect(transferWorkspace(db, W, C, follow)).rejects.toMatchObject({ code });
    }
  });

  it("keeps the transfer when billing cannot follow", async () => {
    const { client: db } = client({
      workspace_transfer_candidates: candidates,
      transfer_workspace_ownership: {
        data: { workspaceId: W, ownerId: C, previousOwnerId: D, freeAllowanceEnded: false },
      },
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const result = await transferWorkspace(db, W, C, () => {
      throw new Error("PRIVATE KEY MISSING");
    });
    expect(result.ownerId).toBe(C);
    // The list could not be read afterwards (no answer in this fake): the browser reads it itself.
    expect(result.workspaces).toBeNull();
    expect(error.mock.calls.flat().join(" ")).not.toContain("PRIVATE");
    error.mockRestore();
  });
});

describe("billing follows the new owner", () => {
  const admin = (customerId: string | null) =>
    ({
      rpc: vi.fn(async () => ({ data: { customerId, subscription: null }, error: null })),
    }) as unknown as SupabaseClient;

  it("updates the workspace's Stripe customer email", async () => {
    const update = vi.fn(async () => ({}));
    const stripe = { customers: { update } } as unknown as StripeClient;
    expect(await followOwnerEmail(admin("cus_fixture"), W, "cy@example.test", () => stripe)).toBe(true);
    expect(update).toHaveBeenCalledWith("cus_fixture", { email: "cy@example.test" });
  });

  it("does nothing for a workspace that never paid, and never throws", async () => {
    const update = vi.fn(async () => ({}));
    const stripe = { customers: { update } } as unknown as StripeClient;
    expect(await followOwnerEmail(admin(null), W, "cy@example.test", () => stripe)).toBe(false);
    expect(await followOwnerEmail(admin("cus_fixture"), W, null, () => stripe)).toBe(false);
    expect(update).not.toHaveBeenCalled();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failing = { customers: { update: vi.fn(async () => Promise.reject(new Error("stripe down"))) } };
    expect(
      await followOwnerEmail(admin("cus_fixture"), W, "cy@example.test", () => failing as unknown as StripeClient),
    ).toBe(false);
    error.mockRestore();
  });
});
