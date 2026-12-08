import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assetDetailSchema, assetLibraryPageSchema, type AssetLibraryPage } from "../../src/domain/asset-library";
import {
  logoMutationReceiptSchema,
  logoWorkspaceV2Schema,
  type LogoWorkspaceV2,
} from "../../src/domain/logo-workspace";
import { asRole, createTestDatabase, OWNER_A, OWNER_B, resetFixture, type TestDatabase } from "./local-supabase";
import { ownerQuery, startLogoFixture } from "./logo-project-fixture";

// Migration 20261208130000_library_chosen_logo: the Library's "In your brands" holds a brand's chosen logo, marked
// chosen ("usage.active"), as it holds the files of the brand's chosen Creative direction. The concepts are drawn and
// chosen the way the app does it: a generation engine round, then the Logo step's selectLogoConcept command.
let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
  await db.exec("insert into storage.buckets(id, name) values('fluid-assets','fluid-assets') on conflict do nothing");
}, 180_000);
afterAll(async () => {
  await db?.close();
});
beforeEach(async () => {
  await resetFixture(db);
  await db.exec("update fluid_private.engine_settings set paused = false, global_daily_cost_cap_microusd = 50000000");
  await db.exec("update fluid_private.generation_kinds set enabled = true where kind like 'logo.%'");
});

const hex = (seed: string) => seed.repeat(64).slice(0, 64);
const params = (args: unknown[]) =>
  args.map((arg) => (typeof arg === "object" && arg !== null ? JSON.stringify(arg) : arg));
const call = (person: string, name: string, args: unknown[]) =>
  asRole(
    db,
    "authenticated",
    person,
    async () =>
      (
        await db.query<{ value: unknown }>(
          `select public.${name}(${args.map((_, n) => `$${n + 1}`).join(",")}) as value`,
          params(args),
        )
      ).rows[0]!.value,
  );
async function engine<R = Record<string, unknown>>(name: string, args: unknown[]) {
  await db.exec("grant connect on database postgres to embel_engine; set session authorization embel_engine");
  try {
    return (
      await db.query<{ value: R }>(
        `select fluid_private.${name}(${args.map((_, n) => `$${n + 1}`).join(",")}) as value`,
        params(args),
      )
    ).rows[0]!.value;
  } finally {
    await db.exec("set session authorization postgres");
  }
}

const brief = {
  name: "Lumen",
  activity: "Neighbourhood bakery",
  audience: "Office teams",
  personality: "Warm and honest",
  logoTypes: ["wordmark"],
};
const start = async () => logoWorkspaceV2Schema.parse(await startLogoFixture(ownerQuery(db, OWNER_A), { brief }));
const workspace = async (projectId: string) =>
  logoWorkspaceV2Schema.parse(await call(OWNER_A, "get_logo_workspace", [projectId]));

