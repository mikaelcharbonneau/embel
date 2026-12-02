import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { logoConceptBatchSchema } from "../../src/domain/logo-jobs";
import {
  logoMutationReceiptSchema,
  logoWorkspaceV2Schema,
  type LogoWorkspaceV2,
} from "../../src/domain/logo-workspace";
import { asRole, createTestDatabase, OWNER_A, OWNER_B, resetFixture, type TestDatabase } from "./local-supabase";
import { ownerQuery, startLogoFixture } from "./logo-project-fixture";

// Moving a brand whose Logo step has engine concepts (docs/workspaces.md, part 6). Its source is a first workspace,
// whose id is the account's own: every receipt and path of the brand names that id, and so does the person. After the
// move the brand's receipts, paths and checks name the new workspace, and its members read, select and generate there.
let db: TestDatabase;
let T: string;
beforeAll(async () => {
  db = await createTestDatabase();
  await db.exec("insert into storage.buckets(id, name) values('fluid-assets','fluid-assets') on conflict do nothing");
}, 180_000);
beforeEach(async () => {
  await resetFixture(db);
  await db.exec("truncate fluid_private.brand_moves cascade");
  await db.exec("update fluid_private.engine_settings set paused = false, global_daily_cost_cap_microusd = 50000000");
  await db.exec("update fluid_private.generation_kinds set enabled = true where kind like 'logo.%'");
  // B owns another workspace that A belongs to.
  T = randomUUID();
  // It receives the Free plan's monthly credits (part 4 gives them only to a workspace with free_allowance), so the
  // moved brand can run steps there.
  await db.query(
    "insert into public.workspaces(id, name, created_by, free_allowance) values ($1, 'Studio', $2, true)",
    [T, OWNER_B],
  );
  await db.query(
    "insert into public.workspace_members(workspace_id, user_id, role) values ($1, $2, 'owner'), ($1, $3, 'member')",
    [T, OWNER_B, OWNER_A],
  );
});

const hex = (seed: string) => seed.repeat(64).slice(0, 64);
const brief = {
  name: "Lumen",
  activity: "Neighbourhood bakery",
  audience: "Office teams",
  personality: "Warm and honest",
  logoTypes: ["wordmark", "pictorial"],
};
const rpc = (person: string, name: string, args: unknown[]) =>
  asRole(
    db,
    "authenticated",
    person,
    async () =>
      (
        await db.query<{ value: unknown }>(
          `select public.${name}(${args.map((_, n) => `$${n + 1}`).join(",")}) as value`,
          args.map((arg) => (typeof arg === "object" && arg !== null ? JSON.stringify(arg) : arg)),
        )
      ).rows[0]!.value,
  );
async function engine<R = Record<string, unknown>>(name: string, args: unknown[]) {
  await db.exec("grant connect on database postgres to embel_engine; set session authorization embel_engine");
  try {
    return (
      await db.query<{ value: R }>(
        `select fluid_private.${name}(${args.map((_, n) => `$${n + 1}`).join(",")}) as value`,
        args.map((arg) => (typeof arg === "object" && arg !== null ? JSON.stringify(arg) : arg)),
      )
    ).rows[0]!.value;
  } finally {
    await db.exec("set session authorization postgres");
  }
}
const service = async <R>(sql: string, params: unknown[]) =>
  asRole(db, "service_role", null, async () => (await db.query<{ r: R }>(sql, params)).rows[0]!.r);
const workspace = async (person: string, projectId: string) =>
  logoWorkspaceV2Schema.parse(await rpc(person, "get_logo_workspace", [projectId]));
const batchOf = async (person: string, projectId: string, batchId: string) =>
  logoConceptBatchSchema.parse(await rpc(person, "read_logo_workspace_record", [projectId, "concept_batch", batchId]));

async function conceptsRound(person: string, owner: string, w: LogoWorkspaceV2) {
  const ref = w.stages.brief_references!;
  const run = await asRole(
    db,
    "authenticated",
    person,
    async () =>
      (
        await db.query<{ id: string }>("select * from public.start_generation($1, 'logo.concepts', $2, $3::jsonb)", [
          w.projectId,
          `logo-move:${randomUUID()}`,
          JSON.stringify({
            version: 1,
            revision: w.heads.projectRevision,
            operation: "concepts",
            expected: w.heads,
            brief: { id: ref.id, revision: ref.revision },
            batchId: randomUUID(),
          }),
        ])
      ).rows[0]!,
  );
  await engine("engine_claim", [run.id, `wrun_${run.id}`]);
  const begun = await engine<{ batchId: string; slots: { slotId: string }[] }>("engine_logo_begin", [run.id]);
  const assetId = randomUUID(),
    versionId = randomUUID();
  await db.query("insert into storage.objects(bucket_id, name) values ('fluid-assets', $1)", [
    `${owner}/${w.projectId}/${assetId}/${versionId}`,
  ]);
  const saved = await engine<{ attemptId: string }>("engine_logo_save_image", [
    run.id,
    "image.0",
    {
      state: "succeeded",
      image: {
        assetId,
        versionId,
        contentHash: hex("a"),
        byteLength: 2048,
        mimeType: "image/png",
        normalizedPixelHash: hex("b"),
      },
      provider: {
        model: "gpt-image-2.6-sunburst",
        providerRequestId: `req_${versionId}`,
        responseHash: hex("e"),
        observedAt: new Date().toISOString(),
      },
    },
    `req_${versionId}`,
    31_000,
  ]);
  await engine("engine_finish", [run.id, "succeeded", null]);
  return { run: run.id, batchId: begun.batchId, slotId: begun.slots[0]!.slotId, attemptId: saved.attemptId, versionId };
}

