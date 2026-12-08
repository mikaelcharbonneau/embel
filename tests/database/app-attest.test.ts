import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { asRole, createTestDatabase, OWNER_A, OWNER_B, resetFixture, type TestDatabase } from "./local-supabase";

// The App Attest records on the complete migrated schema (supabase/migrations/20261208100000_app_attest.sql).
let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
}, 180_000);
beforeEach(async () => {
  await resetFixture(db);
});

const challenge = (n: number) => `c${String(n).padStart(42, "0")}`;
const KEY = `${"k".repeat(43)}=`;
const PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----\n${"A".repeat(120)}\n-----END PUBLIC KEY-----\n`;
const APP = "ABCDE12345.com.embel.ios";

async function failure(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return error as { message: string };
  }
  throw new Error("Expected a failure");
}
const service = <T>(sql: string, params: unknown[] = []) =>
  asRole(db, "service_role", null, async () => (await db.query<{ r: T }>(sql, params)).rows[0]!.r);
const issue = (owner: string, value: string) =>
  service("select public.app_attest_issue_challenge($1, $2) as r", [owner, value]);
const register = (owner: string, value: string, key = KEY) =>
  service("select public.app_attest_register_key($1, $2, $3, $4, 'development', $5) as r", [
    owner,
    value,
    key,
    PUBLIC_KEY,
    APP,
  ]);
const record = (owner: string, counter: number, key = KEY) =>
  service<boolean>("select public.app_attest_record_counter($1, $2, $3) as r", [owner, key, counter]);

describe("App Attest records", () => {
  it("registers a key once against a fresh challenge of the same account", async () => {
    await issue(OWNER_A, challenge(1));
    expect((await failure(() => register(OWNER_B, challenge(1)))).message).toContain("challenge_invalid");
    await register(OWNER_A, challenge(1));
    expect((await failure(() => register(OWNER_A, challenge(1)))).message).toContain("challenge_invalid");
    await issue(OWNER_B, challenge(2));
    expect((await failure(() => register(OWNER_B, challenge(2)))).message).toContain("key_exists");
    const key = await service<{ counter: number; environment: string }>("select public.app_attest_key($1, $2) as r", [
      OWNER_A,
      KEY,
    ]);
    expect(key).toMatchObject({ counter: 0, environment: "development", publicKey: PUBLIC_KEY });
    expect(await service("select public.app_attest_key($1, $2) as r", [OWNER_B, KEY])).toBeNull();
  });

  it("refuses an expired challenge", async () => {
    await issue(OWNER_A, challenge(3));
    await db.query("update fluid_private.app_attest_challenges set expires_at = now() - interval '1 second'");
    expect((await failure(() => register(OWNER_A, challenge(3)))).message).toContain("challenge_invalid");
  });

  it("only moves the counter forward, and only for the key's account", async () => {
    await issue(OWNER_A, challenge(4));
    await register(OWNER_A, challenge(4));
    expect(await record(OWNER_A, 1)).toBe(true);
    expect(await record(OWNER_A, 1)).toBe(false);
    expect(await record(OWNER_A, 3)).toBe(true);
    expect(await record(OWNER_A, 2)).toBe(false);
    expect(await record(OWNER_B, 9)).toBe(false);
    await db.query("update fluid_private.app_attest_keys set revoked_at = now()");
    expect(await record(OWNER_A, 10)).toBe(false);
    expect(await service("select public.app_attest_key($1, $2) as r", [OWNER_A, KEY])).toBeNull();
  });

  it("issues at most 20 challenges an hour per account", async () => {
    for (let n = 0; n < 20; n += 1) await issue(OWNER_A, challenge(100 + n));
    expect((await failure(() => issue(OWNER_A, challenge(200)))).message).toContain("rate_limited");
    await issue(OWNER_B, challenge(201));
  });

  it("is server-only: a signed-in person can't call the functions or read the tables", async () => {
    for (const sql of [
      `select public.app_attest_issue_challenge('${OWNER_A}', '${challenge(5)}')`,
      `select public.app_attest_register_key('${OWNER_A}', '${challenge(5)}', '${KEY}', 'x', 'production', '${APP}')`,
      `select public.app_attest_key('${OWNER_A}', '${KEY}')`,
      `select public.app_attest_record_counter('${OWNER_A}', '${KEY}', 1)`,
      "select * from fluid_private.app_attest_keys",
      "select * from fluid_private.app_attest_challenges",
    ]) {
      for (const role of ["authenticated", "anon"] as const) {
        const error = await failure(() => asRole(db, role, role === "anon" ? null : OWNER_A, () => db.query(sql)));
        expect(error.message, `${role}: ${sql}`).toMatch(/permission denied/);
      }
    }
  });

  it("goes with the account", async () => {
    // An account with no workspace rows in the way, so deleting it here touches only what cascades.
    const person = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    await db.exec(`begin; set local session_replication_role = replica;
      insert into auth.users(id, email_confirmed_at) values ('${person}', now()); commit`);
    await issue(person, challenge(6));
    await register(person, challenge(6));
    await db.query("delete from auth.users where id = $1", [person]);
    expect((await db.query("select 1 from fluid_private.app_attest_keys")).rows).toHaveLength(0);
    expect((await db.query("select 1 from fluid_private.app_attest_challenges")).rows).toHaveLength(0);
  });
});
