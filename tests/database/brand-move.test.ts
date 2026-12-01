import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { asRole, createTestDatabase, enqueue, HASH, resetFixture, type TestDatabase } from "./local-supabase";
import { reviewedStrategy } from "../fixtures/reviewed-strategy";

// Moving a brand between workspaces (supabase/migrations/20261202140000_brand_move.sql,
// docs/workspaces.md part 6). Synthetic accounts and workspaces with random ids on the migrated
// PGlite schema; Storage objects are rows of the fixture's storage.objects, copied and removed
// here the way the server does through the Storage API. No live service.

let db: TestDatabase;
// A owns the source workspace and belongs to the target; C is a member of the source only; B owns the target.
let A: string, B: string, C: string, S: string, T: string;

async function failure(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return error as { message: string; code?: string };
  }
  throw new Error("Expected a failure");
}
const as = <R>(person: string, run: () => Promise<R>) => asRole(db, "authenticated", person, run);
const asService = <R>(run: () => Promise<R>) => asRole(db, "service_role", null, run);
const service = async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  asService(async () => (await db.query<{ r: R }>(sql, params)).rows[0]!.r);
const rows = async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await db.query<R>(sql, params)).rows;

type Move = { id: string; state: string; reason: string | null; filesPending?: boolean };
const requestMove = (person: string, project: string, target: string) =>
  as(
    person,
    async () =>
      (await db.query<{ r: Move }>("select public.request_brand_move($1, $2) as r", [project, target])).rows[0]!.r,
  );

/** What the server does with the Storage API: copy each listed file, then re-key. */
async function copyFiles(move: string) {
  const pending = await asService(
    async () =>
      (
        await db.query<{ source_path: string; target_path: string }>(
          "select * from public.brand_move_pending_copies($1, 1000)",
          [move],
        )
      ).rows,
  );
  for (const file of pending)
    await db.query("insert into storage.objects(bucket_id, name) values ('fluid-assets', $1)", [file.target_path]);
  return pending;
}
async function removeFiles(move: string) {
  const paths = (await asService(async () =>
    (await db.query<{ p: string }>("select p from public.brand_move_pending_removals($1, 1000) p", [move])).rows.map(
      (row) => row.p,
    ),
  )) as string[];
  if (paths.length)
    await db.query("delete from storage.objects where bucket_id = 'fluid-assets' and name = any($1::text[])", [paths]);
  return paths;
}
async function runMove(move: string) {
  await copyFiles(move);
  const rekeyed = await service<Move>("select public.brand_move_rekey($1) as r", [move]);
  await copyFiles(move);
  await removeFiles(move);
  const finished = await service<Move>("select public.brand_move_finish($1) as r", [move]);
  return { rekeyed, finished };
}

/** Every table whose rows belong to one brand, with how many rows the brand has there per workspace. */
async function brandRows(project: string) {
  const tables = await rows<{ rel: string }>(
    "select c.relnamespace::regnamespace::text || '.' || c.relname as rel from fluid_private.brand_move_tables() x join pg_class c on c.oid = x",
  );
  const counts: Record<string, Record<string, number>> = {};
  for (const { rel } of tables) {
    for (const row of await rows<{ owner_id: string; n: number }>(
      `select owner_id, count(*)::int as n from ${rel} where project_id = $1 group by owner_id`,
      [project],
    ))
      (counts[rel] ??= {})[row.owner_id] = row.n;
  }
  for (const row of await rows<{ owner_id: string; n: number }>(
    "select owner_id, count(*)::int as n from public.projects where id = $1 group by owner_id",
    [project],
  ))
    (counts["public.projects"] ??= {})[row.owner_id] = row.n;
  for (const row of await rows<{ owner_id: string; n: number }>(
    `select o.owner_id, count(*)::int as n from public.generation_outputs o
      where o.run_id in (select id from public.generation_runs where project_id = $1) group by o.owner_id`,
    [project],
  ))
    (counts["public.generation_outputs"] ??= {})[row.owner_id] = row.n;
  return counts;
}

