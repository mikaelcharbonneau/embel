import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  asRole,
  createTestDatabase,
  insertExistingAccounts,
  OWNER_A,
  OWNER_B,
  resetFixture,
  type TestDatabase,
} from "./local-supabase";

// Synthetic Stripe ids on the complete migrated PGlite schema. No Stripe API is involved.
let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
}, 180_000);
beforeEach(async () => {
  await resetFixture(db);
  await db.exec("delete from fluid_private.billing_events");
});

const CUSTOMER_A = "cus_TestOwnerA";
const CUSTOMER_B = "cus_TestOwnerB";
const SUB_A = "sub_TestOwnerA";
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

const link = (owner: string, customer: string) =>
  service<string>("select public.billing_link_customer($1, $2) as r", [owner, customer]);

let synced = 0;
function applySubscription(
  owner: string,
  input: {
    plan?: string;
    status?: string;
    start?: string;
    end?: string;
    cancelAtPeriodEnd?: boolean;
    subscription?: string;
    customer?: string;
    pendingPlan?: string | null;
  } = {},
) {
  synced += 1;
  return service<{ stored: boolean; live: boolean; accountPlanId: string; planLowered: boolean }>(
    "select public.billing_apply_subscription($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) as r",
    [
      owner,
      input.subscription ?? SUB_A,
      input.customer ?? CUSTOMER_A,
      input.plan ?? "pro",
      input.status ?? "active",
      input.start ?? at(-1),
      input.end ?? at(29),
      input.cancelAtPeriodEnd ?? false,
      new Date(Date.now() + synced).toISOString(),
      input.pendingPlan ?? null,
    ],
  );
}
function applyInvoice(
  owner: string,
  invoice: string,
  plan = "pro",
  start = at(-1),
  end = at(29),
  subscription = SUB_A,
) {
  return service<{ applied: boolean; outcome?: string; credits?: number }>(
    "select public.billing_apply_invoice($1, $2, $3, $4, $5, $6) as r",
    [owner, invoice, subscription, plan, start, end],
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
            periodEnd: string;
            subscription: {
              planId: string;
              status: string;
              cancelAtPeriodEnd: boolean;
              pendingPlanId?: string;
            } | null;
            plans: { id: string; monthlyCredits: number }[];
          };
        }>("select public.get_billing_summary() as r")
      ).rows[0]!.r,
  );
}
async function spend(owner: string, credits: number) {
  await db.query(
    "insert into public.credit_entries (owner_id, delta, kind, note) values ($1, $2, 'adjustment', 'test')",
    [owner, -credits],
  );
}

