import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { asRole, createTestDatabase, OWNER_A, OWNER_B, resetFixture, type TestDatabase } from "./local-supabase";

// Synthetic Google Play purchase tokens and order ids on the complete migrated PGlite schema. No Google
// service is involved.
let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
}, 180_000);
beforeEach(async () => {
  await resetFixture(db);
  await db.exec("delete from fluid_private.google_notifications");
});

const DAY = 24 * 3600 * 1000;
const at = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString();
const TOKEN = "token-aaaaaaaaaaaaaaaaaaaa.AO-J1Oz";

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

let synced = 0;
function apply(
  owner: string,
  input: {
    token?: string;
    linked?: string | null;
    order?: string | null;
    plan?: string;
    test?: boolean;
    start?: string;
    end?: string;
    status?: string;
    autoRenew?: boolean;
    pendingPlan?: string | null;
    syncedAt?: string;
  } = {},
) {
  synced += 1;
  return service<{ stored: boolean; live: boolean; outcome: string; credits: number; accountPlanId: string }>(
    "select public.billing_apply_google_purchase($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) as r",
    [
      owner,
      input.token ?? TOKEN,
      input.linked ?? null,
      input.order === undefined ? "GPA.3300-0000-0000-00001" : input.order,
      input.plan === "studio" ? "embel_studio" : "embel_pro",
      input.plan ?? "pro",
      input.test ?? true,
      input.start ?? at(-1),
      input.end ?? at(29),
      input.status ?? "active",
      input.autoRenew ?? true,
      input.pendingPlan ?? null,
      input.syncedAt ?? new Date(Date.now() + synced).toISOString(),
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
          r: { planId: string; balance: number; store: string | null; subscription: Record<string, unknown> | null };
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

describe("plans bought with Google Play Billing", () => {
  it("grants the plan's credits once per order and shows Google Play as the store", async () => {
    expect(await summary(OWNER_A)).toMatchObject({ planId: "free", balance: 30, store: null, subscription: null });
    expect(await apply(OWNER_A)).toMatchObject({ stored: true, live: true, outcome: "new_period", credits: 120 });
    expect(await summary(OWNER_A)).toMatchObject({
      planId: "pro",
      balance: 150,
      store: "google",
      subscription: { planId: "pro", status: "active", cancelAtPeriodEnd: false, googleProductId: "embel_pro" },
    });
    // The purchase token is never shown to workspace members.
    expect(JSON.stringify(await summary(OWNER_A))).not.toContain(TOKEN);
    await spend(OWNER_A, 40);
    // The app and a notification can both send the same order: it is applied once.
    expect(await apply(OWNER_A)).toMatchObject({ outcome: "not_granted", credits: 0 });
    expect((await summary(OWNER_A)).balance).toBe(110);
  });

  it("starts a renewal with the full allowance and moves a plan change to the new token", async () => {
    await apply(OWNER_A, { order: "GPA.1", start: at(-40), end: at(-10) });
    await apply(OWNER_A, { order: "GPA.1..0", start: at(-10), end: at(20) });
    await spend(OWNER_A, 140);
    expect((await summary(OWNER_A)).balance).toBe(10);
    // An upgrade: a new token linked to the old one, charged as a new period.
    const upgraded = "token-bbbbbbbbbbbbbbbbbbbb.AO-J1Oz";
    expect(
      await apply(OWNER_A, {
        token: upgraded,
        linked: TOKEN,
        order: "GPA.2",
        plan: "studio",
        start: at(0),
        end: at(30),
      }),
    ).toMatchObject({ outcome: "new_period", credits: 490 });
    expect(await summary(OWNER_A)).toMatchObject({ planId: "studio", balance: 500, store: "google" });
    // The old token is replaced: a later read of it changes nothing.
    expect(await apply(OWNER_A, { order: "GPA.1..0", start: at(-10), end: at(20) })).toMatchObject({
      stored: false,
      credits: 0,
    });
    expect(await summary(OWNER_A)).toMatchObject({ planId: "studio", balance: 500 });
  });

  it("says when the plan ends or changes at the renewal", async () => {
    await apply(OWNER_A, { plan: "studio", pendingPlan: "pro" });
    expect((await summary(OWNER_A)).subscription).toMatchObject({ planId: "studio", pendingPlanId: "pro" });
    await apply(OWNER_A, { plan: "studio", autoRenew: false });
    expect((await summary(OWNER_A)).subscription).toMatchObject({ cancelAtPeriodEnd: true });
  });

  it("keeps the plan through the grace period, and pauses it on account hold", async () => {
    await apply(OWNER_A, { start: at(-29), end: at(1) });
    await apply(OWNER_A, { order: null, start: at(-31), end: at(-1), status: "grace" });
    expect(await summary(OWNER_A)).toMatchObject({ planId: "pro", subscription: { status: "past_due" } });
    expect(await apply(OWNER_A, { order: null, start: at(-31), end: at(-1), status: "hold" })).toMatchObject({
      live: false,
      accountPlanId: "free",
    });
    expect(await summary(OWNER_A)).toMatchObject({ planId: "free", store: null, subscription: null });
    // The payment goes through: a new order, a new period.
    expect(await apply(OWNER_A, { order: "GPA.1..1", start: at(0), end: at(30) })).toMatchObject({
      live: true,
      outcome: "new_period",
    });
    expect((await summary(OWNER_A)).planId).toBe("pro");
  });

  it("returns the workspace to Free when the subscription expires, and ignores an older read", async () => {
    await apply(OWNER_A, { syncedAt: at(0) });
    expect(await apply(OWNER_A, { status: "expired", syncedAt: at(-1) })).toMatchObject({ stored: false, live: true });
    expect(await apply(OWNER_A, { status: "expired" })).toMatchObject({ live: false, accountPlanId: "free" });
  });

  it("keeps a purchase with the workspace that first recorded it", async () => {
    await apply(OWNER_A);
    expect((await failure(() => apply(OWNER_B, { order: "GPA.9" }))).message).toContain("google_other_workspace");
    // Nor can a plan change move it to another workspace.
    const moved = await failure(() =>
      apply(OWNER_B, { token: "token-cccccccccccccccccccc.AO-J1Oz", linked: TOKEN, order: "GPA.10" }),
    );
    expect(moved.message).toContain("google_other_workspace");
    expect(await service<string>("select public.billing_google_owner($1) as r", [TOKEN])).toBe(OWNER_A);
  });

  it("allows one way of paying at a time", async () => {
    await service("select public.billing_link_customer($1, $2) as r", [OWNER_B, "cus_TestOwnerB"]);
    await service(
      "select public.billing_apply_subscription($1, $2, $3, 'pro', 'active', $4, $5, false, $6, null) as r",
      [OWNER_B, "sub_TestOwnerB", "cus_TestOwnerB", at(-1), at(29), at(0)],
    );
    expect((await failure(() => apply(OWNER_B))).message).toContain("billing_active_stripe");

    await apply(OWNER_A);
    expect(await service("select public.billing_owner_state($1) as r", [OWNER_A])).toMatchObject({
      appleLive: false,
      googleLive: true,
    });
    // Apple refuses a workspace paying through Google Play.
    const apple = await failure(() =>
      service(
        "select public.billing_apply_apple_transaction($1, 'Sandbox', '2000000000000001', '2000000000000001', 'com.embel.ios.pro.monthly', 'pro', $2, $3, 'active', true, null, $4) as r",
        [OWNER_A, at(-1), at(29), at(0)],
      ),
    );
    expect(apple.message).toContain("billing_active_google");
  });

  it("records each notification once and keeps the functions from signed-in people", async () => {
    const id = "17246582348716235";
    expect(await service<boolean>("select public.billing_google_notification_seen($1) as r", [id])).toBe(false);
    expect(
      await service<boolean>("select public.billing_record_google_notification($1, 'SUBSCRIPTION_2') as r", [id]),
    ).toBe(true);
    expect(
      await service<boolean>("select public.billing_record_google_notification($1, 'SUBSCRIPTION_2') as r", [id]),
    ).toBe(false);
    expect(await service<boolean>("select public.billing_google_notification_seen($1) as r", [id])).toBe(true);
    const refused = await failure(() =>
      asRole(db, "authenticated", OWNER_A, () => db.query("select public.billing_google_owner($1)", [TOKEN])),
    );
    expect(refused.message).toContain("permission denied");
  });
});
