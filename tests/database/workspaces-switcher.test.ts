import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  asRole,
  createTestDatabase,
  HASH,
  OWNER_A,
  OWNER_B,
  resetFixture,
  sessionIdFor,
  type TestDatabase,
} from "./local-supabase";

// Workspaces, part 3 (supabase/migrations/20261202110000_workspaces_switcher.sql,
// docs/workspaces-part3-contract.md): a new account's first workspace has a random id, a person
// chooses, creates, renames and deletes workspaces, and deleting an account deletes the
// workspaces it owns first. Synthetic local accounts on the migrated PGlite schema.

let db: TestDatabase;

async function failure(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return error as { message: string; code?: string };
  }
  throw new Error("Expected a failure");
}
const as = <T>(person: string, run: () => Promise<T>) => asRole(db, "authenticated", person, run);
const asService = <T>(run: () => Promise<T>) => asRole(db, "service_role", null, run);
const value = <T>(person: string, sql: string, params: unknown[] = []) =>
  as(person, async () => (await db.query<{ v: T }>(sql, params)).rows[0]!.v);
const serviceValue = <T>(sql: string, params: unknown[] = []) =>
  asService(async () => (await db.query<{ v: T }>(sql, params)).rows[0]!.v);

type Listed = { id: string; name: string; role: string; first: boolean; member_count: number };
const list = (person: string) =>
  as(person, async () => (await db.query<Listed>("select * from public.list_my_workspaces()")).rows);

/** A brand-new account, as sign-up creates it: its first workspace comes from the trigger. */
async function newAccount() {
  const person = randomUUID();
  await db.query("insert into auth.users(id, email_confirmed_at) values ($1, clock_timestamp())", [person]);
  await db.query("insert into auth.sessions(id, user_id) values ($1, $2)", [sessionIdFor(person), person]);
  const first = (
    await db.query<{ id: string }>("select id from public.workspaces where created_by = $1 and free_allowance", [
      person,
    ])
  ).rows[0]!.id;
  return { person, first };
}

const brand = (person: string, workspace?: string, title = "Fixture brand") =>
  as(person, async () => {
    const { rows } = await db.query<{ id: string; owner_id: string }>(
      workspace
        ? "select id, owner_id from public.create_project('complete_brand', $1, $2::jsonb, $3, $4)"
        : "select id, owner_id from public.create_project('complete_brand', $1, $2::jsonb, $3)",
      workspace
        ? [title, { description: "Synthetic fixture" }, HASH, workspace]
        : [title, { description: "Synthetic fixture" }, HASH],
    );
    return rows[0]!;
  });

beforeAll(async () => {
  db = await createTestDatabase();
}, 120_000);
afterAll(async () => db?.close());
beforeEach(async () => {
  await resetFixture(db);
  await db.exec("insert into storage.buckets(id, name) values('fluid-assets','fluid-assets') on conflict do nothing");
});

describe("a new account's first workspace", () => {
  it("has a random id, and brands are created in it through the old signature and the overload", async () => {
    const { person, first } = await newAccount();
    expect(first).not.toBe(person);
    expect(await list(person)).toEqual([
      { id: first, name: "My workspace", role: "owner", first: true, member_count: 1 },
    ]);
    // The signatures without a workspace act on the person's first workspace, found by lookup.
    const old = await brand(person);
    expect(old.owner_id).toBe(first);
    const named = await brand(person, first);
    expect(named.owner_id).toBe(first);
    expect(await value(person, "select public.current_workspace() as v")).toBe(first);
    // Existing accounts keep theirs (their own id).
    expect((await brand(OWNER_A)).owner_id).toBe(OWNER_A);
  });

  it("is not a workspace for anyone else", async () => {
    const { first } = await newAccount();
    const refused = await failure(() => brand(OWNER_B, first));
    expect(refused.code).toBe("P0002");
  });
});