describe("paid plans", () => {
  it("grants the plan's credits once per paid invoice", async () => {
    expect(await summary(OWNER_A)).toMatchObject({ planId: "free", balance: 30, subscription: null });
    expect(await link(OWNER_A, CUSTOMER_A)).toBe(CUSTOMER_A);
    // A second customer for the same account is ignored: the first one stays.
    expect(await link(OWNER_A, "cus_SomethingElse")).toBe(CUSTOMER_A);
    await applySubscription(OWNER_A);
    const start = at(-1),
      end = at(29);
    expect(await applyInvoice(OWNER_A, "in_First", "pro", start, end)).toMatchObject({
      applied: true,
      outcome: "new_period",
      credits: 120,
    });
    expect(await summary(OWNER_A)).toMatchObject({
      planId: "pro",
      balance: 150,
      subscription: { planId: "pro", status: "active", cancelAtPeriodEnd: false },
    });
    expect(new Date((await summary(OWNER_A)).periodEnd).getTime()).toBe(new Date(end).getTime());
    // Replays (webhook retries, duplicate events) never grant again.
    await spend(OWNER_A, 40);
    expect(await applyInvoice(OWNER_A, "in_First", "pro", start, end)).toMatchObject({ applied: false });
    expect((await summary(OWNER_A)).balance).toBe(110);
  });

  it("refuses an invoice before its subscription is live", async () => {
    await link(OWNER_A, CUSTOMER_A);
    await applySubscription(OWNER_A, { status: "incomplete" });
    expect((await failure(() => applyInvoice(OWNER_A, "in_Early"))).message).toContain("subscription_not_live");
    expect((await summary(OWNER_A)).planId).toBe("free");
  });

  it("adds only the difference on an upgrade and never grants twice for a switch down and up", async () => {
    await link(OWNER_A, CUSTOMER_A);
    const start = at(-5),
      end = at(25);
    await applySubscription(OWNER_A, { start, end });
    await applyInvoice(OWNER_A, "in_Pro", "pro", start, end);
    await spend(OWNER_A, 100);
    await applySubscription(OWNER_A, { plan: "studio", start, end });
    expect(await applyInvoice(OWNER_A, "in_Upgrade", "studio", start, end)).toMatchObject({
      outcome: "same_period",
      credits: 350,
    });
    expect(await summary(OWNER_A)).toMatchObject({ planId: "studio", balance: 400 });
    await applySubscription(OWNER_A, { plan: "pro", start, end });
    expect(await applyInvoice(OWNER_A, "in_Downgrade", "pro", start, end)).toMatchObject({ credits: 0 });
    expect(await summary(OWNER_A)).toMatchObject({ planId: "pro", balance: 400 });
    await applySubscription(OWNER_A, { plan: "studio", start, end });
    expect(await applyInvoice(OWNER_A, "in_UpAgain", "studio", start, end)).toMatchObject({ credits: 0 });
    expect(await summary(OWNER_A)).toMatchObject({ planId: "studio", balance: 400 });
  });

  it("starts each renewed period with the plan's allowance and ignores a late invoice of an older period", async () => {
    await link(OWNER_A, CUSTOMER_A);
    await applySubscription(OWNER_A, { start: at(-40), end: at(-10) });
    await applyInvoice(OWNER_A, "in_Old", "pro", at(-40), at(-10));
    await applySubscription(OWNER_A, { start: at(-10), end: at(20) });
    await applyInvoice(OWNER_A, "in_Renewal", "pro", at(-10), at(20));
    await spend(OWNER_A, 140);
    expect((await summary(OWNER_A)).balance).toBe(10);
    expect(await applyInvoice(OWNER_A, "in_LateOld", "pro", at(-40), at(-10))).toMatchObject({
      outcome: "stale",
      credits: 0,
    });
    expect(await applyInvoice(OWNER_A, "in_Next", "pro", at(20), at(50))).toMatchObject({
      outcome: "new_period",
      credits: 140,
    });
    expect((await summary(OWNER_A)).balance).toBe(150);
  });

  it("waits for the renewal invoice instead of renewing a paid period by itself", async () => {
    await link(OWNER_A, CUSTOMER_A);
    await applySubscription(OWNER_A, { start: at(-31), end: at(-1) });
    await applyInvoice(OWNER_A, "in_Period", "pro", at(-31), at(-1));
    await spend(OWNER_A, 100);
    // Stripe has started the next period but its invoice isn't paid yet.
    await applySubscription(OWNER_A, { start: at(-1), end: at(29), status: "past_due" });
    expect(await summary(OWNER_A)).toMatchObject({ planId: "pro", balance: 50 });
    const entries = await db.query("select * from public.credit_entries where owner_id = $1 and kind = 'grant'", [
      OWNER_A,
    ]);
    expect(entries.rows).toHaveLength(2); // the Free allowance, then the first paid invoice
  });

  it("keeps a cancelled plan until its period ends, then returns to Free", async () => {
    await link(OWNER_A, CUSTOMER_A);
    await applySubscription(OWNER_A);
    await applyInvoice(OWNER_A, "in_Paid");
    await applySubscription(OWNER_A, { cancelAtPeriodEnd: true });
    expect(await summary(OWNER_A)).toMatchObject({
      planId: "pro",
      balance: 150,
      subscription: { cancelAtPeriodEnd: true },
    });
    expect(await applySubscription(OWNER_A, { cancelAtPeriodEnd: true, status: "canceled" })).toMatchObject({
      live: false,
      accountPlanId: "free",
    });
    expect(await summary(OWNER_A)).toMatchObject({ planId: "free", balance: 30, subscription: null });
  });

  it("returns to Free when a cancelled period ended and the final event never arrived", async () => {
    await link(OWNER_A, CUSTOMER_A);
    await applySubscription(OWNER_A, { start: at(-31), end: at(-1), cancelAtPeriodEnd: true });
    await db.query("update fluid_private.billing_subscriptions set current_period_end = $1", [at(10)]);
    await applyInvoice(OWNER_A, "in_Last", "pro", at(-31), at(-1));
    await db.query("update fluid_private.billing_subscriptions set current_period_end = $1", [at(-1)]);
    expect(await summary(OWNER_A)).toMatchObject({ planId: "free", balance: 30 });
  });

  it("keeps an older Stripe read from overwriting a newer one", async () => {
    await link(OWNER_A, CUSTOMER_A);
    await applySubscription(OWNER_A, { cancelAtPeriodEnd: true });
    const stale = await service<{ stored: boolean }>(
      "select public.billing_apply_subscription($1, $2, $3, 'pro', 'active', $4, $5, false, $6) as r",
      [OWNER_A, SUB_A, CUSTOMER_A, at(-1), at(29), new Date(0).toISOString()],
    );
    expect(stale.stored).toBe(false);
    expect((await summary(OWNER_A)).subscription).toMatchObject({ cancelAtPeriodEnd: true });
  });

  it("leaves another owner untouched and refuses another owner's customer", async () => {
    await link(OWNER_A, CUSTOMER_A);
    expect((await failure(() => link(OWNER_B, CUSTOMER_A))).message).toMatch(/duplicate|unique/i);
    await link(OWNER_B, CUSTOMER_B);
    await summary(OWNER_B);
    await applySubscription(OWNER_A);
    await applyInvoice(OWNER_A, "in_A");
    expect(await summary(OWNER_B)).toMatchObject({ planId: "free", balance: 30, subscription: null });
    expect((await failure(() => applySubscription(OWNER_B, { customer: CUSTOMER_A }))).message).toContain(
      "customer_mismatch",
    );
    expect(
      (await failure(() => applySubscription(OWNER_B, { customer: CUSTOMER_B, subscription: SUB_A }))).message,
    ).toContain("customer_mismatch");
    expect((await failure(() => applyInvoice(OWNER_B, "in_B"))).message).toContain("subscription_not_live");
    expect(await service("select public.billing_owner_for_customer($1) as r", [CUSTOMER_A])).toBe(OWNER_A);
  });

  // Two Checkout pages paid for one account (docs/payments.md): Stripe then holds two live
  // subscriptions. The app no longer opens two pages, but the webhook must stay truthful if it happens.
  it("never adds a second allowance on top of the first when one account has two live subscriptions", async () => {
    const SUB_B = "sub_TestOwnerASecond";
    await link(OWNER_A, CUSTOMER_A);
    const first = { start: at(-1), end: at(29) };
    const second = { start: at(-0.5), end: at(29.5) };
    await applySubscription(OWNER_A, first);
    expect(await applyInvoice(OWNER_A, "in_First", "pro", first.start, first.end)).toMatchObject({ credits: 120 });
    await spend(OWNER_A, 40);
    // The second subscription is saved as it is: nothing refuses what Stripe reports.
    expect(await applySubscription(OWNER_A, { subscription: SUB_B, ...second })).toMatchObject({
      stored: true,
      live: true,
      accountPlanId: "pro",
    });
    // Its first invoice starts a new period: the balance returns to the allowance (150), not 150 + 150.
    expect(await applyInvoice(OWNER_A, "in_Second", "pro", second.start, second.end, SUB_B)).toMatchObject({
      applied: true,
      outcome: "new_period",
      credits: 40,
    });
    expect(await summary(OWNER_A)).toMatchObject({ planId: "pro", balance: 150 });
    // The first one's invoice arriving late, or either one replayed, grants nothing.
    expect(await applyInvoice(OWNER_A, "in_FirstLate", "pro", first.start, first.end)).toMatchObject({
      outcome: "stale",
      credits: 0,
    });
    expect(await applyInvoice(OWNER_A, "in_Second", "pro", second.start, second.end, SUB_B)).toMatchObject({
      applied: false,
    });
    expect((await summary(OWNER_A)).balance).toBe(150);
    // Ending one of the two keeps the paid plan, because the other is still live.
    expect(await applySubscription(OWNER_A, { status: "canceled", ...first })).toMatchObject({
      live: false,
      accountPlanId: "pro",
    });
    expect(await summary(OWNER_A)).toMatchObject({ planId: "pro", balance: 150 });
    expect(await service("select public.billing_owner_state($1) as r", [OWNER_A])).toMatchObject({
      subscription: { id: SUB_B, live: true },
    });
  });

  it("counts the account's live subscriptions", async () => {
    const count = (owner: string) => service<number>("select public.billing_live_subscription_count($1) as r", [owner]);
    await link(OWNER_A, CUSTOMER_A);
    expect(await count(OWNER_A)).toBe(0);
    await applySubscription(OWNER_A);
    expect(await count(OWNER_A)).toBe(1);
    await applySubscription(OWNER_A, { subscription: "sub_TestOwnerASecond" });
    expect(await count(OWNER_A)).toBe(2);
    await applySubscription(OWNER_A, { status: "canceled" });
    expect(await count(OWNER_A)).toBe(1);
    expect(await count(OWNER_B)).toBe(0);
  });

  it("gives the Checkout turn to one request per account at a time", async () => {
    const claim = (owner: string) => service<boolean>("select public.billing_claim_checkout($1) as r", [owner]);
    const release = (owner: string) => service("select public.billing_release_checkout($1) as r", [owner]);
    // No Stripe customer yet: the server links one before it asks.
    expect((await failure(() => claim(OWNER_A))).message).toContain("not_found");
    await link(OWNER_A, CUSTOMER_A);
    expect(await claim(OWNER_A)).toBe(true);
    expect(await claim(OWNER_A)).toBe(false);
    await release(OWNER_A);
    expect(await claim(OWNER_A)).toBe(true);
    // A turn that was never given back ends by itself after 30 seconds.
    await db.query(
      "update fluid_private.billing_customers set checkout_claimed_at = clock_timestamp() - interval '31 seconds' where owner_id = $1",
      [OWNER_A],
    );
    expect(await claim(OWNER_A)).toBe(true);
    expect(await claim(OWNER_A)).toBe(false);
  });

  it("records each Stripe event once", async () => {
    expect(await service("select public.billing_event_seen('evt_One') as r")).toBe(false);
    expect(await service("select public.billing_record_event('evt_One', 'invoice.paid') as r")).toBe(true);
    expect(await service("select public.billing_record_event('evt_One', 'invoice.paid') as r")).toBe(false);
    expect(await service("select public.billing_event_seen('evt_One') as r")).toBe(true);
  });

  it("reports the account's customer and subscription to the server", async () => {
    expect(await service("select public.billing_owner_state($1) as r", [OWNER_A])).toEqual({
      customerId: null,
      subscription: null,
    });
    await link(OWNER_A, CUSTOMER_A);
    await applySubscription(OWNER_A);
    expect(await service("select public.billing_owner_state($1) as r", [OWNER_A])).toEqual({
      customerId: CUSTOMER_A,
      subscription: {
        id: SUB_A,
        planId: "pro",
        status: "active",
        cancelAtPeriodEnd: false,
        live: true,
        pendingPlanId: null,
      },
    });
  });

  it("keeps a switch to a smaller plan for the renewal: plan, balance and credits stay until then", async () => {
    await link(OWNER_A, CUSTOMER_A);
    const start = at(-1),
      end = at(29);
    await applySubscription(OWNER_A, { plan: "studio", start, end });
    await applyInvoice(OWNER_A, "in_Studio", "studio", start, end);
    // Stripe schedules Pro for the renewal: the subscription stays Studio and nothing is paid back.
    expect(await applySubscription(OWNER_A, { plan: "studio", start, end, pendingPlan: "pro" })).toMatchObject({
      stored: true,
      accountPlanId: "studio",
      planLowered: false,
    });
    expect(await summary(OWNER_A)).toMatchObject({
      planId: "studio",
      balance: 500,
      subscription: { planId: "studio", pendingPlanId: "pro" },
    });
    expect(
      (
        await service<{ subscription: { pendingPlanId: string } }>("select public.billing_owner_state($1) as r", [
          OWNER_A,
        ])
      ).subscription.pendingPlanId,
    ).toBe("pro");
    // The renewal: the subscription is Pro, its invoice starts the period with Pro's allowance.
    const next = at(59);
    expect(await applySubscription(OWNER_A, { plan: "pro", start: end, end: next })).toMatchObject({
      planLowered: false,
    });
    expect(await applyInvoice(OWNER_A, "in_ProRenewal", "pro", end, next)).toMatchObject({ outcome: "new_period" });
    const after = await summary(OWNER_A);
    expect(after).toMatchObject({ planId: "pro", balance: 150 });
    expect(after.subscription).not.toHaveProperty("pendingPlanId");
  });

  it("leaves the summary as it was while nothing is scheduled, and drops a pending plan that is undone", async () => {
    await link(OWNER_A, CUSTOMER_A);
    await applySubscription(OWNER_A, { plan: "studio", pendingPlan: "pro" });
    expect((await summary(OWNER_A)).subscription).toHaveProperty("pendingPlanId", "pro");
    // The same plan as the current one is nothing pending.
    await applySubscription(OWNER_A, { plan: "studio", pendingPlan: "studio" });
    expect(Object.keys((await summary(OWNER_A)).subscription!).sort()).toEqual([
      "cancelAtPeriodEnd",
      "currentPeriodEnd",
      "planId",
      "status",
    ]);
    // A release that sends nine arguments still saves the subscription.
    synced += 1;
    expect(
      await service(
        `select public.billing_apply_subscription(p_owner => $1, p_subscription => $2, p_customer => $3, p_plan => 'pro',
           p_status => 'active', p_period_start => $4, p_period_end => $5, p_cancel_at_period_end => false,
           p_synced_at => $6) as r`,
        [OWNER_A, SUB_A, CUSTOMER_A, at(-1), at(29), new Date(Date.now() + synced + 1000).toISOString()],
      ),
    ).toMatchObject({ stored: true });
    for (const bad of ["free", "gold"]) {
      expect((await failure(() => applySubscription(OWNER_A, { pendingPlan: bad }))).message).toContain(
        "invalid_input",
      );
    }
  });

  it("reports a plan that dropped inside one paid period, and not a renewal on a smaller plan or an upgrade", async () => {
    await link(OWNER_A, CUSTOMER_A);
    const start = at(-1),
      end = at(29);
    expect(await applySubscription(OWNER_A, { plan: "pro", start, end })).toMatchObject({ planLowered: false });
    expect(await applySubscription(OWNER_A, { plan: "studio", start, end })).toMatchObject({ planLowered: false });
    expect(await applySubscription(OWNER_A, { plan: "pro", start, end })).toMatchObject({ planLowered: true });
    // The same state read again is not a second drop.
    expect(await applySubscription(OWNER_A, { plan: "pro", start, end })).toMatchObject({ planLowered: false });
    await applySubscription(OWNER_A, { plan: "studio", start, end });
    expect(await applySubscription(OWNER_A, { plan: "pro", start: end, end: at(59) })).toMatchObject({
      planLowered: false,
    });
  });
});