type Round = { batchId: string; slotId: string; attemptId: string; assetId: string };
/** One round of logo concepts with a single image, drawn through the generation engine. */
async function conceptsRound(w: LogoWorkspaceV2): Promise<Round> {
  const ref = w.stages.brief_references!;
  const run = await asRole(
    db,
    "authenticated",
    OWNER_A,
    async () =>
      (
        await db.query<{ id: string }>("select * from public.start_generation($1, 'logo.concepts', $2, $3::jsonb)", [
          w.projectId,
          `library-logo:${randomUUID()}`,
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
    `${OWNER_A}/${w.projectId}/${assetId}/${versionId}`,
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
  return { batchId: begun.batchId, slotId: begun.slots[0]!.slotId, attemptId: saved.attemptId, assetId };
}
async function choose(projectId: string, round: Round) {
  const current = await workspace(projectId);
  return logoMutationReceiptSchema.parse(
    await call(OWNER_A, "apply_logo_workspace_command", [
      projectId,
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
}

const list = async (query: Record<string, unknown> = {}, person = OWNER_A) =>
  assetLibraryPageSchema.parse(await call(person, "list_account_assets", [query]));
// The first workspace's id is its person's own.
const listInWorkspace = async (query: Record<string, unknown> = {}) =>
  assetLibraryPageSchema.parse(await call(OWNER_A, "list_account_assets", [query, OWNER_A]));
const ids = (page: AssetLibraryPage) => page.items.map((row) => row.asset.id);
const usageOf = (page: AssetLibraryPage, assetId: string) =>
  page.items.find((row) => row.asset.id === assetId)?.asset.usage;

describe("the Library's In your brands holds a brand's chosen logo", () => {
  it("lists a logo only once it is chosen, marked chosen in the list and in its detail", async () => {
    const w = await start();
    const round = await conceptsRound(w);
    // Drawn but not chosen: under Everything made only, without the mark.
    expect(ids(await list())).not.toContain(round.assetId);
    expect(usageOf(await list({ tab: "all_generations" }), round.assetId)).toEqual({ active: false, legacy: false });

    await choose(w.projectId, round);
    for (const page of [
      await list(),
      await list({ projectId: w.projectId }),
      await list({ format: "png" }),
      await listInWorkspace(),
      await list({ tab: "all_generations" }),
    ])
      expect(usageOf(page, round.assetId)).toEqual({ active: true, legacy: false });
    expect(assetDetailSchema.parse(await call(OWNER_A, "get_asset_detail", [round.assetId, {}])).asset.usage).toEqual({
      active: true,
      legacy: false,
    });
    // Another person's Library is unchanged.
    expect(ids(await list({}, OWNER_B))).toEqual([]);
  });

  it("moves the mark when another logo is chosen", async () => {
    const w = await start();
    const first = await conceptsRound(w);
    await choose(w.projectId, first);
    const second = await conceptsRound(await workspace(w.projectId));
    await choose(w.projectId, second);

    const selection = await list();
    expect(ids(selection)).toContain(second.assetId);
    expect(ids(selection)).not.toContain(first.assetId);
    const everything = await list({ tab: "all_generations" });
    expect(usageOf(everything, first.assetId)).toEqual({ active: false, legacy: false });
    expect(usageOf(everything, second.assetId)).toEqual({ active: true, legacy: false });
  });

  it("treats a choice that no longer resolves to a logo image as none, and the Library still answers", async () => {
    const w = await start();
    const round = await conceptsRound(w);
    await choose(w.projectId, round);
    // A later concepts revision whose choice names an attempt that does not exist.
    const head = (
      await db.query<{ record: { inputRevisions: unknown } }>(
        "select r.record from public.logo_stage_heads h join public.logo_stage_revisions r on r.id = h.revision_id where h.project_id = $1 and h.stage = 'concepts'",
        [w.projectId],
      )
    ).rows[0]!.record;
    await db.query("select fluid_private.logo_append_stage($1, $2, 'concepts', $3, $4)", [
      OWNER_A,
      w.projectId,
      JSON.stringify({
        batchIds: [round.batchId],
        selected: { kind: "concept", batchId: round.batchId, slotId: round.slotId, attemptId: randomUUID() },
      }),
      JSON.stringify(head.inputRevisions),
    ]);

    expect(
      (await db.query("select fluid_private.chosen_logo_asset_id($1, $2) as id", [OWNER_A, w.projectId])).rows,
    ).toEqual([{ id: null }]);
    expect(ids(await list())).not.toContain(round.assetId);
    expect(usageOf(await list({ tab: "all_generations" }), round.assetId)).toEqual({ active: false, legacy: false });
  });

  it("keeps the chosen-logo lookup private to the database", async () => {
    for (const role of ["anon", "authenticated", "service_role"])
      expect(
        (
          await db.query<{ allowed: boolean }>(
            "select has_function_privilege($1, 'fluid_private.chosen_logo_asset_id(uuid,uuid)', 'execute') as allowed",
            [role],
          )
        ).rows,
      ).toEqual([{ allowed: false }]);
  });
});
