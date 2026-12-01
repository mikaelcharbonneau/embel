import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { asRole, createTestDatabase, resetFixture, type TestDatabase } from "./local-supabase";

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