describe("privileges", () => {
  const serverOnly = [
    ["public.billing_link_customer($1, 'cus_X')", [OWNER_A]],
    ["public.billing_owner_state($1)", [OWNER_A]],
    ["public.billing_owner_for_customer('cus_X')", []],
    ["public.billing_event_seen('evt_X')", []],
    ["public.billing_record_event('evt_X', 'x')", []],
    [
      "public.billing_apply_subscription($1, 'sub_X', 'cus_X', 'pro', 'active', now(), now() + interval '1 day', false, now(), null)",
      [OWNER_A],
    ],
    ["public.billing_apply_invoice($1, 'in_X', 'sub_X', 'pro', now(), now() + interval '1 day')", [OWNER_A]],
    ["public.billing_claim_checkout($1)", [OWNER_A]],
    ["public.billing_release_checkout($1)", [OWNER_A]],
    ["public.billing_live_subscription_count($1)", [OWNER_A]],
  ] as const;
  for (const role of ["authenticated", "anon"] as const) {
    for (const [call, params] of serverOnly) {
      it(`refuses ${call.split("(")[0]} to ${role}`, async () => {
        const error = await failure(() =>
          asRole(db, role, role === "authenticated" ? OWNER_A : null, () => db.query(`select ${call}`, [...params])),
        );
        expect(error.message).toContain("permission denied");
      });
    }
  }
  it("refuses the billing summary to anon and private tables to every API role", async () => {
    expect(
      (await failure(() => asRole(db, "anon", null, () => db.query("select public.get_billing_summary()")))).message,
    ).toContain("permission denied");
    for (const role of ["authenticated", "anon", "service_role"] as const) {
      const error = await failure(() =>
        asRole(db, role, role === "authenticated" ? OWNER_A : null, () =>
          db.query("select * from fluid_private.billing_subscriptions"),
        ),
      );
      expect(error.message).toContain("permission denied");
    }
  });
});