/** A brand with history in most of its tables: revisions, an asset version with its file, a chosen and transformed
 * name, Identity preferences, a finished paid run with an output and its charge, a finished old-system job with a
 * settled reservation, and an attached Home file. Created in A's workspace S. */
async function seedBrand(owner: string, workspace: string, tag = "one") {
  const context = reviewedStrategy({ description: `Move fixture ${tag}` });
  const project = await as(owner, async () => {
    const id = (
      await db.query<{ id: string }>(
        "select * from public.create_project('complete_brand','Moving brand',$1::jsonb,$2,$3)",
        [JSON.stringify(context), HASH, workspace],
      )
    ).rows[0]!.id;
    const imported = (
      await db.query<{ r: { entry: { candidate: { id: string } } } }>(
        "select public.import_local_name($1,1,$2::jsonb,$3::jsonb,'cedar',$4) as r",
        [
          id,
          JSON.stringify({
            id: randomUUID(),
            value: "Cedar",
            createdAt: "2026-12-01T12:00:00Z",
            origin: "manual",
            history: [],
          }),
          JSON.stringify(context),
          `move-name-${tag}-${randomUUID().slice(0, 8)}`,
        ],
      )
    ).rows[0]!.r;
    await db.query("select public.persist_name_transform($1,$2,null,$3::jsonb,$4::jsonb,$5)", [
      id,
      imported.entry.candidate.id,
      JSON.stringify({ kind: "tweaks", seed: "Cedar", operations: ["uppercase"] }),
      JSON.stringify({
        candidates: [{ value: "CEDAR", identityKey: "cedar", explanation: "Uppercase." }],
        truncated: false,
        notes: [],
      }),
      `move-transform-${tag}-${randomUUID().slice(0, 8)}`,
    ]);
    await db.query("select public.select_project_name($1,$2,1,false)", [id, imported.entry.candidate.id]);
    await db.query("select public.set_identity_preferences($1,$2::jsonb)", [
      id,
      JSON.stringify({
        expectedPreferencesRevision: 0,
        preferences: { version: 1, creativeLocale: "en", notes: "", avoidanceNotes: "" },
      }),
    ]);
    return id;
  });
  expect(
    (await rows<{ owner_id: string }>("select owner_id from public.projects where id = $1", [project]))[0]!.owner_id,
  ).toBe(workspace);

  const asset = (
    await rows<{ id: string }>(
      "insert into public.assets(owner_id,project_id,kind,saved) values($1,$2,'fixture',true) returning id",
      [workspace, project],
    )
  )[0]!.id;
  const version = randomUUID();
  const path = `${workspace}/${project}/${asset}/${version}`;
  await db.query(
    `insert into public.asset_versions(id,owner_id,project_id,asset_id,version,input_revision,input_hash,content_hash,mime_type,storage_path,provenance)
     values ($1::uuid,$2::uuid,$3::uuid,$4::uuid,1,1,$5,$5,'image/png',$6::text,jsonb_build_object('ownerId',$2::uuid::text,'path',$6::text))`,
    [version, workspace, project, asset, HASH, path],
  );
  const attachment = randomUUID();
  const blob = randomUUID();
  await db.query(
    `insert into public.home_attachments (id, owner_id, request_key, input, blob_version_id, name, mime_type, content_hash, byte_length, verified, project_id, project_revision)
     values ($1, $2, $3, '{}'::jsonb, $4, 'notes.txt', 'text/plain', $5, 5, true, $6, 1)`,
    [attachment, workspace, randomUUID(), blob, HASH, project],
  );
  // A finished paid run with an output, charged to the workspace.
  const run = await as(
    owner,
    async () =>
      (
        await db.query<{ id: string }>("select * from public.start_generation($1,'test.paid',$2,'{}'::jsonb)", [
          project,
          `move-run-${tag}-${randomUUID().slice(0, 8)}`,
        ])
      ).rows[0]!,
  );
  await db.query("select fluid_private.engine_claim($1, 'wrun_move_fixture')", [run.id]);
  await db.query("select fluid_private.engine_save_output($1, 'result', $2::jsonb, null, 1234)", [
    run.id,
    JSON.stringify({ text: "Competitors", ownerId: workspace }),
  ]);
  await db.query("select fluid_private.engine_finish($1, 'succeeded', null)", [run.id]);
  // A finished job of the old system, with its reservation settled.
  const job = await enqueue(db, project, `move-legacy-${tag}-${randomUUID().slice(0, 8)}`, 100, workspace);
  await db.query(
    "update public.jobs set state = 'succeeded', finished_at = clock_timestamp(), actual_cost_microusd = 77 where id = $1",
    [job.id],
  );
  await db.query(
    "update public.usage_reservations set state = 'settled', captured_microusd = 77, actual_microusd = 77 where job_id = $1",
    [job.id],
  );
  await db.query("update public.usage_accounts set reserved_microusd = reserved_microusd - 100 where owner_id = $1", [
    workspace,
  ]);
  // The brand's files, one of another brand and one unattached Home file, which stay.
  const otherHome = `${workspace}/home/${randomUUID()}/${randomUUID()}`;
  await db.query(
    "insert into storage.objects(bucket_id, name) values ('fluid-assets', $1), ('fluid-assets', $2), ('fluid-assets', $3)",
    [path, `${workspace}/home/${attachment}/${blob}`, otherHome],
  );
  return { project, asset, version, path, attachment, blob, run: run.id, otherHome };
}

