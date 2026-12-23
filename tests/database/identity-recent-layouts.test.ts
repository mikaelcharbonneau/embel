import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  asRole,
  createTestDatabase,
  OWNER_A,
  OWNER_B,
  resetFixture,
  seedProject,
  type TestDatabase,
} from "./local-supabase";

// supabase/migrations/20261223120000_identity_recent_layouts.sql: the layouts of Embel's latest
// accepted Creative directions, which a new direction must not repeat.
let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
}, 300_000);
afterAll(async () => {
  await db?.close();
});
beforeEach(async () => {
  await resetFixture(db);
});

async function asEngine<T>(run: () => Promise<T>): Promise<T> {
  await db.exec("grant connect on database postgres to embel_engine; set session authorization embel_engine");
  try {
    return await run();
  } finally {
    await db.exec("set session authorization postgres");
  }
}
async function seedRun(owner: string, kind = "identity.directions") {
  const project = await seedProject(db, owner);
  return (
    await db.query<{ id: string }>(
      `insert into public.generation_runs(owner_id,project_id,kind,status,idempotency_key,input,credits)
       values($1,$2,$3,'running',$4,$5,3) returning id`,
      [
        owner,
        project.id,
        kind,
        `directions-${randomUUID()}`,
        JSON.stringify({ version: 1, revision: 1, batchId: randomUUID(), jobId: randomUUID() }),
      ],
    )
  ).rows[0]!.id;
}
const plan = (share: number) => ({
  imagePlacement: "left",
  imageShare: share,
  logoAngle: 0,
  headlineTracking: "normal",
  headlineScale: "large",
  alignment: "left",
  grid: "two_column",
});
const specification = (share: number | null) => ({
  components: {
    logo: { direction: "Brand-only logo note", usageNotes: "Private words" },
    colors: {
      swatches: [
        { key: "ink", name: "Ink", hex: "#111111" },
        { key: "paper", name: "Paper", hex: "#F4EFE6" },
      ],
      usageNotes: "Private words",
    },
  },
  boardPrompt: "A private board prompt naming the brand",
  applicationDesign: { version: 1, layout: "split", graphic: "none", paletteRoles: { background: "paper" } },
  ...(share === null ? {} : { layoutPlan: plan(share) }),
});
let clock = 0;
async function saveOutput(runId: string, owner: string, key: string, output: unknown) {
  await db.query(
    `insert into public.generation_outputs(run_id, owner_id, output_key, output, created_at)
     values ($1, $2, $3, $4, now() + make_interval(secs => $5))`,
    [runId, owner, key, JSON.stringify(output), ++clock],
  );
}

describe("Embel's latest layouts", () => {
  it("returns the six latest accepted layouts for any workspace, newest first, as fingerprints only", async () => {
    const mine = await seedRun(OWNER_A),
      theirs = await seedRun(OWNER_B),
      logo = await seedRun(OWNER_B, "logo.concepts");
    for (const [key, share] of [
      ["spec.1.1", 10],
      ["spec.2.1", 20],
      ["spec.3.1", 30],
      ["spec.1.2", 40],
    ] as const)
      await saveOutput(theirs, OWNER_B, key, { state: "ready", specification: specification(share) });
    await saveOutput(mine, OWNER_A, "spec.1.1", { state: "invalid", code: "repeated_layout" });
    await saveOutput(mine, OWNER_A, "spec.2.1", { state: "ready", specification: specification(null) });
    await saveOutput(mine, OWNER_A, "board.1", { state: "ready", specification: specification(99) });
    await saveOutput(logo, OWNER_B, "spec.1.1", { state: "ready", specification: specification(98) });
    for (const [key, share] of [
      ["spec.3.1", 50],
      ["spec.3.2", 60],
      ["spec.3.3", 70],
    ] as const)
      await saveOutput(mine, OWNER_A, key, { state: "ready", specification: specification(share) });
    const layouts = await asEngine(
      async () =>
        (
          await db.query<{ result: unknown[] }>("select fluid_private.engine_identity_recent_layouts($1) as result", [
            mine,
          ])
        ).rows[0]!.result,
    );
    expect(layouts).toEqual(
      [70, 60, 50, 40, 30, 20].map((share) => ({
        layoutPlan: plan(share),
        layout: "split",
        graphic: "none",
        background: "#F4EFE6",
      })),
    );
    expect(JSON.stringify(layouts)).not.toMatch(/Private|brand|Ink/);
  });
  it("answers only the engine login, and only for a Creative directions run", async () => {
    const runId = await seedRun(OWNER_A),
      logo = await seedRun(OWNER_A, "logo.concepts");
    await asRole(db, "authenticated", OWNER_A, async () => {
      await expect(db.query("select fluid_private.engine_identity_recent_layouts($1)", [runId])).rejects.toMatchObject({
        code: "42501",
      });
    });
    await expect(
      asEngine(() => db.query("select fluid_private.engine_identity_recent_layouts($1)", [logo])),
    ).rejects.toMatchObject({ code: "22023" });
    await expect(
      asEngine(() => db.query("select fluid_private.engine_identity_recent_layouts($1)", [randomUUID()])),
    ).rejects.toMatchObject({ code: "P0002" });
    expect(
      await asEngine(
        async () =>
          (
            await db.query<{ result: unknown }>("select fluid_private.engine_identity_recent_layouts($1) as result", [
              runId,
            ])
          ).rows[0]!.result,
      ),
    ).toEqual([]);
  });
});