describe("account deletion", () => {
  it("purges the account's billing records and keeps the processed event ids", async () => {
    await link(OWNER_A, CUSTOMER_A);
    await applySubscription(OWNER_A);
    await applyInvoice(OWNER_A, "in_A");
    await service("select public.billing_record_event('evt_Kept', 'invoice.paid') as r");
    await link(OWNER_B, CUSTOMER_B);
    await service("select public.account_deletion_begin($1) as r", [OWNER_A]);
    await service("select public.account_deletion_purge($1) as r", [OWNER_A]);
    for (const table of ["billing_customers", "billing_subscriptions", "billing_invoice_grants"]) {
      const { rows } = await db.query<{ n: number }>(
        `select count(*)::int as n from fluid_private.${table} where owner_id = $1`,
        [OWNER_A],
      );
      expect(rows[0]!.n, table).toBe(0);
    }
    expect(await service("select public.billing_owner_for_customer($1) as r", [CUSTOMER_A])).toBeNull();
    expect(await service("select public.billing_owner_for_customer($1) as r", [CUSTOMER_B])).toBe(OWNER_B);
    expect(await service("select public.billing_event_seen('evt_Kept') as r")).toBe(true);
  });
});

// Workspaces, part 4 (supabase/migrations/20261202120000_workspace_billing.sql): the workspace pays. Person A owns
// their first workspace (id = A's account id, with the Free allowance) and a second one with a random id; C is a
// member of the second; B belongs to neither.
describe("billing per workspace", () => {
  const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const CUSTOMER_W = "cus_TestWorkspaceSecond";
  const SUB_W = "sub_TestWorkspaceSecond";
  let second: string;

  const as = <T>(person: string | null, sql: string, params: unknown[] = []) =>
    asRole(
      db,
      person ? "authenticated" : "anon",
      person,
      async () => (await db.query<{ r: T }>(sql, params)).rows[0]!.r,
    );
  const workspaceSummary = (person: string, workspace: string) =>
    as<{
      planId: string;
      balance: number;
      subscription: unknown;
      plans: { id: string; maxMembers: number }[];
      workspace: {
        id: string;
        name: string;
        memberCount: number;
        maxMembers: number;
        freeAllowance: boolean;
        monthlyCredits: number;
      };
    }>(person, "select public.get_billing_summary($1) as r", [workspace]);
  const authorize = (person: string | null, workspace: string) =>
    as<{ workspaceId: string; email: string | null }>(person, "select public.authorize_workspace_billing($1) as r", [
      workspace,
    ]);

  beforeEach(async () => {
    await db.query("update auth.users set email = 'owner-a@example.invalid' where id = $1", [OWNER_A]);
    second = await as<string>(OWNER_A, "select public.create_workspace('Studio North') as r");
    await insertExistingAccounts(db, [C]);
    await db.query("insert into public.workspace_members(workspace_id, user_id, role) values ($1, $2, 'member')", [
      second,
      C,
    ]);
  });

  it("gives the Free plan's monthly credits to the first workspace only", async () => {
    expect(second).not.toBe(OWNER_A);
    expect(await workspaceSummary(OWNER_A, OWNER_A)).toMatchObject({
      planId: "free",
      balance: 30,
      workspace: { id: OWNER_A, freeAllowance: true, monthlyCredits: 30, memberCount: 1, maxMembers: 1 },
    });
    expect(await workspaceSummary(OWNER_A, second)).toMatchObject({
      planId: "free",
      balance: 0,
      subscription: null,
      workspace: {
        id: second,
        name: "Studio North",
        freeAllowance: false,
        monthlyCredits: 0,
        memberCount: 2,
        maxMembers: 1,
      },
    });
    // Each plan says how many people it allows, counting the owner.
    expect((await workspaceSummary(OWNER_A, second)).plans.map((plan) => [plan.id, plan.maxMembers])).toEqual([
      ["free", 1],
      ["pro", 3],
      ["studio", 10],
    ]);
    // No "grant" of 0 was written.
    expect((await db.query("select * from public.credit_entries where owner_id = $1", [second])).rows).toEqual([]);
    // A new calendar month gives it nothing either; credits it got some other way don't roll over.
    await spend(second, -5);
    await db.query(
      `update public.credit_accounts set period_start = date_trunc('month', now()) - interval '1 month',
         period_end = date_trunc('month', now()), granted_period_start = date_trunc('month', now()) - interval '1 month'
       where owner_id = $1`,
      [second],
    );
    expect((await workspaceSummary(OWNER_A, second)).balance).toBe(0);
    // The first workspace's new month gives its 30, as before workspaces.
    await spend(OWNER_A, 12);
    await db.query(
      `update public.credit_accounts set period_start = date_trunc('month', now()) - interval '1 month',
         period_end = date_trunc('month', now()), granted_period_start = date_trunc('month', now()) - interval '1 month'
       where owner_id = $1`,
      [OWNER_A],
    );
    expect((await workspaceSummary(OWNER_A, OWNER_A)).balance).toBe(30);
  });

  it("never gives the allowance again after the first workspace is gone", async () => {
    // The first workspace deleted (as the server's workspace deletion would), then a new one created.
    await service("select public.workspace_deletion_begin($1) as r", [OWNER_A]);
    await service("select public.workspace_deletion_purge($1) as r", [OWNER_A]);
    await service("select public.workspace_deletion_complete($1) as r", [OWNER_A]);
    const replacement = await as<string>(OWNER_A, "select public.create_workspace('Fresh start') as r");
    expect(await workspaceSummary(OWNER_A, replacement)).toMatchObject({
      balance: 0,
      workspace: { freeAllowance: false, monthlyCredits: 0 },
    });
    // Even a "first workspace" made again for the person (sign-up's path) has no allowance: the claim is kept.
    const again = (
      await db.query<{ r: string }>("select fluid_private.create_first_workspace($1, 'My workspace') as r", [OWNER_A])
    ).rows[0]!.r;
    expect(await workspaceSummary(OWNER_A, again)).toMatchObject({ balance: 0, workspace: { freeAllowance: false } });
    const claims = await db.query("select workspace_id from fluid_private.free_allowance_claims where user_id = $1", [
      OWNER_A,
    ]);
    expect(claims.rows).toEqual([{ workspace_id: OWNER_A }]);
  });

  it("pays a second workspace its plan's credits, and returns it to Free with 0 when the plan ends", async () => {
    expect(await link(second, CUSTOMER_W)).toBe(CUSTOMER_W);
    await applySubscription(second, { subscription: SUB_W, customer: CUSTOMER_W });
    expect(await applyInvoice(second, "in_SecondPro", "pro", at(-1), at(29), SUB_W)).toMatchObject({
      outcome: "new_period",
      credits: 150,
    });
    expect(await workspaceSummary(C, second)).toMatchObject({
      planId: "pro",
      balance: 150,
      workspace: { monthlyCredits: 150, memberCount: 2, maxMembers: 3 },
    });
    await spend(second, 40);
    // The first workspace is untouched by the second one's plan.
    expect(await workspaceSummary(OWNER_A, OWNER_A)).toMatchObject({ planId: "free", balance: 30 });
    expect(
      await applySubscription(second, { subscription: SUB_W, customer: CUSTOMER_W, status: "canceled" }),
    ).toMatchObject({ live: false, accountPlanId: "free" });
    expect(await workspaceSummary(OWNER_A, second)).toMatchObject({
      planId: "free",
      balance: 0,
      subscription: null,
      workspace: { monthlyCredits: 0, maxMembers: 1 },
    });
    // The first workspace returning to Free keeps getting its 30, as every account did.
    await link(OWNER_A, CUSTOMER_A);
    await applySubscription(OWNER_A);
    await applyInvoice(OWNER_A, "in_FirstPro");
    await applySubscription(OWNER_A, { status: "canceled" });
    expect(await workspaceSummary(OWNER_A, OWNER_A)).toMatchObject({ planId: "free", balance: 30 });
  });

  it("lets every member read the workspace's plan and credits, the same for each, and nobody else", async () => {
    expect(await workspaceSummary(C, second)).toEqual(await workspaceSummary(OWNER_A, second));
    expect((await workspaceSummary(C, second)).workspace).toMatchObject({ id: second });
    for (const outsider of [OWNER_B, C]) {
      const workspace = outsider === C ? OWNER_A : second;
      const error = await failure(() => workspaceSummary(outsider, workspace));
      expect(error).toMatchObject({ message: "not_found", code: "P0002" });
    }
    expect((await failure(() => as(null, "select public.get_billing_summary($1) as r", [second]))).message).toContain(
      "permission denied",
    );
  });

  it("lets only the owner manage billing", async () => {
    expect(await authorize(OWNER_A, second)).toEqual({ workspaceId: second, email: "owner-a@example.invalid" });
    // A member is refused exactly like a stranger; the server, which knows the person belongs to the workspace,
    // answers the member workspace_owner_required.
    expect(await failure(() => authorize(C, second))).toMatchObject({ message: "not_found", code: "P0002" });
    expect(await failure(() => authorize(OWNER_B, second))).toMatchObject({ message: "not_found", code: "P0002" });
    expect(await failure(() => authorize(OWNER_A, "dddddddd-dddd-4ddd-8ddd-dddddddddddd"))).toMatchObject({
      code: "P0002",
    });
    expect((await failure(() => authorize(null, second))).message).toContain("permission denied");
    for (const role of ["service_role"] as const) {
      const error = await failure(() =>
        asRole(db, role, null, () => db.query("select public.authorize_workspace_billing($1)", [second])),
      );
      expect(error.message).toContain("permission denied");
    }
    // A workspace being deleted takes no new customer and no checkout.
    await link(second, CUSTOMER_W);
    await service("select public.workspace_deletion_begin($1) as r", [second]);
    expect(await failure(() => authorize(OWNER_A, second))).toMatchObject({ code: "P0002" });
    expect(await failure(() => link(second, "cus_TestTooLate"))).toMatchObject({ message: "not_found" });
  });

  it("records one Stripe customer per workspace, for a workspace with a random id", async () => {
    await link(OWNER_A, CUSTOMER_A);
    expect(await link(second, CUSTOMER_W)).toBe(CUSTOMER_W);
    expect(await service("select public.billing_owner_for_customer($1) as r", [CUSTOMER_W])).toBe(second);
    expect(await service("select public.billing_owner_for_customer($1) as r", [CUSTOMER_A])).toBe(OWNER_A);
    expect((await failure(() => link("dddddddd-dddd-4ddd-8ddd-dddddddddddd", "cus_TestNobody"))).message).toContain(
      "not_found",
    );
  });

  it("lists the Stripe customers of the workspaces a person owns, for account deletion", async () => {
    await link(OWNER_A, CUSTOMER_A);
    await link(second, CUSTOMER_W);
    const owned = await service<{ workspaceId: string; customerId: string; memberCount: number }[]>(
      "select public.billing_owned_customers($1) as r",
      [OWNER_A],
    );
    expect(owned).toHaveLength(2);
    expect(owned).toEqual(
      expect.arrayContaining([
        { workspaceId: OWNER_A, customerId: CUSTOMER_A, memberCount: 1 },
        { workspaceId: second, customerId: CUSTOMER_W, memberCount: 2 },
      ]),
    );
    // A member owns nothing there.
    expect(await service("select public.billing_owned_customers($1) as r", [C])).toEqual([]);
    for (const role of ["authenticated", "anon"] as const) {
      const error = await failure(() =>
        asRole(db, role, role === "authenticated" ? OWNER_A : null, () =>
          db.query("select public.billing_owned_customers($1)", [OWNER_A]),
        ),
      );
      expect(error.message).toContain("permission denied");
    }
  });
});
