import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AI_MODEL_IDS } from "../../src/domain/ai-models";
import { asRole, createTestDatabase, OWNER_A, resetFixture, seedProject, type TestDatabase } from "./local-supabase";

// Migration 20261223180000_ai_model_choice: the models people can choose, and what they cost in credits.
let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
}, 180_000);
beforeEach(async () => {
  await resetFixture(db);
  await db.exec("update fluid_private.engine_settings set paused = false, global_daily_cost_cap_microusd = 50000000");
  await db.exec("update fluid_private.generation_kinds set enabled = true");
  await db.exec("update fluid_private.generation_models set enabled = false");
});

type Model = { id: string; creditMultiplier: number; enabled: boolean };
const asOwner = <T>(run: () => Promise<T>) => asRole(db, "authenticated", OWNER_A, run);
const models = () =>
  asOwner(
    async () =>
      (await db.query<{ c: { models: Model[] } }>("select public.get_generation_catalog() as c")).rows[0]!.c.models,
  );
const balance = () =>
  asOwner(
    async () =>
      (await db.query<{ s: { balance: number } }>("select public.get_credit_summary() as s")).rows[0]!.s.balance,
  );
let keys = 0;
const start = (
  project: string,
  kind: string,
  input: object,
  key = `model.choice.v1:${String(++keys).padStart(4, "0")}`,
) =>
  asOwner(
    async () =>
      (
        await db.query<{ id: string; credits: number }>(
          "select * from public.start_generation($1, $2, $3, $4::jsonb)",
          [project, kind, key, input],
        )
      ).rows[0]!,
  );
async function failure(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("Expected a failure");
}
const turnOn = (id: string) =>
  db.query("update fluid_private.generation_models set enabled = true where id = $1", [id]);

describe("the models people can choose", () => {
  it("lists the app's models, all off until each is switched on by hand", async () => {
    const listed = await models();
    expect(listed.map((model) => model.id).sort()).toEqual([...AI_MODEL_IDS].sort());
    expect(listed.every((model) => !model.enabled)).toBe(true);
    expect(Object.fromEntries(listed.map((model) => [model.id, model.creditMultiplier]))).toEqual({
      "claude-haiku-5-5": 1,
      "claude-sonnet-5-6": 1,
      "claude-opus-5-6": 2,
    });
  });

  it("keeps the table itself out of reach of signed-in people", async () => {
    expect(await failure(() => asOwner(() => db.query("select * from fluid_private.generation_models")))).toContain(
      "permission denied",
    );
  });

  it("refuses a model that is off or unknown, without a run or a charge", async () => {
    const project = await seedProject(db);
    const before = await balance();
    for (const model of ["claude-opus-5-6", "claude-imaginary-9", null, 7])
      expect(await failure(() => start(project.id, "strategy.audience", { revision: 1, model }))).toContain(
        "model_unavailable",
      );
    expect(await balance()).toBe(before);
    expect((await db.query("select 1 from public.generation_runs")).rows).toHaveLength(0);
  });

  it("charges the step's credits times the model's multiplier, once per request", async () => {
    const project = await seedProject(db);
    await turnOn("claude-opus-5-6");
    await turnOn("claude-sonnet-5-6");
    const before = await balance();
    const key = "model.choice.v1:same-request";
    const opus = await start(project.id, "strategy.competitors", { revision: 1, model: "claude-opus-5-6" }, key);
    expect(opus.credits).toBe(4);
    expect(await balance()).toBe(before - 4);
    // The same request sent again is the same run, even once the model has been switched off.
    await db.exec("update fluid_private.generation_models set enabled = false where id = 'claude-opus-5-6'");
    expect((await start(project.id, "strategy.competitors", { revision: 1, model: "claude-opus-5-6" }, key)).id).toBe(
      opus.id,
    );
    expect(await balance()).toBe(before - 4);
    expect((await start(project.id, "strategy.audience", { revision: 1, model: "claude-sonnet-5-6" })).credits).toBe(1);
    expect(await balance()).toBe(before - 5);
  });

  it("returns every credit of a more expensive run that is cancelled", async () => {
    const project = await seedProject(db);
    await turnOn("claude-opus-5-6");
    const before = await balance();
    const run = await start(project.id, "strategy.competitors", { revision: 1, model: "claude-opus-5-6" });
    await asOwner(() => db.query("select public.cancel_generation($1)", [run.id]));
    expect(await balance()).toBe(before);
  });

  it("asks for the full price before a run starts", async () => {
    const project = await seedProject(db);
    await turnOn("claude-opus-5-6");
    const left = await balance();
    await db.query("insert into public.credit_entries (owner_id, delta, kind) values ($1, $2, 'adjustment')", [
      OWNER_A,
      3 - left,
    ]);
    expect(await balance()).toBe(3);
    expect(
      await failure(() => start(project.id, "strategy.competitors", { revision: 1, model: "claude-opus-5-6" })),
    ).toContain("insufficient_credits");
    expect((await start(project.id, "strategy.competitors", { revision: 1 })).credits).toBe(2);
  });

  it("changes nothing for a run without a model, or for a step where none can be chosen", async () => {
    const project = await seedProject(db);
    expect((await start(project.id, "strategy.audience", { revision: 1 })).credits).toBe(1);
    const chosen = (
      await db.query<{ kind: string }>(
        "select kind from fluid_private.generation_kinds where model_choice order by kind",
      )
    ).rows.map((row) => row.kind);
    expect(chosen).toEqual([
      "naming.generate",
      "strategy.audience",
      "strategy.competitors",
      "strategy.personality",
      "strategy.positioning",
      "strategy.reformulate",
      "strategy.slogan",
    ]);
  });
});
