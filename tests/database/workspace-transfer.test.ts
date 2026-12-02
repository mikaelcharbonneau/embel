import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  asRole,
  createTestDatabase,
  HASH,
  insertExistingAccounts,
  resetFixture,
  type TestDatabase,
} from "./local-supabase";

// Transferring a workspace and what blocks deleting an account
// (supabase/migrations/20261202140100_workspace_transfer.sql, docs/workspaces.md part 6).
// Synthetic accounts and workspaces with random ids on the migrated PGlite schema.

let db: TestDatabase;
// A owns W; C is a member of W; B belongs to nothing of A's.
let A: string, B: string, C: string, W: string;

async function failure(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return error as { message: string; code?: string };
  }
  throw new Error("Expected a failure");
}
const as = <R>(person: string, run: () => Promise<R>) => asRole(db, "authenticated", person, run);
const rows = async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await db.query<R>(sql, params)).rows;
const transfer = (person: string, workspace: string, to: string) =>
  as(
    person,
    async () =>
      (
        await db.query<{ r: { ownerId: string; previousOwnerId: string; freeAllowanceEnded: boolean } }>(
          "select public.transfer_workspace_ownership($1, $2) as r",
          [workspace, to],
        )
      ).rows[0]!.r,
  );
const members = (workspace: string) =>
  rows<{ user_id: string; role: string }>(
    "select user_id, role from public.workspace_members where workspace_id = $1 order by role, user_id",
    [workspace],
  );
const blockers = (person: string) =>
  asRole(
    db,
    "service_role",
    null,
    async () =>
      (
        await db.query<{ workspace_id: string; name: string; member_count: number }>(
          "select * from public.account_deletion_blockers($1)",
          [person],
        )
      ).rows,
  );

async function workspace(owner: string, name: string, others: string[] = [], firstOf = false) {
  const id = randomUUID();
  await db.query("insert into public.workspaces(id, name, created_by, free_allowance) values ($1, $2, $3, $4)", [
    id,
    name,
    owner,
    firstOf,
  ]);
  await db.query("insert into public.workspace_members(workspace_id, user_id, role) values ($1, $2, 'owner')", [
    id,
    owner,
  ]);
  for (const other of others)
    await db.query("insert into public.workspace_members(workspace_id, user_id, role) values ($1, $2, 'member')", [
      id,
      other,
    ]);
  return id;
}

beforeAll(async () => {
  db = await createTestDatabase();
}, 180_000);
afterAll(async () => db?.close());
beforeEach(async () => {
  await resetFixture(db);
  [A, B, C] = [randomUUID(), randomUUID(), randomUUID()];
  await db.query(
    "insert into auth.users(id, email, email_confirmed_at) values ($1, 'ada@example.test', now()), ($2, 'bo@example.test', now()), ($3, 'cy@example.test', now())",
    [A, B, C],
  );
  await db.query("insert into public.account_profiles(owner_id, full_name) values ($1, 'Cy Member')", [C]);
  W = await workspace(A, "Studio", [C], true);
});

