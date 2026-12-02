import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  asRole,
  createTestDatabase,
  OWNER_A,
  OWNER_B,
  resetFixture,
  seedProject,
  type TestDatabase,
} from "./local-supabase";

// Workspaces, part 1 (supabase/migrations/20261201200000_workspaces_foundation.sql,
// docs/workspaces.md): every existing account has a first workspace whose id is the account's id
// (new accounts get a random one since part 3), the
// workspace's data points at it, and nothing about it is readable or writable directly yet.
// Synthetic local accounts on the migrated PGlite schema; no live service.

const FOUNDATION = "20261201200000_workspaces_foundation.sql";

async function failure(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return error as { message: string; code?: string };
  }
  throw new Error("Expected a failure");
}

const foreignKeyTarget = async (db: TestDatabase, constraint: string) =>
  (
    await db.query<{ target: string }>(
      "select confrelid::regclass::text as target from pg_constraint where conname = $1",
      [constraint],
    )
  ).rows.map((row) => row.target);

describe("accounts that existed before workspaces", () => {
  let db: TestDatabase;
  const named = randomUUID(),
    unnamed = randomUUID();

  beforeAll(async () => {
    db = await createTestDatabase({
      beforeMigration: {
        name: FOUNDATION,
        run: async (raw) => {
          await raw.query(
            "insert into auth.users(id, email_confirmed_at) values ($1, clock_timestamp()), ($2, clock_timestamp())",
            [named, unnamed],
          );
          await raw.query("insert into public.account_profiles(owner_id, full_name) values ($1, 'Ada Lovelace')", [
            named,
          ]);
          await raw.query("insert into public.usage_accounts(owner_id, limit_microusd) values ($1, 1000), ($2, 1000)", [
            named,
            unnamed,
          ]);
        },
      },
    });
  }, 120_000);
  afterAll(async () => db.close());

  it("each get a first workspace with their own id, named after their first name when they have one", async () => {
    const { rows } = await db.query<{ id: string; name: string; created_by: string; free_allowance: boolean }>(
      "select id, name, created_by, free_allowance from public.workspaces order by name",
    );
    expect(rows).toEqual([
      { id: named, name: "Ada’s workspace", created_by: named, free_allowance: true },
      { id: unnamed, name: "My workspace", created_by: unnamed, free_allowance: true },
    ]);
    const members = await db.query("select workspace_id, user_id, role from public.workspace_members order by role");
    expect(members.rows).toHaveLength(2);
    expect(members.rows).toEqual(
      expect.arrayContaining([
        { workspace_id: named, user_id: named, role: "owner" },
        { workspace_id: unnamed, user_id: unnamed, role: "owner" },
      ]),
    );
    const claims = await db.query("select user_id, workspace_id from fluid_private.free_allowance_claims");
    expect(claims.rows).toEqual(
      expect.arrayContaining([
        { user_id: named, workspace_id: named },
        { user_id: unnamed, workspace_id: unnamed },
      ]),
    );
  });

  it("keep their data, which now points at the workspace", async () => {
    expect((await db.query("select owner_id from public.usage_accounts")).rows).toHaveLength(2);
    expect(await foreignKeyTarget(db, "usage_accounts_owner_id_fkey")).toEqual(["workspaces"]);
  });
});

