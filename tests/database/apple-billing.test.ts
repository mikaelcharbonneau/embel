import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { asRole, createTestDatabase, OWNER_A, OWNER_B, resetFixture, type TestDatabase } from "./local-supabase";

// Synthetic Apple transaction ids on the complete migrated PGlite schema. No Apple service is involved.
let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
}, 180_000);
beforeEach(async () => {
  await resetFixture(db);
  await db.exec("delete from fluid_private.apple_notifications");
});

const DAY = 24 * 3600 * 1000;
const at = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString();

async function failure(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return error as { message: string; code?: string };
  }
  throw new Error("Expected a failure");
}
const service = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  asRole(db, "service_role", null, async () => (await db.query<{ r: T }>(sql, params)).rows[0]!.r);

let signed = 0;
function apply(
  owner: string,
  input: {
    original?: string;
    transaction?: string;
    plan?: string;
    start?: string;
    end?: string;
    status?: string;
    autoRenew?: boolean | null;
    pendingPlan?: string | null;
    signedAt?: string;
  } = {},
) {
  signed += 1;
  return service<{ stored: boolean; live: boolean; outcome: string; credits: number; accountPlanId: string }>(
    "select public.billing_apply_apple_transaction($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) as r",
    [
      owner,
      "Sandbox",
      input.original ?? "2000000000000001",
      input.transaction ?? "2000000000000001",
      input.plan === "studio" ? "com.embel.ios.studio.monthly" : "com.embel.ios.pro.monthly",
      input.plan ?? "pro",
      input.start ?? at(-1),
      input.end ?? at(29),
      input.status ?? "active",
      input.autoRenew === undefined ? true : input.autoRenew,
      input.pendingPlan ?? null,
      input.signedAt ?? new Date(Date.now() + signed).toISOString(),
    ],
  );
}
async function summary(owner: string) {
  return asRole(
    db,
    "authenticated",
    owner,
    async () =>
      (
        await db.query<{
          r: {
            planId: string;
            balance: number;
            store: string | null;
            subscription: Record<string, unknown> | null;
          };
        }>("select public.get_billing_summary($1::uuid) as r", [owner])
      ).rows[0]!.r,
  );
}
async function spend(owner: string, credits: number) {
  await db.query(
    "insert into public.credit_entries (owner_id, delta, kind, note) values ($1, $2, 'adjustment', 'test')",
    [owner, -credits],
  );
}