describe("transferring a workspace", () => {
  it("makes a member the only owner and keeps the old owner as a member", async () => {
    const listed = await as(
      A,
      async () => (await db.query("select * from public.workspace_transfer_candidates($1)", [W])).rows,
    );
    expect(listed).toEqual([expect.objectContaining({ user_id: C, email: "cy@example.test", full_name: "Cy Member" })]);

    const result = await transfer(A, W, C);
    expect(result).toMatchObject({ ownerId: C, previousOwnerId: A, freeAllowanceEnded: true });
    expect(await members(W)).toEqual([
      { user_id: A, role: "member" },
      { user_id: C, role: "owner" },
    ]);
    // The Free plan's monthly credits go to each person's own first workspace only.
    expect(
      (await rows<{ free_allowance: boolean }>("select free_allowance from public.workspaces where id = $1", [W]))[0],
    ).toEqual({
      free_allowance: false,
    });
    // The new owner can hand it back; the former owner no longer can.
    expect((await failure(() => transfer(A, W, C))).message).toBe("not_found");
    expect(await transfer(C, W, A)).toMatchObject({ ownerId: A, freeAllowanceEnded: false });
  });

  it("is refused to members and strangers, and to anyone who is not already a member", async () => {
    expect((await failure(() => transfer(C, W, C))).message).toBe("not_found");
    expect((await failure(() => transfer(B, W, B))).message).toBe("not_found");
    expect(
      (await failure(() => as(C, () => db.query("select * from public.workspace_transfer_candidates($1)", [W]))))
        .message,
    ).toBe("not_found");
    expect((await failure(() => transfer(A, W, B))).message).toBe("transfer_member_required");
    expect((await failure(() => transfer(A, W, A))).message).toBe("transfer_member_required");
    expect((await failure(() => transfer(A, randomUUID(), C))).message).toBe("not_found");
    expect(await members(W)).toEqual([
      { user_id: C, role: "member" },
      { user_id: A, role: "owner" },
    ]);
  });

  it("is refused when the new owner already owns 5 workspaces", async () => {
    for (let index = 0; index < 5; index++) await workspace(C, `Own ${index}`);
    expect((await failure(() => transfer(A, W, C))).message).toBe("transfer_owner_limit");
    expect(await members(W)).toContainEqual({ user_id: A, role: "owner" });
  });

  it("is not open to anonymous or server roles", async () => {
    for (const role of ["anon", "service_role"] as const)
      expect(
        (
          await failure(() =>
            asRole(db, role, null, () => db.query("select public.transfer_workspace_ownership($1, $2)", [W, C])),
          )
        ).message,
      ).toMatch(/permission denied/u);
    expect(
      (await failure(() => as(A, () => db.query("select * from public.account_deletion_blockers($1)", [A])))).message,
    ).toMatch(/permission denied/u);
  });
});

describe("what blocks deleting an account", () => {
  it("lists the workspaces the person owns that others belong to, and none after a transfer or a removal", async () => {
    const solo = await workspace(A, "Solo");
    const shared = await workspace(A, "Shared", [B]);
    expect((await blockers(A)).map((row) => row.name)).toEqual(["Studio", "Shared"]);
    expect(await blockers(A)).toContainEqual({ workspace_id: shared, name: "Shared", member_count: 2 });
    expect((await blockers(A)).map((row) => row.workspace_id)).not.toContain(solo);

    await transfer(A, W, C);
    await db.query("delete from public.workspace_members where workspace_id = $1 and user_id = $2", [shared, B]);
    expect(await blockers(A)).toEqual([]);
    // The new owner is now the one who cannot leave it behind.
    expect((await blockers(C)).map((row) => row.name)).toEqual(["Studio"]);
  });
});