describe("workspaces foundation", () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
  }, 120_000);
  afterAll(async () => db.close());
  beforeEach(async () => resetFixture(db));

  const asService = <T>(run: () => Promise<T>) => asRole(db, "service_role", null, run);
  const call = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    asService(async () => (await db.query<{ r: T }>(sql, params)).rows[0]!.r);

  it("gives a new account its first workspace as it is created, with a random id since part 3", async () => {
    const created = randomUUID();
    await db.query("insert into auth.users(id, email_confirmed_at) values ($1, clock_timestamp())", [created]);
    const workspace = await db.query<{ id: string; name: string; created_by: string; free_allowance: boolean }>(
      "select id, name, created_by, free_allowance from public.workspaces where created_by = $1",
      [created],
    );
    expect(workspace.rows).toEqual([
      { id: expect.any(String), name: "My workspace", created_by: created, free_allowance: true },
    ]);
    const first = workspace.rows[0]!.id;
    expect(first).not.toBe(created);
    expect(
      (
        await db.query("select role from public.workspace_members where workspace_id = $1 and user_id = $2", [
          first,
          created,
        ])
      ).rows,
    ).toEqual([{ role: "owner" }]);
    expect(
      (await db.query("select workspace_id from fluid_private.free_allowance_claims where user_id = $1", [created]))
        .rows,
    ).toEqual([{ workspace_id: first }]);
  });

  it("points the workspace's data at public.workspaces and a person's records at auth.users", async () => {
    for (const constraint of [
      "projects_owner_id_fkey",
      "home_attachments_owner_id_fkey",
      "project_create_requests_owner_id_fkey",
      "generation_runs_owner_id_fkey",
      "generation_outputs_owner_id_fkey",
      "credit_accounts_owner_id_fkey",
      "credit_entries_owner_id_fkey",
      "billing_customers_owner_id_fkey",
      "billing_subscriptions_owner_id_fkey",
      "billing_invoice_grants_owner_id_fkey",
    ])
      expect(await foreignKeyTarget(db, constraint), constraint).toEqual(["workspaces"]);
    for (const constraint of [
      "account_profiles_owner_id_fkey",
      "app_admins_user_id_fkey",
      "shared_http_requests_owner_id_fkey",
    ])
      expect(await foreignKeyTarget(db, constraint), constraint).toEqual(["auth.users"]);
    // A row of a workspace that does not exist is refused.
    const refused = await failure(() =>
      db.query("insert into public.usage_accounts(owner_id, limit_microusd) values ($1, 1000)", [randomUUID()]),
    );
    expect(refused.code).toBe("23503");
    // Work done the usual way lands in the person's first workspace.
    const project = await seedProject(db, OWNER_A);
    const owner = await db.query<{ owner_id: string }>("select owner_id from public.projects where id = $1", [
      project.id,
    ]);
    expect(owner.rows[0]?.owner_id).toBe(OWNER_A);
  });

  it("sets the member limit of each plan, counting the owner", async () => {
    const { rows } = await db.query("select id, max_members from fluid_private.plans order by max_members");
    expect(rows).toEqual([
      { id: "free", max_members: 1 },
      { id: "pro", max_members: 3 },
      { id: "studio", max_members: 10 },
    ]);
  });

  it("lets nobody read or write workspaces, memberships or allowance claims directly", async () => {
    for (const role of ["authenticated", "anon"] as const)
      for (const sql of [
        "select * from public.workspaces",
        "select * from public.workspace_members",
        "select * from fluid_private.free_allowance_claims",
        `insert into public.workspaces(name) values ('Taken')`,
        `insert into public.workspace_members(workspace_id, user_id, role) values ('${OWNER_A}', '${OWNER_B}', 'member')`,
        `update public.workspaces set name = 'Taken' where id = '${OWNER_A}'`,
      ]) {
        const refused = await failure(() => asRole(db, role, role === "anon" ? null : OWNER_B, () => db.query(sql)));
        expect(refused.code, `${role}: ${sql}`).toBe("42501");
      }
    for (const sql of [
      `select fluid_private.create_first_workspace('${OWNER_B}', 'Mine')`,
      "select fluid_private.first_workspace_for_new_account()",
    ]) {
      const refused = await failure(() => asRole(db, "authenticated", OWNER_B, () => db.query(sql)));
      expect(refused.code, sql).toBe("42501");
    }
  });

  it("keeps one owner per workspace", async () => {
    const refused = await failure(() =>
      db.query("insert into public.workspace_members(workspace_id, user_id, role) values ($1, $2, 'owner')", [
        OWNER_A,
        OWNER_B,
      ]),
    );
    expect(refused.code).toBe("23505");
  });

  it("keeps the files of a workspace that is not an account when cleaning up orphaned files", async () => {
    const shared = randomUUID();
    await db.query("insert into public.workspaces(id, name, created_by) values ($1, 'Studio team', $2)", [
      shared,
      OWNER_A,
    ]);
    await db.query(
      "insert into storage.buckets(id, name) values ('fluid-assets', 'fluid-assets') on conflict do nothing",
    );
    const kept = `${shared}/home/${randomUUID()}/${randomUUID()}`,
      orphaned = `${randomUUID()}/home/${randomUUID()}/${randomUUID()}`;
    await db.query(
      "insert into storage.objects(bucket_id, name, owner_id, created_at) values ('fluid-assets', $1, $3, now() - interval '2 days'), ('fluid-assets', $2, $3, now() - interval '2 days')",
      [kept, orphaned, OWNER_A],
    );
    const listed = await asService(async () =>
      (await db.query<{ name: string }>("select public.orphaned_storage_objects() as name")).rows.map(
        (row) => row.name,
      ),
    );
    expect(listed).toContain(orphaned);
    expect(listed).not.toContain(kept);
  });

  it("removes the person's membership and first workspace when the account is deleted", async () => {
    await seedProject(db, OWNER_A);
    await call("select public.account_deletion_begin($1) as r", [OWNER_A]);
    const purged = await call<{ tables: Record<string, number> }>("select public.account_deletion_purge($1) as r", [
      OWNER_A,
    ]);
    expect(purged.tables).toMatchObject({ "public.workspace_members": 1, "public.workspaces": 1 });
    expect((await db.query("select 1 from public.workspaces where id = $1", [OWNER_A])).rows).toEqual([]);
    expect((await db.query("select 1 from public.workspace_members where user_id = $1", [OWNER_A])).rows).toEqual([]);
    // The free credits stay claimed, and the other account keeps its workspace.
    expect(
      (await db.query("select 1 from fluid_private.free_allowance_claims where user_id = $1", [OWNER_A])).rows,
    ).toHaveLength(1);
    expect((await db.query("select 1 from public.workspaces where id = $1", [OWNER_B])).rows).toHaveLength(1);
    // Nothing of the workspace blocks deleting the account afterwards.
    await db.query("delete from storage.objects where name like $1", [`${OWNER_A}/%`]);
    await db.query("delete from auth.users where id = $1", [OWNER_A]);
  });

  it("refuses to delete an account directly while it still has a workspace", async () => {
    const refused = await failure(() => db.query("delete from auth.users where id = $1", [OWNER_B]));
    expect(refused.code).toBe("23503");
  });
});