beforeAll(async () => {
  db = await createTestDatabase();
  await db.exec("insert into storage.buckets(id, name) values('fluid-assets','fluid-assets') on conflict do nothing");
}, 180_000);
afterAll(async () => db?.close());
beforeEach(async () => {
  await resetFixture(db);
  await db.exec("truncate public.credit_entries, public.credit_accounts, fluid_private.brand_moves cascade");
  await db.exec("delete from fluid_private.generation_kinds where kind like 'test.%'");
  await db.exec(
    "insert into fluid_private.generation_kinds (kind, credits, enabled, max_per_day) values ('test.paid', 10, true, 50)",
  );
  [A, B, C, S, T] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await db.query("insert into auth.users(id, email_confirmed_at) values ($1, now()), ($2, now()), ($3, now())", [
    A,
    B,
    C,
  ]);
  await db.query("insert into public.workspaces(id, name, created_by) values ($1, 'Agency', $2)", [S, A]);
  await db.query(
    "insert into public.workspace_members(workspace_id, user_id, role) values ($1, $2, 'owner'), ($1, $3, 'member')",
    [S, A, C],
  );
  await db.query("insert into public.usage_accounts(owner_id, limit_microusd) values ($1, 1000)", [S]);
  await db.query("insert into public.workspaces(id, name, created_by) values ($1, 'Studio', $2)", [T, B]);
  await db.query(
    "insert into public.workspace_members(workspace_id, user_id, role) values ($1, $2, 'owner'), ($1, $3, 'member')",
    [T, B, A],
  );
});