describe("moving a brand with Logo concepts out of a first workspace", () => {
  it("keeps every receipt consistent, so the new workspace's members read, select and generate", async () => {
    const w = logoWorkspaceV2Schema.parse(await startLogoFixture(ownerQuery(db, OWNER_A), { brief }));
    const round = await conceptsRound(OWNER_A, OWNER_A, w);
    const before = await batchOf(OWNER_A, w.projectId, round.batchId);
    expect(before.slots[0]!.attempts[0]!.preview!.reference.ownerId).toBe(OWNER_A);

    const move = await asRole(
      db,
      "authenticated",
      OWNER_A,
      async () =>
        (await db.query<{ r: { id: string } }>("select public.request_brand_move($1, $2) as r", [w.projectId, T]))
          .rows[0]!.r,
    );
    for (const file of await asRole(
      db,
      "service_role",
      null,
      async () =>
        (await db.query<{ target_path: string }>("select * from public.brand_move_pending_copies($1, 1000)", [move.id]))
          .rows,
    ))
      await db.query("insert into storage.objects(bucket_id, name) values ('fluid-assets', $1)", [file.target_path]);
    expect(await service<{ state: string }>("select public.brand_move_rekey($1) as r", [move.id])).toMatchObject({
      state: "moved",
    });
    const old = await asRole(db, "service_role", null, async () =>
      (
        await db.query<{ p: string }>("select p from public.brand_move_pending_removals($1, 1000) p", [move.id])
      ).rows.map((row) => row.p),
    );
    expect(old).toEqual([
      `${OWNER_A}/${w.projectId}/${before.slots[0]!.attempts[0]!.preview!.reference.assetId}/${round.versionId}`,
    ]);
    await db.query("delete from storage.objects where name = any($1::text[])", [old]);
    expect(await service<{ state: string }>("select public.brand_move_finish($1) as r", [move.id])).toMatchObject({
      state: "completed",
    });

    // Nothing of the brand still names the old workspace (whose id is also its person's): only the columns that name a
    // person (who started a run, who created the brand) still name them.
    const tables = (
      await db.query<{ rel: string }>(
        "select c.relnamespace::regnamespace::text || '.' || c.relname as rel from fluid_private.brand_move_tables() x join pg_class c on c.oid = x",
      )
    ).rows;
    for (const { rel } of tables) {
      const left = await db.query(
        `select 1 from ${rel} t where project_id = $1 and (owner_id = $2 or strpos((to_jsonb(t) - 'requested_by' - 'created_by')::text, $2::text) > 0) limit 1`,
        [w.projectId, OWNER_A],
      );
      expect(left.rows, rel).toEqual([]);
    }

    // The new workspace's owner reads the concepts, with their receipts checked by the database as before.
    const after = await batchOf(OWNER_B, w.projectId, round.batchId);
    expect(after.slots[0]!.attempts[0]!.preview).toMatchObject({
      publicationState: "committed",
      reference: { ownerId: T, projectId: w.projectId, versionId: round.versionId },
    });
    expect(after.slots.map((slot) => slot.attempts.length)).toEqual(before.slots.map((slot) => slot.attempts.length));
    // ... selects one ...
    const current = await workspace(OWNER_B, w.projectId);
    const selected = logoMutationReceiptSchema.parse(
      await rpc(OWNER_B, "apply_logo_workspace_command", [
        w.projectId,
        {
          method: "selectLogoConcept",
          body: {
            requestKey: randomUUID(),
            expected: current.heads,
            batchId: round.batchId,
            slotId: round.slotId,
            attemptId: round.attemptId,
          },
        },
      ]),
    );
    expect(selected.revision.payload).toMatchObject({ selected: { kind: "concept", attemptId: round.attemptId } });
    // ... and draws another round, charged to the new workspace.
    const next = await conceptsRound(OWNER_B, T, await workspace(OWNER_B, w.projectId));
    expect(
      (await db.query("select owner_id, requested_by from public.generation_runs where id = $1", [next.run])).rows,
    ).toEqual([{ owner_id: T, requested_by: OWNER_B }]);
    // The first round's charge stays with the workspace that paid it.
    expect(
      (await db.query("select owner_id from public.credit_entries where run_id = $1 and kind = 'charge'", [round.run]))
        .rows,
    ).toEqual([{ owner_id: OWNER_A }]);
  });
});