describe("plans bought with Apple's In-App Purchase", () => {
  it("grants the plan's credits once per transaction and shows Apple as the store", async () => {
    expect(await summary(OWNER_A)).toMatchObject({ planId: "free", balance: 30, store: null, subscription: null });
    expect(await apply(OWNER_A)).toMatchObject({ stored: true, live: true, outcome: "new_period", credits: 120 });
    expect(await summary(OWNER_A)).toMatchObject({
      planId: "pro",
      balance: 150,
      store: "apple",
      subscription: {
        planId: "pro",
        status: "active",
        cancelAtPeriodEnd: false,
        appleOriginalTransactionId: "2000000000000001",
        appleProductId: "com.embel.ios.pro.monthly",
      },
    });
    await spend(OWNER_A, 40);
    // The app and a notification can both send the same transaction: it is applied once.
    expect(await apply(OWNER_A)).toMatchObject({ outcome: "not_granted", credits: 0 });
    expect((await summary(OWNER_A)).balance).toBe(110);
  });

  it("starts a renewal and an upgrade with the full allowance, and ignores an older period", async () => {
    await apply(OWNER_A, { transaction: "11", start: at(-40), end: at(-10) });
    await apply(OWNER_A, { transaction: "12", start: at(-10), end: at(20) });
    await spend(OWNER_A, 140);
    expect((await summary(OWNER_A)).balance).toBe(10);
    // Apple bills an upgrade as a new period (and refunds the unused Pro time itself).
    expect(await apply(OWNER_A, { transaction: "13", plan: "studio", start: at(0), end: at(30) })).toMatchObject({
      outcome: "new_period",
      credits: 490,
    });
    expect(await summary(OWNER_A)).toMatchObject({ planId: "studio", balance: 500 });
    expect(await apply(OWNER_A, { transaction: "14", start: at(-10), end: at(20) })).toMatchObject({
      credits: 0,
    });
    expect(await summary(OWNER_A)).toMatchObject({ planId: "studio", balance: 500 });
  });

  it("says when the plan ends or changes at the renewal", async () => {
    await apply(OWNER_A, { plan: "studio", autoRenew: true, pendingPlan: "pro" });
    expect((await summary(OWNER_A)).subscription).toMatchObject({ planId: "studio", pendingPlanId: "pro" });
    await apply(OWNER_A, { plan: "studio", autoRenew: false });
    expect((await summary(OWNER_A)).subscription).toMatchObject({ cancelAtPeriodEnd: true });
    // A transaction sent by the app carries no renewal information: the stored values stay.
    await apply(OWNER_A, { plan: "studio", autoRenew: null });
    expect((await summary(OWNER_A)).subscription).toMatchObject({ cancelAtPeriodEnd: true });
  });

  it("returns the workspace to Free when Apple ends or refunds the subscription", async () => {
    await apply(OWNER_A);
    expect(await apply(OWNER_A, { status: "revoked" })).toMatchObject({ live: false, accountPlanId: "free" });
    expect(await summary(OWNER_A)).toMatchObject({ planId: "free", balance: 30, store: null, subscription: null });
  });

  it("keeps the plan through Apple's grace and retry periods", async () => {
    await apply(OWNER_A, { start: at(-29), end: at(1) });
    // The renewal failed: Apple's grace period keeps the plan while it retries.
    await apply(OWNER_A, { transaction: "21", start: at(-31), end: at(-1), status: "grace" });
    expect(await summary(OWNER_A)).toMatchObject({ planId: "pro", subscription: { status: "past_due" } });
    await apply(OWNER_A, { transaction: "21", start: at(-31), end: at(-1), status: "retry" });
    expect((await summary(OWNER_A)).planId).toBe("pro");
    await apply(OWNER_A, { transaction: "21", start: at(-31), end: at(-1), status: "expired" });
    expect((await summary(OWNER_A)).planId).toBe("free");
  });

  it("never lets an older signed record overwrite a newer one", async () => {
    await apply(OWNER_A, { signedAt: at(0) });
    expect(await apply(OWNER_A, { status: "expired", signedAt: at(-1) })).toMatchObject({ stored: false, live: true });
    expect((await summary(OWNER_A)).planId).toBe("pro");
  });

  it("keeps a subscription with the workspace that first recorded it", async () => {
    await apply(OWNER_A);
    const refused = await failure(() => apply(OWNER_B, { transaction: "2000000000000002" }));
    expect(refused.message).toContain("apple_other_workspace");
    expect(await service<string>("select public.billing_apple_owner($1) as r", ["2000000000000001"])).toBe(OWNER_A);
  });

  it("refuses a second way of paying and tells Checkout about Apple", async () => {
    await service("select public.billing_link_customer($1, $2) as r", [OWNER_B, "cus_TestOwnerB"]);
    await service(
      "select public.billing_apply_subscription($1, $2, $3, 'pro', 'active', $4, $5, false, $6, null) as r",
      [OWNER_B, "sub_TestOwnerB", "cus_TestOwnerB", at(-1), at(29), at(0)],
    );
    const refused = await failure(() =>
      apply(OWNER_B, { original: "2000000000000009", transaction: "2000000000000009" }),
    );
    expect(refused.message).toContain("billing_active_stripe");

    await apply(OWNER_A);
    expect(
      await service<{ appleLive: boolean }>("select public.billing_owner_state($1) as r", [OWNER_A]),
    ).toMatchObject({
      appleLive: true,
    });
    expect(
      await service<{ appleLive: boolean }>("select public.billing_owner_state($1) as r", [OWNER_B]),
    ).toMatchObject({
      appleLive: false,
    });
  });

  it("records each notification once and keeps the functions from signed-in people", async () => {
    const id = "6f1b2a6e-3c1d-4b8e-9f00-1234567890ab";
    expect(await service<boolean>("select public.billing_apple_notification_seen($1) as r", [id])).toBe(false);
    expect(await service<boolean>("select public.billing_record_apple_notification($1, 'DID_RENEW') as r", [id])).toBe(
      true,
    );
    expect(await service<boolean>("select public.billing_record_apple_notification($1, 'DID_RENEW') as r", [id])).toBe(
      false,
    );
    expect(await service<boolean>("select public.billing_apple_notification_seen($1) as r", [id])).toBe(true);
    const refused = await failure(() =>
      asRole(db, "authenticated", OWNER_A, () =>
        db.query("select public.billing_apple_owner($1)", ["2000000000000001"]),
      ),
    );
    expect(refused.message).toContain("permission denied");
  });
});