describe("deleting an account with workspaces", () => {
  const service = <R = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    asRole(db, "service_role", null, async () => (await db.query<{ r: R }>(sql, params)).rows[0]!.r);
  /** The server's steps (src/server/account/deletion.ts): the workspaces the account owns, then the account. */
  async function deleteAccount(person: string) {
    await service("select public.account_deletion_begin($1) as r", [person]);
    const owned = await asRole(db, "service_role", null, async () =>
      (
        await db.query<{ workspace_id: string }>("select * from public.account_owned_workspaces($1)", [person])
      ).rows.map((row) => row.workspace_id),
    );
    for (const workspace of owned) {
      await service("select public.workspace_deletion_begin($1) as r", [workspace]);
      await service("select public.workspace_deletion_purge($1) as r", [workspace]);
      await service("select public.workspace_deletion_complete($1) as r", [workspace]);
    }
    return service<{ deletedRows: number; firstWorkspaceKept: boolean }>(
      "select public.account_deletion_purge($1) as r",
      [person],
    );
  }
  const brandIn = (person: string, workspace: string) =>
    as(
      person,
      async () =>
        (
          await db.query<{ id: string }>("select (public.create_project('complete_brand','Kept',$1::jsonb,$2,$3)).id", [
            JSON.stringify({ description: "Brand of a shared workspace" }),
            HASH,
            workspace,
          ])
        ).rows[0]!.id,
    );

  it("is refused while the person owns a workspace someone else belongs to, their first workspace included", async () => {
    // W (A owns, C belongs) blocks; so does A's first workspace once B joins it.
    expect((await failure(() => service("select public.account_deletion_begin($1) as r", [A]))).message).toBe(
      "workspace_has_members",
    );
    const L = randomUUID();
    await insertExistingAccounts(db, [L]);
    await db.query("insert into public.workspace_members(workspace_id, user_id, role) values ($1, $2, 'member')", [
      L,
      B,
    ]);
    expect((await blockers(L)).map((row) => row.workspace_id)).toEqual([L]);
    expect((await failure(() => service("select public.account_deletion_begin($1) as r", [L]))).message).toBe(
      "workspace_has_members",
    );
    // A receipt opened before someone joined cannot purge them away either.
    await db.query("delete from public.workspace_members where workspace_id = $1 and user_id = $2", [L, B]);
    await service("select public.account_deletion_begin($1) as r", [L]);
    await db.query("insert into public.workspace_members(workspace_id, user_id, role) values ($1, $2, 'member')", [
      L,
      B,
    ]);
    expect((await failure(() => service("select public.account_deletion_purge($1) as r", [L]))).message).toBe(
      "workspace_has_members",
    );
    expect((await rows("select id from public.workspaces where id = $1", [L])).length).toBe(1);
  });

  it("is allowed after a transfer or a removal; the workspaces only the person was in go with the account", async () => {
    const solo = await workspace(A, "Solo");
    const shared = await workspace(A, "Shared", [B]);
    const kept = await brandIn(A, W);
    await transfer(A, W, C);
    await db.query("delete from public.workspace_members where workspace_id = $1 and user_id = $2", [shared, B]);
    expect(await blockers(A)).toEqual([]);

    const purged = await deleteAccount(A);
    expect(purged.firstWorkspaceKept).toBe(false);
    expect(await rows("select id from public.workspaces where id = any($1::uuid[])", [[solo, shared]])).toEqual([]);
    expect(await rows("select user_id from public.workspace_members where user_id = $1", [A])).toEqual([]);
    // The transferred workspace stays with its new owner and its brand.
    expect(await members(W)).toEqual([{ user_id: C, role: "owner" }]);
    expect(await rows("select owner_id from public.projects where id = $1", [kept])).toEqual([{ owner_id: W }]);
  });

  it("keeps a first workspace with the account's own id that was handed to someone else, with its data", async () => {
    const L = randomUUID();
    await insertExistingAccounts(db, [L]);
    await db.query("insert into public.account_profiles(owner_id, full_name) values ($1, 'Lea Legacy')", [L]);
    await db.query("insert into public.workspace_members(workspace_id, user_id, role) values ($1, $2, 'member')", [
      L,
      C,
    ]);
    const brand = await brandIn(L, L);
    await db.query(
      "insert into public.credit_entries(owner_id, delta, kind, note) values ($1, 30, 'grant', 'fixture')",
      [L],
    );
    await transfer(L, L, C);

    const purged = await deleteAccount(L);
    expect(purged.firstWorkspaceKept).toBe(true);
    expect(
      await asRole(
        db,
        "service_role",
        null,
        async () =>
          (await db.query<{ v: boolean }>("select public.account_first_workspace_kept($1) as v", [L])).rows[0]!.v,
      ),
    ).toBe(true);
    // The workspace, its owner, its brand and its credits stay; the person's own records go.
    expect(await members(L)).toEqual([{ user_id: C, role: "owner" }]);
    expect(await rows("select id, owner_id, created_by from public.projects where id = $1", [brand])).toEqual([
      { id: brand, owner_id: L, created_by: null },
    ]);
    expect(await rows("select delta from public.credit_entries where owner_id = $1", [L])).toEqual([{ delta: 30 }]);
    expect(await rows("select owner_id from public.account_profiles where owner_id = $1", [L])).toEqual([]);
    expect(await rows("select created_by from public.workspaces where id = $1", [L])).toEqual([{ created_by: null }]);
    // No accounting copy was made of a workspace that stays.
    const receipt = await rows<{ id: string }>(
      "select id from fluid_private.account_deletion_receipts where pending_owner_id = $1 and subject_kind = 'account'",
      [L],
    );
    expect(
      await rows("select 1 from fluid_private.deleted_account_usage where receipt_id = $1", [receipt[0]!.id]),
    ).toEqual([]);
    // The Auth user can then go: nothing of the workspace still points at the person.
    await db.query("delete from auth.users where id = $1", [L]);
    expect(await members(L)).toEqual([{ user_id: C, role: "owner" }]);
  });
});

describe("Download my data", () => {
  it("names the export's tables about a person; every other one holds a workspace's data", async () => {
    const tables = await as(A, async () =>
      (await db.query<{ t: string }>("select t from public.account_export_person_tables() t")).rows.map((row) => row.t),
    );
    expect(tables).toContain("account_profiles");
    for (const table of ["projects", "generation_runs", "credit_entries", "assets", "home_attachments"])
      expect(tables).not.toContain(table);
  });
});