describe("moving a brand", () => {
  it("re-keys every row tied to the brand and every stored path, and keeps the charges with the old workspace", async () => {
    const brand = await seedBrand(A, S);
    const before = await brandRows(brand.project);
    const tables = Object.keys(before);
    for (const table of [
      "public.projects",
      "public.project_revisions",
      "public.assets",
      "public.asset_versions",
      "public.name_candidates",
      "public.name_transforms",
      "public.name_selections",
      "public.naming_sessions",
      "public.identity_preferences",
      "public.identity_sessions",
      "public.home_attachments",
      "public.generation_runs",
      "public.generation_outputs",
      "public.jobs",
      "public.usage_reservations",
    ])
      expect(before[table]?.[S], table).toBeGreaterThan(0);
    const charges = await rows("select owner_id, delta, kind, run_id from public.credit_entries order by id");
    expect(charges).toContainEqual(
      expect.objectContaining({ owner_id: S, delta: -10, kind: "charge", run_id: brand.run }),
    );

    const move = await requestMove(A, brand.project, T);
    expect(move.state).toBe("copying");
    const copied = await copyFiles(move.id);
    expect(copied.map((file) => file.target_path).sort()).toEqual(
      [`${T}/${brand.project}/${brand.asset}/${brand.version}`, `${T}/home/${brand.attachment}/${brand.blob}`].sort(),
    );
    const rekeyed = await service<Move & { tables: Record<string, number> }>(
      "select public.brand_move_rekey($1) as r",
      [move.id],
    );
    expect(rekeyed.state).toBe("moved");

    const after = await brandRows(brand.project);
    expect(Object.keys(after).sort()).toEqual(tables.sort());
    for (const table of tables) expect(after[table], table).toEqual({ [T]: before[table]![S] });
    // Paths and receipts follow the brand.
    const version = (
      await rows<{ storage_path: string; provenance: { ownerId: string; path: string } }>(
        "select storage_path, provenance from public.asset_versions where id = $1",
        [brand.version],
      )
    )[0]!;
    expect(version.storage_path).toBe(`${T}/${brand.project}/${brand.asset}/${brand.version}`);
    expect(version.provenance).toEqual({ ownerId: T, path: version.storage_path });
    const output = (
      await rows<{ output: { ownerId: string } }>("select output from public.generation_outputs where run_id = $1", [
        brand.run,
      ])
    )[0]!;
    expect(output.output.ownerId).toBe(T);
    // The charge stays with the workspace that paid it; nothing was charged or refunded by the move.
    expect(await rows("select owner_id, delta, kind, run_id from public.credit_entries order by id")).toEqual(charges);
    // Who started the run is kept as it was.
    expect(
      (await rows<{ n: number }>("select count(*)::int as n from fluid_private.brand_move_transactions"))[0]!.n,
    ).toBe(0);

    // The old files go, a file of another kind under the old workspace stays, and the move completes.
    const removed = await removeFiles(move.id);
    expect(removed.sort()).toEqual([brand.path, `${S}/home/${brand.attachment}/${brand.blob}`].sort());
    const finished = await service<Move>("select public.brand_move_finish($1) as r", [move.id]);
    expect(finished.state).toBe("completed");
    expect((await rows("select name from storage.objects where name = $1", [brand.otherHome])).length).toBe(1);
  });

  it("is then the target's: its members see and work on it, members of the old workspace alone no longer do", async () => {
    const brand = await seedBrand(A, S);
    const sees = (person: string) =>
      as(person, async () => {
        const count = async (sql: string, params: unknown[]) => (await db.query(sql, params)).rows.length;
        return {
          brand: await count("select id from public.projects where id = $1", [brand.project]),
          runs: await count("select id from public.generation_runs where project_id = $1", [brand.project]),
          outputs: await count("select id from public.generation_outputs where run_id = $1", [brand.run]),
          file: await count("select storage_path from public.asset_versions where id = $1", [brand.version]),
          charge: await count("select id from public.credit_entries where run_id = $1", [brand.run]),
        };
      });
    expect(await sees(C)).toEqual({ brand: 1, runs: 1, outputs: 1, file: 1, charge: 1 });
    expect(await sees(B)).toEqual({ brand: 0, runs: 0, outputs: 0, file: 0, charge: 0 });

    const move = await requestMove(A, brand.project, T);
    const { finished } = await runMove(move.id);
    expect(finished.state).toBe("completed");

    // The charge stays with the workspace that paid it, visible to its members only.
    expect(await sees(B)).toEqual({ brand: 1, runs: 1, outputs: 1, file: 1, charge: 0 });
    expect(await sees(A)).toEqual({ brand: 1, runs: 1, outputs: 1, file: 1, charge: 1 });
    expect(await sees(C)).toEqual({ brand: 0, runs: 0, outputs: 0, file: 0, charge: 1 });
    // A member of the new workspace starts the next step there, charged to it.
    const next = await as(
      B,
      async () =>
        (
          await db.query<{ owner_id: string; requested_by: string }>(
            "select * from public.start_generation($1,'test.paid',$2,'{}'::jsonb)",
            [brand.project, `move-next-${randomUUID().slice(0, 8)}`],
          )
        ).rows[0]!,
    );
    expect(next).toMatchObject({ owner_id: T, requested_by: B });
    expect(
      await rows(
        "select owner_id from public.credit_entries where run_id = (select id from public.generation_runs where requested_by = $1)",
        [B],
      ),
    ).toEqual([{ owner_id: T }]);
  });

  it("keeps history immutable and every reference checked afterwards, and the exception cannot be forged", async () => {
    const brand = await seedBrand(A, S);
    const move = await requestMove(A, brand.project, T);
    await runMove(move.id);
    // A row pointing at the brand under its old workspace is refused: the foreign keys are checked again, at once.
    const job = (await rows<{ id: string }>("select id from public.jobs where project_id = $1", [brand.project]))[0]!;
    const dangling = await failure(() =>
      db.query(
        "insert into fluid_private.local_prototype_jobs(job_id, owner_id, project_id, role_name, role_oid, deployment_id) values ($1,$2,$3,'fixture',0,'fixture')",
        [job.id, S, brand.project],
      ),
    );
    expect(dangling.code).toBe("23503");
    // The keys made deferrable for the move are still checked at once; only the baseline's own were deferred before.
    expect(
      (
        await rows<{ conname: string }>(
          "select conname from pg_constraint where contype = 'f' and condeferred order by 1",
        )
      ).map((row) => row.conname),
    ).toEqual([
      "ideas_current_revision_fk",
      "identity_component_changes_result_system_id_project_id_own_fkey",
      "identity_component_changes_selection_id_result_system_id_p_fkey",
      "identity_system_versions_change_id_project_id_owner_id_fkey",
      "identity_system_versions_root_system_id_project_id_owner_i_fkey",
      "naming_session_preferences_fk",
      "projects_current_revision_fk",
    ]);
    // History stays unchangeable.
    const changed = await failure(() =>
      db.query("update public.project_revisions set owner_id = owner_id where project_id = $1", [brand.project]),
    );
    expect(changed.message).toBe("immutable_history");
    // Setting the move's transaction setting by hand does not open the exception: without the re-key's own
    // registration the triggers fire, and API roles cannot even evaluate the condition.
    await db.exec("begin");
    try {
      await db.query("select set_config('embel.brand_move', $1, true)", [brand.project]);
      const forged = await failure(() =>
        db.query("update public.project_revisions set owner_id = $2 where project_id = $1", [brand.project, S]),
      );
      expect(["project_not_found", "immutable_history"]).toContain(forged.message);
    } finally {
      await db.exec("rollback");
    }
    const probe = await failure(() =>
      as(A, () => db.query("select fluid_private.brand_move_rekeying($1, $2, $3)", [brand.project, S, T])),
    );
    expect(probe.message).toMatch(/permission denied/u);
  });

  it("waits for files still to copy, and blocks new steps on the brand while it copies", async () => {
    const brand = await seedBrand(A, S);
    const move = await requestMove(A, brand.project, T);
    const waiting = await service<Move>("select public.brand_move_rekey($1) as r", [move.id]);
    expect(waiting).toMatchObject({ state: "copying", filesPending: true });
    expect(
      (await rows<{ owner_id: string }>("select owner_id from public.projects where id = $1", [brand.project]))[0]!
        .owner_id,
    ).toBe(S);
    const blocked = await failure(() =>
      as(A, () =>
        db.query("select * from public.start_generation($1,'engine.probe',$2,'{}'::jsonb)", [
          brand.project,
          `move-blocked-${randomUUID()}`,
        ]),
      ),
    );
    expect(blocked.message).toBe("brand_moving");
    // Asking again resumes the same move.
    expect((await requestMove(A, brand.project, T)).id).toBe(move.id);
    const { rekeyed, finished } = await runMove(move.id);
    expect(rekeyed.state).toBe("moved");
    expect(finished.state).toBe("completed");
  });

  it("cancels a move whose brand went to the trash before the re-key, and deletes its copies", async () => {
    const brand = await seedBrand(A, S);
    const move = await requestMove(A, brand.project, T);
    await copyFiles(move.id);
    const revision = (
      await rows<{ current_revision: number; lifecycle_version: number }>(
        "select current_revision, lifecycle_version from public.projects where id = $1",
        [brand.project],
      )
    )[0]!;
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [A]);
    try {
      await db.query("select * from public.set_project_deleted($1,$2,$3,true)", [
        brand.project,
        revision.current_revision,
        revision.lifecycle_version,
      ]);
    } finally {
      await db.query("select set_config('request.jwt.claim.sub', '', false)");
    }
    const cancelling = await service<Move>("select public.brand_move_rekey($1) as r", [move.id]);
    expect(cancelling).toMatchObject({ state: "cancelling", reason: "brand_deleted" });
    expect(await brandRows(brand.project)).not.toHaveProperty(["public.projects", T]);
    const removed = await removeFiles(move.id);
    expect(removed.every((path) => path.startsWith(`${T}/`))).toBe(true);
    expect(removed).toHaveLength(2);
    expect((await service<Move>("select public.brand_move_finish($1) as r", [move.id])).state).toBe("cancelled");
    // The brand's own files are untouched.
    expect((await rows("select name from storage.objects where name = $1", [brand.path])).length).toBe(1);
  });

  it("is refused to anyone but the owner of the brand's workspace, and to a workspace the owner does not belong to", async () => {
    const brand = await seedBrand(A, S);
    expect((await failure(() => requestMove(C, brand.project, T))).message).toBe("not_found");
    expect((await failure(() => requestMove(B, brand.project, T))).message).toBe("not_found");
    const foreign = randomUUID();
    await db.query("insert into public.workspaces(id, name, created_by) values ($1, 'Elsewhere', $2)", [foreign, B]);
    await db.query("insert into public.workspace_members(workspace_id, user_id, role) values ($1, $2, 'owner')", [
      foreign,
      B,
    ]);
    expect((await failure(() => requestMove(A, brand.project, foreign))).message).toBe("move_target_unavailable");
    expect((await failure(() => requestMove(A, brand.project, S))).message).toBe("move_target_unavailable");
    expect((await failure(() => requestMove(A, brand.project, randomUUID()))).message).toBe("move_target_unavailable");
    // The server steps are not open to signed-in people.
    const move = await requestMove(A, brand.project, T);
    for (const fn of ["brand_move_rekey", "brand_move_finish", "brand_move_status"])
      expect((await failure(() => as(A, () => db.query(`select public.${fn}($1)`, [move.id])))).message).toMatch(
        /permission denied/u,
      );
  });

  it("is refused while a step of the brand is running, and for names copied between brands", async () => {
    const brand = await seedBrand(A, S);
    const running = await as(
      A,
      async () =>
        (
          await db.query<{ id: string }>("select * from public.start_generation($1,'engine.probe',$2,'{}'::jsonb)", [
            brand.project,
            `move-busy-${randomUUID()}`,
          ])
        ).rows[0]!,
    );
    expect((await failure(() => requestMove(A, brand.project, T))).message).toBe("brand_busy");
    await db.query("select fluid_private.engine_claim($1, 'wrun_move_busy')", [running.id]);
    await db.query("select fluid_private.engine_finish($1, 'succeeded', null)", [running.id]);

    // A brand made from one of this brand's names keeps a checked link to it: neither can move alone.
    const candidate = (
      await rows<{ id: string }>(
        "select current_selection_id as id from public.naming_sessions where project_id = $1",
        [brand.project],
      )
    )[0]!;
    const selection = (
      await rows<{ candidate_id: string }>("select candidate_id from public.name_selections where id = $1", [
        candidate.id,
      ])
    )[0]!;
    const revision = (
      await rows<{ current_revision: number }>("select current_revision from public.projects where id = $1", [
        brand.project,
      ])
    )[0]!;
    await as(A, () =>
      db.query("select public.create_brand_from_project_name($1,$2,$3,'Cedar',false,$4)", [
        brand.project,
        selection.candidate_id,
        revision.current_revision,
        `move-copy-${randomUUID().slice(0, 8)}`,
      ]),
    );
    expect((await failure(() => requestMove(A, brand.project, T))).message).toBe("brand_linked_names");
  });
});