describe("choosing a workspace", () => {
  it("lists the person's workspaces and keeps the requested one only while they belong to it", async () => {
    const created = await value<string>(OWNER_A, "select public.create_workspace('Studio clients') as v");
    expect(created).not.toBe(OWNER_A);
    expect(await list(OWNER_A)).toEqual([
      { id: OWNER_A, name: "My workspace", role: "owner", first: true, member_count: 1 },
      { id: created, name: "Studio clients", role: "owner", first: false, member_count: 1 },
    ]);
    // Creating it made it current; a requested workspace the person belongs to wins.
    expect(await value(OWNER_A, "select public.current_workspace() as v")).toBe(created);
    expect(await value(OWNER_A, "select public.current_workspace($1) as v", [OWNER_A])).toBe(OWNER_A);
    // Someone else's workspace is never answered; the person's own current one is.
    expect(await value(OWNER_A, "select public.current_workspace($1) as v", [OWNER_B])).toBe(created);
    expect(await value(OWNER_B, "select public.current_workspace($1) as v", [created])).toBe(OWNER_B);
    // Not callable signed out.
    const anon = await failure(() => asRole(db, "anon", null, () => db.query("select public.current_workspace()")));
    expect(anon.code).toBe("42501");
  });

  it("remembers the choice in the profile, creating it when missing, without advancing its revision", async () => {
    const { person, first } = await newAccount();
    const other = await value<string>(person, "select public.create_workspace('Second') as v");
    expect(await value(person, "select public.set_current_workspace($1) as v", [first])).toBe(first);
    const profile = await db.query<{ current_workspace_id: string; revision: number }>(
      "select current_workspace_id, revision from public.account_profiles where owner_id = $1",
      [person],
    );
    expect(profile.rows).toEqual([{ current_workspace_id: first, revision: 1 }]);
    await value(person, "select public.set_current_workspace($1) as v", [other]);
    expect(
      (
        await db.query("select current_workspace_id, revision from public.account_profiles where owner_id = $1", [
          person,
        ])
      ).rows,
    ).toEqual([{ current_workspace_id: other, revision: 1 }]);
    // A profile edit still advances it, as before.
    await as(person, () =>
      db.query("update public.account_profiles set full_name = 'Ada' where owner_id = $1", [person]),
    );
    expect(
      (
        await db.query<{ revision: number }>("select revision from public.account_profiles where owner_id = $1", [
          person,
        ])
      ).rows[0]!.revision,
    ).toBe(2);
    // Another person's workspace cannot be chosen.
    expect((await failure(() => value(person, "select public.set_current_workspace($1) as v", [OWNER_B]))).code).toBe(
      "P0002",
    );
    // Nobody can write the column directly.
    expect(
      (
        await failure(() =>
          as(person, () =>
            db.query("update public.account_profiles set current_workspace_id = $2 where owner_id = $1", [
              person,
              first,
            ]),
          ),
        )
      ).code,
    ).toBe("42501");
  });
});

describe("creating and renaming", () => {
  it("creates workspaces with random ids and no Free allowance, at most five owned", async () => {
    const ids: string[] = [];
    for (const name of ["One", "Two", "Three", "Four"])
      ids.push(await value<string>(OWNER_A, "select public.create_workspace($1) as v", [name]));
    const rows = await db.query<{ free_allowance: boolean; created_by: string }>(
      "select free_allowance, created_by from public.workspaces where id = any($1::uuid[])",
      [ids],
    );
    expect(rows.rows.every((row) => !row.free_allowance && row.created_by === OWNER_A)).toBe(true);
    // Five owned with the first: the sixth is refused.
    const refused = await failure(() => value(OWNER_A, "select public.create_workspace('Six') as v"));
    expect(refused).toMatchObject({ code: "55000", message: "workspace_limit" });
    for (const name of ["", "   ", "x".repeat(81), "Line\nbreak"])
      expect((await failure(() => value(OWNER_B, "select public.create_workspace($1) as v", [name]))).code).toBe(
        "22023",
      );
    expect(
      (
        await db.query("select name from public.workspaces where id = $1", [
          await value<string>(OWNER_B, "select public.create_workspace('  Trimmed  ') as v"),
        ])
      ).rows,
    ).toEqual([{ name: "Trimmed" }]);
  });

  it("lets only the owner rename", async () => {
    const shared = await value<string>(OWNER_A, "select public.create_workspace('Shared') as v");
    await db.query("insert into public.workspace_members(workspace_id, user_id, role) values ($1, $2, 'member')", [
      shared,
      OWNER_B,
    ]);
    expect((await list(OWNER_B)).find((row) => row.id === shared)).toMatchObject({ role: "member", member_count: 2 });
    expect(
      (await failure(() => value(OWNER_B, "select public.rename_workspace($1, 'Taken') as v", [shared]))).code,
    ).toBe("P0002");
    await value(OWNER_A, "select public.rename_workspace($1, 'Agency') as v", [shared]);
    expect((await db.query("select name from public.workspaces where id = $1", [shared])).rows).toEqual([
      { name: "Agency" },
    ]);
  });
});

