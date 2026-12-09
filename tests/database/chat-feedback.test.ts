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

// supabase/migrations/20261209120000_chat_feedback_and_thoughts.sql (docs/chat-feedback.md).
let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
}, 300_000);
afterAll(async () => {
  await db?.close();
});
beforeEach(async () => {
  await resetFixture(db);
  await db.exec("update fluid_private.engine_settings set paused = false, global_daily_cost_cap_microusd = 50000000");
  await db.exec("delete from fluid_private.generation_kinds where kind in ('strategy.zz_test', 'test.paid')");
  await db.exec(
    "insert into fluid_private.generation_kinds (kind, credits, enabled, max_per_day) values ('strategy.zz_test', 1, true, 50), ('test.paid', 1, true, 50)",
  );
});

async function failure(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return error as { message: string; code?: string };
  }
  throw new Error("Expected a failure");
}
async function asEngine<T>(run: () => Promise<T>): Promise<T> {
  await db.exec("grant connect on database postgres to embel_engine; set session authorization embel_engine");
  try {
    return await run();
  } finally {
    await db.exec("set session authorization postgres");
  }
}
const thoughts = (text: string) => ({ version: 1, parts: [{ title: null, text }] });

describe("Embel's live thoughts", () => {
  async function running(kind: string) {
    const project = await seedProject(db);
    const run = await asRole(
      db,
      "authenticated",
      OWNER_A,
      async () =>
        (
          await db.query<{ id: string }>("select * from public.start_generation($1, $2, $3, '{}'::jsonb)", [
            project.id,
            kind,
            `thoughts-key-${kind}`,
          ])
        ).rows[0]!,
    );
    await asEngine(() => db.query("select fluid_private.engine_claim($1, 'wrun_thoughts')", [run.id]));
    return run.id;
  }
  const save = (runId: string, key: string, output: unknown) =>
    asEngine(
      async () =>
        (
          await db.query<{ saved: boolean }>("select fluid_private.engine_save_thoughts($1, $2, $3::jsonb) as saved", [
            runId,
            key,
            JSON.stringify(output),
          ])
        ).rows[0]!.saved,
    );
  const saved = async (runId: string) =>
    (
      await db.query<{ output_key: string; output: unknown; cost_microusd: string }>(
        "select output_key, output, cost_microusd from public.generation_outputs where run_id = $1 order by output_key",
        [runId],
      )
    ).rows;

  it("replaces a running Strategy run's thoughts as more come in, at no cost", async () => {
    const runId = await running("strategy.zz_test");
    expect(await save(runId, "thoughts.1", thoughts("Reading"))).toBe(true);
    expect(await save(runId, "thoughts.1", thoughts("Reading the brief"))).toBe(true);
    expect(await saved(runId)).toEqual([
      { output_key: "thoughts.1", output: thoughts("Reading the brief"), cost_microusd: 0 },
    ]);
  });
  it("refuses other keys, shapes, kinds and finished runs", async () => {
    const runId = await running("strategy.zz_test");
    expect(await failure(() => save(runId, "result", thoughts("x")))).toMatchObject({ code: "22023" });
    expect(await failure(() => save(runId, "thoughts.1", { version: 2, parts: [] }))).toMatchObject({ code: "22023" });
    expect(await failure(() => save(randomUUID(), "thoughts.1", thoughts("x")))).toMatchObject({ code: "P0002" });
    const other = await running("test.paid");
    expect(await failure(() => save(other, "thoughts.1", thoughts("x")))).toMatchObject({ code: "22023" });
    await asEngine(() => db.query("select fluid_private.engine_finish($1, 'failed', 'generation_failed')", [runId]));
    expect(await failure(() => save(runId, "thoughts.1", thoughts("x")))).toMatchObject({ message: "run_not_running" });
  });
  it("is the engine login's alone", async () => {
    const access = (
      await db.query<Record<string, boolean>>(
        "select has_function_privilege('anon',$1,'EXECUTE') anon, has_function_privilege('authenticated',$1,'EXECUTE') authenticated, has_function_privilege('service_role',$1,'EXECUTE') service, has_function_privilege('embel_engine',$1,'EXECUTE') engine",
        ["fluid_private.engine_save_thoughts(uuid, text, jsonb)"],
      )
    ).rows[0];
    expect(access).toEqual({ anon: false, authenticated: false, service: false, engine: true });
  });
});

describe("thumbs up or down on Embel's replies", () => {
  const turnId = "dddddddd-4444-4444-8444-444444444444";
  async function brandWithTurn(owner = OWNER_A) {
    const project = await seedProject(db, owner);
    await asRole(db, "authenticated", owner, () =>
      db.query("select * from public.append_project_revision($1, $2, $3::jsonb, $4)", [
        project.id,
        project.current_revision,
        JSON.stringify({
          description: "Explicit local fixture",
          intake: { guidedInterview: { turns: [{ id: turnId }] } },
        }),
        "b".repeat(64),
      ]),
    );
    return project;
  }
  const rate = (owner: string, projectId: string, turn: string, rating: string | null) =>
    asRole(
      db,
      "authenticated",
      owner,
      async () =>
        (
          await db.query<{ rating: string | null }>("select public.set_reply_feedback($1, $2, $3) as rating", [
            projectId,
            turn,
            rating,
          ])
        ).rows[0]!.rating,
    );
  const read = (owner: string, projectId: string) =>
    asRole(
      db,
      "authenticated",
      owner,
      async () =>
        (
          await db.query<{ turn_id: string; rating: string }>(
            "select turn_id, rating from public.reply_feedback where project_id = $1",
            [projectId],
          )
        ).rows,
    );

  it("saves, changes and clears a person's own rating", async () => {
    const project = await brandWithTurn();
    expect(await rate(OWNER_A, project.id, turnId, "up")).toBe("up");
    expect(await rate(OWNER_A, project.id, turnId, "down")).toBe("down");
    expect(await read(OWNER_A, project.id)).toEqual([{ turn_id: turnId, rating: "down" }]);
    expect(await rate(OWNER_A, project.id, turnId, null)).toBeNull();
    expect(await read(OWNER_A, project.id)).toEqual([]);
  });
  it("refuses other people's brands, unknown replies and other ratings", async () => {
    const project = await brandWithTurn();
    expect(await failure(() => rate(OWNER_B, project.id, turnId, "up"))).toMatchObject({ code: "P0002" });
    expect(await failure(() => rate(OWNER_A, project.id, randomUUID(), "up"))).toMatchObject({ code: "P0002" });
    expect(await failure(() => rate(OWNER_A, project.id, turnId, "meh"))).toMatchObject({ code: "22023" });
    await rate(OWNER_A, project.id, turnId, "up");
    expect(await read(OWNER_B, project.id)).toEqual([]);
    expect(
      await failure(() =>
        asRole(db, "authenticated", OWNER_A, () =>
          db.query(
            "insert into public.reply_feedback (owner_id, project_id, turn_id, person_id, rating) values ($1, $1, $1, $1, 'up')",
            [OWNER_A],
          ),
        ),
      ),
    ).toMatchObject({ code: "42501" });
    expect(
      await failure(() =>
        asRole(db, "anon", null, () =>
          db.query("select public.set_reply_feedback($1, $2, 'up')", [project.id, turnId]),
        ),
      ),
    ).toMatchObject({ code: "42501" });
  });
});