describe("deleting a workspace", () => {
  async function seedWorkspace(person: string, workspace: string) {
    const project = await brand(person, workspace);
    await db
      .query("insert into public.credit_entries(owner_id, delta, kind) values ($1, 25, 'grant')", [workspace])
      .catch(() => undefined);
    const run = await as(
      person,
      async () =>
        (
          await db.query<{ id: string }>(
            "select id from public.start_generation($1, 'engine.probe', $2, '{}'::jsonb)",
            [project.id, `workspace-delete-${randomUUID()}`],
          )
        ).rows[0]!,
    );
    const path = `${workspace}/${project.id}/${randomUUID()}/${randomUUID()}`;
    await db.query("insert into storage.objects(bucket_id, name, owner_id) values ('fluid-assets', $1, $2)", [
      path,
      person,
    ]);
    return { project, run, path };
  }

  it("refuses the first workspace, a member and a stranger", async () => {
    const shared = await value<string>(OWNER_A, "select public.create_workspace('Shared') as v");
    await db.query("insert into public.workspace_members(workspace_id, user_id, role) values ($1, $2, 'member')", [
      shared,
      OWNER_B,
    ]);
    expect(
      await failure(() => value(OWNER_A, "select public.request_workspace_deletion($1) as v", [OWNER_A])),
    ).toMatchObject({ code: "55000", message: "first_workspace" });
    expect(
      (await failure(() => value(OWNER_B, "select public.request_workspace_deletion($1) as v", [shared]))).code,
    ).toBe("P0002");
    const { person } = await newAccount();
    expect(
      (await failure(() => value(person, "select public.request_workspace_deletion($1) as v", [shared]))).code,
    ).toBe("P0002");
    // The server-only steps are not callable from the browser's roles.
    for (const sql of [
      "select public.workspace_deletion_begin($1)",
      "select public.workspace_deletion_purge($1)",
      "select public.workspace_deletion_complete($1)",
      "select public.account_owned_workspaces($1)",
    ])
      expect((await failure(() => as(OWNER_A, () => db.query(sql, [shared])))).code, sql).toBe("42501");
    expect((await failure(() => as(OWNER_A, () => db.query("select public.workspace_deletions_pending()")))).code).toBe(
      "42501",
    );
  });

  it("hides the workspace at once, then deletes its rows, keeps the accounting and leaves others alone", async () => {
    const { person, first } = await newAccount();
    const doomed = await value<string>(person, "select public.create_workspace('Doomed') as v");
    const seeded = await seedWorkspace(person, doomed);
    const kept = await seedWorkspace(person, first);
    const before = await db.query("select to_jsonb(p) as row from public.projects p where owner_id = $1", [first]);

    await value(person, "select public.request_workspace_deletion($1) as v", [doomed]);
    expect((await list(person)).map((row) => row.id)).toEqual([first]);
    // Its current choice falls back to the first workspace; naming it is refused.
    expect(await value(person, "select public.current_workspace($1) as v", [doomed])).toBe(first);
    expect(
      await serviceValue<{ workspace_id: string }[]>(
        "select coalesce(jsonb_agg(to_jsonb(p)), '[]') as v from public.workspace_deletions_pending('0 seconds') p",
      ),
    ).toEqual([{ workspace_id: doomed, state: "started" }]);

    await serviceValue("select public.workspace_deletion_begin($1) as v", [doomed]);
    const purged = await serviceValue<{ deletedRows: number; tables: Record<string, number> }>(
      "select public.workspace_deletion_purge($1) as v",
      [doomed],
    );
    expect(purged.deletedRows).toBeGreaterThan(0);
    expect(purged.tables).toMatchObject({ "public.projects": 1, "public.generation_runs": 1 });
    for (const table of [
      "public.projects",
      "public.generation_runs",
      "public.credit_entries",
      "public.project_revisions",
    ])
      expect((await db.query(`select 1 from ${table} where owner_id = $1`, [doomed])).rows, table).toEqual([]);
    // The anonymised accounting copy is kept under the workspace's receipt.
    expect(
      (
        await db.query(
          `select u.source from fluid_private.deleted_account_usage u
             join fluid_private.account_deletion_receipts r on r.id = u.receipt_id
            where r.subject_kind = 'workspace' and r.pending_owner_id = $1 order by u.source`,
          [doomed],
        )
      ).rows.map((row) => (row as { source: string }).source),
    ).toContain("generation_run");
    // Its files are listed for the server to remove; the completion needs the rows gone first.
    expect(await serviceValue<string>("select public.account_storage_objects($1) as v", [doomed])).toBe(seeded.path);
    await db.query("delete from storage.objects where name = $1", [seeded.path]);
    await serviceValue("select public.workspace_deletion_complete($1) as v", [doomed]);
    expect((await db.query("select 1 from public.workspaces where id = $1", [doomed])).rows).toEqual([]);
    expect((await db.query("select 1 from public.workspace_members where workspace_id = $1", [doomed])).rows).toEqual(
      [],
    );
    expect(
      (
        await db.query(
          "select state, pending_owner_id from fluid_private.account_deletion_receipts where subject_kind = 'workspace'",
        )
      ).rows,
    ).toEqual([{ state: "completed", pending_owner_id: null }]);
    // Repeating the completion is a no-op; the other workspace is untouched.
    await serviceValue("select public.workspace_deletion_complete($1) as v", [doomed]);
    expect(
      (await db.query("select to_jsonb(p) as row from public.projects p where owner_id = $1", [first])).rows,
    ).toEqual(before.rows);
    expect((await db.query("select 1 from storage.objects where name = $1", [kept.path])).rows).toHaveLength(1);
    // A person who chose it forgets it.
    expect(
      (await db.query("select current_workspace_id from public.account_profiles where owner_id = $1", [person])).rows,
    ).toEqual([{ current_workspace_id: null }]);
  });
});

describe("deleting an account with workspaces", () => {
  it("refuses the account purge while the person owns another workspace, then purges everything", async () => {
    const { person, first } = await newAccount();
    await brand(person);
    const second = await value<string>(person, "select public.create_workspace('Second') as v");
    await brand(person, second);
    expect(
      await serviceValue(
        "select coalesce(jsonb_agg(to_jsonb(w) order by w.workspace_id), '[]') as v from public.account_owned_workspaces($1) w",
        [person],
      ),
    ).toEqual([first, second].sort().map((workspace_id) => ({ workspace_id, member_count: 1 })));
    await serviceValue("select public.account_deletion_begin($1) as v", [person]);
    expect(await failure(() => serviceValue("select public.account_deletion_purge($1) as v", [person]))).toMatchObject({
      code: "55000",
      message: "workspaces_remaining",
    });
    for (const workspace of [first, second]) {
      await serviceValue("select public.workspace_deletion_begin($1) as v", [workspace]);
      await serviceValue("select public.workspace_deletion_purge($1) as v", [workspace]);
      await serviceValue("select public.workspace_deletion_complete($1) as v", [workspace]);
    }
    await serviceValue("select public.account_deletion_purge($1) as v", [person]);
    expect((await db.query("select 1 from public.workspace_members where user_id = $1", [person])).rows).toEqual([]);
    await db.query("delete from auth.users where id = $1", [person]);
    await serviceValue("select public.account_deletion_complete($1) as v", [person]);
    // Pending account deletions never include a workspace's receipt.
    expect(
      await serviceValue(
        "select coalesce(jsonb_agg(p), '[]') as v from public.account_deletions_pending('0 seconds') p",
      ),
    ).toEqual([]);
  });

  it("purges an account from before part 3 as before, its first workspace included", async () => {
    await brand(OWNER_A);
    await serviceValue("select public.account_deletion_begin($1) as v", [OWNER_A]);
    const purged = await serviceValue<{ tables: Record<string, number> }>(
      "select public.account_deletion_purge($1) as v",
      [OWNER_A],
    );
    expect(purged.tables).toMatchObject({ "public.workspace_members": 1, "public.workspaces": 1 });
  });
});

describe("billing a workspace", () => {
  it("links a Stripe customer to a workspace with a random id, and to nothing that is not a workspace", async () => {
    const { first } = await newAccount();
    expect(await serviceValue("select public.billing_link_customer($1, 'cus_FixtureNew') as v", [first])).toBe(
      "cus_FixtureNew",
    );
    // The first customer stays.
    expect(await serviceValue("select public.billing_link_customer($1, 'cus_FixtureOther') as v", [first])).toBe(
      "cus_FixtureNew",
    );
    expect(
      (await failure(() => serviceValue("select public.billing_link_customer($1, 'cus_Fixture') as v", [randomUUID()])))
        .code,
    ).toBe("P0002");
    expect(
      (await failure(() => as(OWNER_A, () => db.query("select public.billing_link_customer($1, 'cus_X')", [first]))))
        .code,
    ).toBe("42501");
  });
});
