import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
vi.mock("server-only", () => ({}));
import {
  enqueue,
  fixtureAuthOrigin,
  HASH,
  OWNER_A,
  OWNER_B,
  createTestDatabase,
  resetFixture,
  sessionIdFor,
  type TestDatabase,
  insertExistingAccounts,
} from "./local-supabase";
import { seedLibraryAsset, seedLibraryVersion } from "./asset-library-fixture";
import { reviewedStrategy } from "../fixtures/reviewed-strategy";
import { createSharedAccountFixture, sharedHttpRoles, type SharedAccountFixture } from "./shared-account-fixture";
import { createSharedLogoFixture, type SharedLogoFixture } from "./shared-account-logo-fixture";
import { workspaceTables } from "../../scripts/db/workspace-functions.mjs";
import { laterParts } from "./workspace-later-parts";

// Workspaces, part 2 (docs/workspaces.md): membership decides access. A shared workspace W
// with a RANDOM id (never an account's id, so code that mixes up person and workspace
// fails here) is owned by A; C is a member; B belongs to neither. Workspaces and members
// are created directly as the database owner (parts 3 and 5 add the functions for that).
// Every call runs as the authenticated role with a synthetic verified session, inside a
// transaction that is rolled back unless the test keeps its effect. PGlite only.

const A = OWNER_A,
  B = OWNER_B;
let C: string, W: string;
const context = reviewedStrategy({ description: "Shared workspace fixture" });
type Outcome = { ok: true; rows: unknown[] } | { ok: false; code?: string; message: string };
type Ids = { project: string; candidate: string; asset: string; version: string; job: string; run: string };

describe("a shared workspace: members reach its data, nobody else does", () => {
  let db: TestDatabase;
  let ids: Ids;

  beforeAll(async () => {
    db = await createTestDatabase();
  }, 120_000);
  afterAll(async () => db?.close());

  const claimsFor = (person: string) => ({
    sub: person,
    role: "authenticated",
    aud: "authenticated",
    iss: `${fixtureAuthOrigin}/auth/v1`,
    is_anonymous: false,
    session_id: sessionIdFor(person),
    exp: Math.floor(Date.now() / 1000) + 3600,
  });

  /** Runs one statement as a person. keep: commit its effect; otherwise roll it back. */
  async function as(person: string, sql: string, params: unknown[] = [], keep = false): Promise<Outcome> {
    await db.exec("begin");
    let outcome: Outcome;
    try {
      await db.query("select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claims',$2,true)", [
        person,
        JSON.stringify(claimsFor(person)),
      ]);
      await db.exec("set local role authenticated");
      outcome = { ok: true, rows: (await db.query(sql, params)).rows };
    } catch (error) {
      const failure = error as { code?: string; message: string };
      outcome = { ok: false, code: failure.code, message: failure.message };
    }
    await db.exec(outcome.ok && keep ? "commit" : "rollback");
    return outcome;
  }
  async function value<T = Record<string, unknown>>(person: string, sql: string, params: unknown[] = []) {
    const outcome = await as(person, sql, params, true);
    if (!outcome.ok) throw new Error(`${person} ${sql}: ${outcome.code} ${outcome.message}`);
    return (outcome.rows[0] as { v: T }).v;
  }
  const refusal = async (person: string, sql: string, params: unknown[] = []) => {
    const outcome = await as(person, sql, params);
    if (outcome.ok) throw new Error(`Expected ${sql} to fail for ${person}`);
    return { code: outcome.code, message: outcome.message };
  };

  /** An account from before part 3 (its first workspace has its id), so the old signatures' first workspace and the
   * runs from before workspaces can be tested; new accounts are tested in workspaces-switcher.test.ts. */
  async function addPerson(id: string) {
    await insertExistingAccounts(db, [id]);
    await db.query("insert into auth.sessions(id, user_id) values ($1, $2)", [sessionIdFor(id), id]);
  }

  /** A brand in W built through the converted functions by its two members. */
  async function seedSharedBrand(): Promise<Ids> {
    const project = await value<string>(
      A,
      "select (public.create_project('complete_brand','Shared brand',$1::jsonb,$2,$3)).id as v",
      [JSON.stringify(context), HASH, W],
    );
    const imported = await value<{ entry: { candidate: { id: string } } }>(
      C,
      "select public.import_local_name($1,1,$2::jsonb,$3::jsonb,'cedar','workspace-import-cedar-01') as v",
      [
        project,
        JSON.stringify({
          id: randomUUID(),
          value: "Cedar",
          createdAt: "2026-12-01T12:00:00Z",
          origin: "manual",
          history: [],
        }),
        JSON.stringify(context),
      ],
    );
    const candidate = imported.entry.candidate.id;
    await value(C, "select public.select_project_name($1,$2,1,false) as v", [project, candidate]);
    await value(A, "select public.set_identity_preferences($1,$2::jsonb) as v", [
      project,
      JSON.stringify({
        expectedPreferencesRevision: 0,
        preferences: { version: 1, creativeLocale: "en", notes: "", avoidanceNotes: "" },
      }),
    ]);
    await value(C, "select public.save_naming_preferences($1,0,$2::jsonb) as v", [
      project,
      JSON.stringify({ version: 1, creativeLocale: "en", notes: "", minimumGraphemes: null, maximumGraphemes: null }),
    ]);
    // Rows the retired worker and the engine write, as the database owner (fixtures).
    const asset = await seedLibraryAsset(db, project, { ownerId: W, kind: "Shared fixture asset" });
    const version = await seedLibraryVersion(db, project, asset, { ownerId: W, inputRevision: 2, stored: true });
    await db.query("insert into public.usage_accounts(owner_id, limit_microusd) values ($1, 1000)", [W]);
    const job = (await enqueue(db, project, "workspace-job", 100, W)).id;
    await db.query(
      `insert into public.home_attachments(owner_id, request_key, input, name, mime_type, content_hash, byte_length, verified)
       values ($1, gen_random_uuid(), '{}', 'brief.txt', 'text/plain', $2, 10, true)`,
      [W, HASH],
    );
    const run = await value<string>(
      C,
      "select (public.start_generation($1,'engine.probe','workspace-run-0001','{}'::jsonb)).id as v",
      [project],
    );
    return { project, candidate, asset, version, job, run };
  }

  beforeEach(async () => {
    await resetFixture(db);
    C = randomUUID();
    W = randomUUID();
    await addPerson(C);
    // W receives the Free plan's monthly credits so its members can start work in these tests
    // (from part 4 on, a Free workspace without the allowance gets none).
    await db.query(
      "insert into public.workspaces(id, name, created_by, free_allowance) values ($1, 'Studio team', $2, true)",
      [W, A],
    );
    await db.query(
      "insert into public.workspace_members(workspace_id, user_id, role) values ($1, $2, 'owner'), ($1, $3, 'member')",
      [W, A, C],
    );
    await db.exec("update fluid_private.engine_settings set paused = false");
    ids = await seedSharedBrand();
  });

  it("puts the brand and everything made in it in the workspace, and records who did what", async () => {
    const projects = await db.query("select owner_id, created_by from public.projects where id = $1", [ids.project]);
    expect(projects.rows).toEqual([{ owner_id: W, created_by: A }]);
    const run = await db.query("select owner_id, requested_by from public.generation_runs where id = $1", [ids.run]);
    expect(run.rows).toEqual([{ owner_id: W, requested_by: C }]);
    expect((await db.query("select owner_id from public.name_candidates where id = $1", [ids.candidate])).rows).toEqual(
      [{ owner_id: W }],
    );
  });

  it("shows every readable workspace table's rows of W to its members and none to an outsider", async () => {
    const covered: string[] = [];
    for (const table of workspaceTables) {
      const readable = await db.query<{ ok: boolean }>(
        "select has_any_column_privilege('authenticated', $1, 'SELECT') as ok",
        [table],
      );
      if (!readable.rows[0]!.ok) continue;
      const total = Number(
        (await db.query<{ n: string }>(`select count(*) as n from ${table} where owner_id = $1`, [W])).rows[0]!.n,
      );
      if (total === 0) continue;
      covered.push(table);
      const seen = async (person: string) => {
        const outcome = await as(person, `select count(*)::int as n from ${table} where owner_id = $1`, [W]);
        if (!outcome.ok) throw new Error(`${table}: ${outcome.message}`);
        return (outcome.rows[0] as { n: number }).n;
      };
      expect({ table, a: await seen(A), c: await seen(C), b: await seen(B) }).toEqual({
        table,
        a: total,
        c: total,
        b: 0,
      });
    }
    expect(covered).toEqual(
      expect.arrayContaining([
        "public.projects",
        "public.project_revisions",
        "public.name_candidates",
        "public.name_selections",
        "public.naming_sessions",
        "public.naming_preferences",
        "public.identity_sessions",
        "public.identity_preferences",
        "public.assets",
        "public.asset_versions",
        "public.jobs",
        "public.generation_runs",
        "public.credit_accounts",
        "public.credit_entries",
        "public.home_attachments",
        "public.usage_accounts",
      ]),
    );
    // The outsider still reads their own workspace's brands, and only those.
    const own = await value<string>(
      B,
      "select (public.create_project('complete_brand','B own',$1::jsonb,$2)).id as v",
      [JSON.stringify(context), HASH],
    );
    expect(await as(B, "select id from public.projects")).toEqual({ ok: true, rows: [{ id: own }] });
  });

  // Every Data API function that takes the id of a brand, asset, job, run or workspace is
  // called with W's ids by both members and by the outsider, with the same other arguments.
  // A member gets what the workspace's owner gets; the outsider gets exactly what he gets
  // for an id that does not exist ("not yours" tells nothing).
  it("lets a member call every function on W's rows as its owner does, and refuses the outsider as for a missing id", async () => {
    const { rows: functions } = await db.query<{ signature: string; name: string; names: string[]; types: string[] }>(
      `select p.oid::regprocedure::text as signature, p.proname as name, coalesce(p.proargnames, '{}') as names,
              array(select format_type(t, null) from unnest(p.proargtypes) t) as types
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'EXECUTE')
          and p.prokind = 'f' and coalesce(p.proargnames, '{}') && array['p_project_id','p_project','p_asset_id','p_job_id','p_run_id','p_workspace_id','p_project_ids','p_jobs']
        order by 1`,
    );
    expect(functions.length).toBeGreaterThan(70);
    const argument = (name: string, type: string, target: Record<string, string>) => {
      if (type === "uuid")
        return (
          {
            p_project_id: target.project,
            p_project: target.project,
            p_asset_id: target.asset,
            p_job_id: target.job,
            p_run_id: target.run,
            p_workspace_id: target.workspace,
            p_candidate_id: target.candidate,
            p_version_id: target.version,
          }[name] ?? randomUUID()
        );
      if (type === "uuid[]") return name === "p_jobs" ? [target.job] : [target.project];
      if (type === "jsonb") return "{}";
      if (type === "text") return "fixture-text-value";
      if (type === "integer" || type === "bigint") return 1;
      if (type === "boolean") return false;
      if (type === "double precision") return 1;
      return null;
    };
    const normalize = (outcome: Outcome) =>
      JSON.stringify(outcome)
        .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gu, "<id>")
        .replace(/\d{4}-\d{2}-\d{2}[T ][0-9:.]+(?:Z|[+-]\d{2}(?::?\d{2})?)?/gu, "<time>");
    const real = { ...ids, workspace: W };
    const missing = Object.fromEntries(Object.keys(real).map((key) => [key, randomUUID()]));
    // Functions a later part reserves for the workspace's owner: a member is refused like an
    // outsider (scripts/db/person-functions/, ownerOnlyFunctions).
    // Functions for members other than the owner (leaving): the owner is refused and a member is
    // answered, so only the outsider is compared (memberOnlyFunctions).
    const { ownerOnlyFunctions: ownerOnly, memberOnlyFunctions: memberOnly } = await laterParts();
    const memberDiffers: string[] = [],
      outsiderLeaks: string[] = [],
      inconclusive: string[] = [];
    for (const fn of functions) {
      const sql = `select public.${fn.name}(${fn.types.map((type, i) => `$${i + 1}::${type}`).join(",")}) as v`;
      const args = (target: Record<string, string>) =>
        fn.types.map((type, i) => argument(fn.names[i] ?? "", type, target));
      const owner = normalize(await as(A, sql, args(real))),
        member = normalize(await as(C, sql, args(real))),
        outsider = normalize(await as(B, sql, args(real))),
        outsiderMissing = normalize(await as(B, sql, args(missing)));
      // The later parts' lists name functions as regprocedure prints them with an empty search
      // path ("public.name(types)"); this query reads them with the default one ("name(types)").
      const listed = fn.signature.includes(".") ? fn.signature : `public.${fn.signature}`;
      if (memberOnly.has(listed) ? member === outsider : ownerOnly.has(listed) ? member !== outsider : member !== owner)
        memberDiffers.push(`${fn.signature}\n  owner:  ${owner}\n  member: ${member}\n  outsider: ${outsider}`);
      if (outsider !== outsiderMissing)
        outsiderLeaks.push(`${fn.signature}\n  W:       ${outsider}\n  missing: ${outsiderMissing}`);
      if (owner === outsider) inconclusive.push(fn.signature);
    }
    expect(memberDiffers).toEqual([]);
    expect(outsiderLeaks).toEqual([]);
    // Calls that fail on these generic arguments before they look at the row tell nothing
    // about access; most must get past that point.
    expect(functions.length - inconclusive.length).toBeGreaterThan(40);
  });

  // The calls the members made to build the brand, made by the outsider with valid arguments:
  // each fails exactly as it does for a brand that does not exist.
  it("refuses the outsider every write the members made, as for a missing brand", async () => {
    const source = JSON.stringify({
      id: randomUUID(),
      value: "Birch",
      createdAt: "2026-12-01T12:00:00Z",
      origin: "manual",
      history: [],
    });
    const calls: [string, (project: string) => unknown[]][] = [
      ["select public.append_project_revision($1,2,$2::jsonb,$3) as v", (p) => [p, JSON.stringify(context), HASH]],
      [
        "select public.import_local_name($1,1,$2::jsonb,$3::jsonb,'birch','outsider-import-birch-1') as v",
        (p) => [p, source, JSON.stringify(context)],
      ],
      ["select public.select_project_name($1,$2,2,false) as v", (p) => [p, ids.candidate]],
      ["select public.set_name_retention($1,$2,0,true,false) as v", (p) => [p, ids.candidate]],
      [
        "select public.set_identity_preferences($1,$2::jsonb) as v",
        (p) => [
          p,
          JSON.stringify({
            expectedPreferencesRevision: 1,
            preferences: { version: 1, creativeLocale: "en", notes: "x", avoidanceNotes: "" },
          }),
        ],
      ],
      [
        "select public.save_naming_preferences($1,1,$2::jsonb) as v",
        (p) => [
          p,
          JSON.stringify({
            version: 1,
            creativeLocale: "en",
            notes: "x",
            minimumGraphemes: null,
            maximumGraphemes: null,
          }),
        ],
      ],
      ["select public.request_project_deletion($1,2,0) as v", (p) => [p]],
      [
        "select public.persist_name_transform($1,$2,null,$3::jsonb,$4::jsonb,'outsider-transform-0001') as v",
        (p) => [
          p,
          ids.candidate,
          JSON.stringify({ kind: "tweaks", seed: "Cedar", operations: ["uppercase"] }),
          JSON.stringify({
            candidates: [{ value: "CEDAR", identityKey: "cedar", explanation: "Up." }],
            truncated: false,
            notes: [],
          }),
        ],
      ],
    ];
    for (const [sql, args] of calls) {
      const shared = await as(B, sql, args(ids.project)),
        missing = await as(B, sql, args(randomUUID()));
      expect(shared.ok, sql).toBe(false);
      expect(shared, sql).toEqual(missing);
      // A member gets past the ownership check (each call is rolled back).
      expect(await as(C, sql, args(ids.project)), sql).not.toEqual(missing);
    }
  });

  it("keeps the functions tied to no brand on the first workspace, and their overloads on a member's workspace", async () => {
    // Old signatures: the caller's first workspace (id = their account id).
    expect(await value<{ ownerId: string }>(C, "select public.list_account_assets() as v")).toMatchObject({
      ownerId: C,
      items: [],
    });
    const shared = await value<{ ownerId: string; items: { asset: { id: string } }[] }>(
      C,
      'select public.list_account_assets(\'{"tab":"all_generations"}\'::jsonb, $1) as v',
      [W],
    );
    expect(shared.ownerId).toBe(W);
    expect(shared.items.map((item) => item.asset.id)).toEqual([ids.asset]);
    const mine = await value<string>(
      C,
      "select (public.create_project('complete_brand','Mine',$1::jsonb,$2)).owner_id as v",
      [JSON.stringify(context), HASH],
    );
    expect(mine).toBe(C);
    // Credits are the workspace's: the run C started was charged to W (engine.probe is free),
    // and C's own summary is their first workspace's.
    const w = await value<{ planId: string; balance: number }>(C, "select public.get_credit_summary($1) as v", [W]);
    const own = await value<{ balance: number }>(C, "select public.get_credit_summary() as v");
    expect(w).toMatchObject({ planId: "free", balance: 30 });
    expect(own).toMatchObject({ balance: 30 });
    expect(await value(C, "select (public.get_billing_summary($1))->>'planId' as v", [W])).toBe("free");
    expect(await value(C, "select public.get_account_names('{}'::jsonb, $1)->'items' as v", [W])).toHaveLength(1);
    expect(await value(C, "select public.get_account_names('{}'::jsonb)->'items' as v")).toEqual([]);
    const created = await value<string>(
      C,
      "select (select owner_id from public.create_project_with_request(gen_random_uuid(),'complete_brand','Requested',$1::jsonb,$2,$3)) as v",
      [JSON.stringify(context), HASH, W],
    );
    expect(created).toBe(W);
    // New overloads refuse anyone who does not belong to the workspace, as for a brand not theirs.
    for (const [sql, params] of [
      ["select public.list_account_assets('{}'::jsonb, $1)", [W]],
      ["select public.get_account_names('{}'::jsonb, $1)", [W]],
      ["select public.get_credit_summary($1)", [W]],
      ["select public.get_billing_summary($1)", [W]],
      ["select public.read_home_attachment_request(gen_random_uuid(), $1)", [W]],
      ["select public.read_attached_home_project_request(gen_random_uuid(), $1)", [W]],
      ["select public.create_project('complete_brand','Taken','{}'::jsonb,$2,$1)", [W, HASH]],
      [
        "select * from public.create_project_with_request(gen_random_uuid(),'complete_brand','Taken','{}'::jsonb,$2,$1)",
        [W, HASH],
      ],
      ["select public.save_attached_home_project('{}'::jsonb, '{}', $1)", [W]],
      ["select public.get_credit_summary($1)", [randomUUID()]],
    ] as const)
      expect(await refusal(B, sql, [...params]), sql).toMatchObject({ code: "P0002", message: "not_found" });
    expect(await refusal(C, "select public.get_credit_summary($1)", [B])).toMatchObject({ code: "P0002" });
    // Nobody signed in: the usual answer.
    await db.exec("begin; set local role anon");
    await expect(db.query("select public.get_credit_summary($1)", [W])).rejects.toMatchObject({ code: "42501" });
    await db.exec("rollback");
  });

  it("charges the workspace, records the person and counts daily limits per person across workspaces", async () => {
    await db.exec(
      "insert into fluid_private.generation_kinds (kind, credits, enabled, max_per_day) values ('test.limit', 1, true, 3)",
    );
    const own = await value<string>(
      C,
      "select (public.create_project('complete_brand','C own',$1::jsonb,$2)).id as v",
      [JSON.stringify(context), HASH],
    );
    const second = await value<string>(
      A,
      "select (public.create_project('complete_brand','Second shared',$1::jsonb,$2,$3)).id as v",
      [JSON.stringify(context), HASH, W],
    );
    const third = await value<string>(
      A,
      "select (public.create_project('complete_brand','Third shared',$1::jsonb,$2,$3)).id as v",
      [JSON.stringify(context), HASH, W],
    );
    const start = (person: string, project: string, key: string) =>
      as(person, "select * from public.start_generation($1,'test.limit',$2,'{}'::jsonb)", [project, key], true);
    // A run from before workspaces (no requested_by) in C's first workspace counts for C.
    await db.query(
      "insert into public.generation_runs (owner_id, project_id, kind, idempotency_key, input, credits, status, finished_at) values ($1,$2,'test.limit','legacy-run-0000001','{}',0,'failed',now())",
      [C, own],
    );
    const first = await start(C, ids.project, "limit-run-000001");
    expect(first).toMatchObject({ ok: true, rows: [{ owner_id: W, requested_by: C, credits: 1 }] });
    expect(await start(C, second, "limit-run-000002")).toMatchObject({ ok: true });
    // Third run of the day for C (legacy + two in W): refused, in any workspace.
    expect(await start(C, third, "limit-run-000003")).toMatchObject({ ok: false, code: "PT429" });
    expect(await start(C, own, "limit-run-000004")).toMatchObject({ ok: false, code: "PT429" });
    // A has started none today: A may still start in W.
    expect(await start(A, third, "limit-run-000005")).toMatchObject({ ok: true, rows: [{ requested_by: A }] });
    // W paid 3 credits; C's first workspace paid nothing.
    expect(await value(C, "select (public.get_credit_summary($1))->'balance' as v", [W])).toBe(27);
    expect(await value(C, "select (public.get_credit_summary())->'balance' as v")).toBe(30);
    // The same idempotency key in W replays for any member, as the run of the workspace.
    expect(await start(A, ids.project, "limit-run-000001")).toMatchObject({
      ok: true,
      rows: [{ id: (first as { rows: { id: string }[] }).rows[0]!.id }],
    });
    // The outsider cannot start on W's brand: "not found", as before.
    expect(await start(B, ids.project, "limit-run-000006")).toMatchObject({ ok: false, code: "P0002" });
  });

  it("lets any member stop a run, refunds the workspace and refuses the outsider", async () => {
    await db.exec(
      "insert into fluid_private.generation_kinds (kind, credits, enabled, max_per_day) values ('test.stop', 2, true, 5)",
    );
    const run = await value<string>(
      C,
      "select (public.start_generation($1,'test.stop','stop-run-00000001','{}'::jsonb)).id as v",
      [ids.project],
    );
    expect(await value(C, "select (public.get_credit_summary($1))->'balance' as v", [W])).toBe(28);
    expect(await refusal(B, "select public.cancel_generation($1)", [run])).toMatchObject({ code: "P0002" });
    const stopped = await value<{ status: string }>(A, "select to_jsonb(public.cancel_generation($1)) as v", [run]);
    expect(stopped.status).toBe("cancelled");
    expect(await value(C, "select (public.get_credit_summary($1))->'balance' as v", [W])).toBe(30);
    expect(
      (
        await db.query("select owner_id, kind, delta from public.credit_entries where run_id = $1 order by delta", [
          run,
        ])
      ).rows,
    ).toEqual([
      { owner_id: W, kind: "charge", delta: -2 },
      { owner_id: W, kind: "refund", delta: 2 },
    ]);
    // A member can also stop a retired-worker job of the workspace.
    expect(await refusal(B, "select public.request_job_cancel($1)", [ids.job])).toMatchObject({ code: "P0002" });
    expect(await value<{ state: string }>(C, "select public.request_job_cancel($1) as v", [ids.job])).toMatchObject({
      state: "cancelled",
    });
  });

  it("lets members read and attach the workspace's files, and nobody else", async () => {
    const path = `${W}/${ids.project}/${ids.asset}/${ids.version}`;
    // A design asset's file: attached by a member (the uploader is the person), read by any member.
    const insert = (person: string) =>
      as(
        person,
        "insert into storage.objects(bucket_id, name, owner_id) values ('fluid-assets', $1, $2) returning name",
        [path, person],
        true,
      );
    expect(await insert(B)).toMatchObject({ ok: false, code: "42501" });
    expect(await insert(C)).toMatchObject({ ok: true });
    const read = (person: string) => as(person, "select name from storage.objects where name = $1", [path]);
    expect(await read(A)).toEqual({ ok: true, rows: [{ name: path }] });
    expect(await read(C)).toEqual({ ok: true, rows: [{ name: path }] });
    expect(await read(B)).toEqual({ ok: true, rows: [] });
    // A Home file staged in W: uploaded by a member to the workspace's path.
    const home = (
      await db.query<{ id: string; blob: string }>(
        "select id, blob_version_id as blob from public.home_attachments where owner_id = $1",
        [W],
      )
    ).rows[0]!;
    const homePath = `${W}/home/${home.id}/${home.blob}`;
    await db.exec("select set_config('storage.operation', 'object.upload', false)");
    try {
      const stage = (person: string) =>
        as(person, "insert into storage.objects(bucket_id, name, owner_id) values ('fluid-assets', $1, $2)", [
          homePath,
          person,
        ]);
      expect(await stage(B)).toMatchObject({ ok: false, code: "42501" });
      expect(await stage(C)).toMatchObject({ ok: true });
    } finally {
      await db.exec("select set_config('storage.operation', '', false)");
    }
  });

  it("attaches a workspace's Home files to its brand for a member only", async () => {
    const home = (await db.query<{ id: string }>("select id from public.home_attachments where owner_id = $1", [W]))
      .rows[0]!.id;
    const input = JSON.stringify({ projectId: ids.project, attachmentIds: [home] });
    expect(await refusal(B, "select public.attach_home_files_to_project($1::jsonb)", [input])).toMatchObject({
      code: "P0002",
    });
    const attached = await value<{ ownerId: string; attachments: unknown[] }>(
      C,
      "select public.attach_home_files_to_project($1::jsonb) as v",
      [input],
    );
    expect(attached.ownerId).toBe(W);
    expect(attached.attachments).toHaveLength(1);
  });

  it("removes a deleted person's name from the workspace's runs and brands, even in the trash, and keeps them", async () => {
    const trashed = await value<string>(
      C,
      "select (public.create_project('complete_brand','Trashed',$1::jsonb,$2,$3)).id as v",
      [JSON.stringify(context), HASH, W],
    );
    await value(C, "select public.request_project_deletion($1,1,0) as v", [trashed]);
    expect(
      (await db.query("select deletion_requested_at is not null as t from public.projects where id = $1", [trashed]))
        .rows,
    ).toEqual([{ t: true }]);
    await db.exec("begin; set local role service_role");
    await db.query("select public.account_deletion_begin($1)", [C]);
    await db.query("select public.account_deletion_purge($1)", [C]);
    await db.exec("commit");
    expect(
      (await db.query("select id, created_by from public.projects where owner_id = $1 order by created_at", [W])).rows,
    ).toEqual([
      { id: ids.project, created_by: A },
      { id: trashed, created_by: null },
    ]);
    expect((await db.query("select requested_by from public.generation_runs where id = $1", [ids.run])).rows).toEqual([
      { requested_by: null },
    ]);
    expect((await db.query("select user_id from public.workspace_members where workspace_id = $1", [W])).rows).toEqual([
      { user_id: A },
    ]);
    // Outside the purge, a brand in the trash still cannot be changed.
    await expect(
      db.query("update public.projects set created_by = $2 where id = $1", [trashed, A]),
    ).rejects.toMatchObject({ message: "project_deleted" });
  });

  it("takes the person's lock before the workspace's, in admission and in account deletion", async () => {
    for (const fn of ["public.start_generation(uuid,text,text,jsonb)", "public.account_deletion_purge(uuid)"]) {
      const body = (
        await db.query<{ body: string }>("select prosrc as body from pg_proc where oid = $1::regprocedure", [fn])
      ).rows[0]!.body;
      const person = body.indexOf("'embel_generation_person:'"),
        workspace = body.indexOf("'embel_generation:'");
      expect(person, fn).toBeGreaterThan(0);
      expect(workspace, fn).toBeGreaterThan(person);
    }
  });
});

// The shared write lanes (the restricted logins the web server writes Home and Identity data
// with): the verified session stays the person's, the data goes to the request's workspace.
describe("the shared write lanes act in a member's workspace", () => {
  let f: SharedAccountFixture;
  let W: string, C: string, project: string;
  const homeHash = "b".repeat(64);
  const upload = () => ({ requestKey: randomUUID(), name: "brief.txt", mimeType: "text/plain", contentHash: homeHash });

  beforeAll(async () => {
    f = await createSharedAccountFixture({ selectedLogoBoards: true });
    W = randomUUID();
    C = randomUUID();
    f.sessions[C] = randomUUID();
    await f.db.query("insert into auth.users(id, email_confirmed_at) values ($1, clock_timestamp())", [C]);
    await f.db.query("insert into auth.sessions(id, user_id) values ($1, $2)", [f.sessions[C], C]);
    await f.db.query("insert into public.workspaces(id, name, created_by) values ($1, 'Lane team', $2)", [W, OWNER_A]);
    await f.db.query(
      "insert into public.workspace_members(workspace_id, user_id, role) values ($1, $2, 'owner'), ($1, $3, 'member')",
      [W, OWNER_A, OWNER_B],
    );
    project = await f.asAuth(
      OWNER_A,
      async () =>
        (
          await f.db.query<{ id: string }>(
            "select id from public.create_project('complete_brand','Lane brand',$1::jsonb,$2,$3)",
            [JSON.stringify(context), HASH, W],
          )
        ).rows[0]!.id,
    );
  }, 120_000);
  afterAll(async () => f?.db.close());

  const issueFor = (person: string, lane: string, action: string, args: unknown[], workspace: string) =>
    f.asAuth(
      person,
      async () =>
        (
          await f.db.query<{ value: { token: string; ownerId: string } }>(
            "select public.issue_shared_account_request($1,$2,$3::jsonb,$4) value",
            [lane, action, JSON.stringify(args), workspace],
          )
        ).rows[0]!.value,
    );
  const homeWith = async (token: string, action: string, args: unknown[], observation: unknown = null) =>
    f.asSession(
      sharedHttpRoles.home,
      async () =>
        (
          await f.db.query<{ value: Record<string, unknown> }>(
            "select public.execute_shared_home_request($1,$2,$3::jsonb,$4::jsonb) value",
            [token, action, JSON.stringify(args), observation === null ? null : JSON.stringify(observation)],
          )
        ).rows[0]!.value,
    );

  it("files a member's Home upload in the named workspace, with the session still the person's", async () => {
    const args = [upload(), 5];
    const delegation = await issueFor(OWNER_B, "home", "prepare", args, W);
    expect(delegation.ownerId).toBe(OWNER_B);
    expect(
      (
        await f.db.query(
          "select owner_id, workspace_id from fluid_private.shared_http_requests where token_hash = sha256(convert_to($1,'UTF8'))",
          [delegation.token],
        )
      ).rows,
    ).toEqual([{ owner_id: OWNER_B, workspace_id: W }]);
    const reservation = (await homeWith(delegation.token, "prepare", args)) as { ref: { id: string; ownerId: string } };
    expect(reservation.ref.ownerId).toBe(W);
    // The workspace's owner reads it back through the same lane; the old signature keeps a
    // person's own uploads in their first workspace.
    const readback = await issueFor(OWNER_A, "home", "readback", [reservation.ref.id], W);
    expect(
      await homeWith(readback.token, "readback", [reservation.ref.id], {
        contentHash: homeHash,
        mimeType: "text/plain",
        byteLength: 5,
      }),
    ).toMatchObject({ ownerId: W, id: reservation.ref.id });
    expect(((await f.home(OWNER_B, "prepare", [upload(), 5])) as { ref: { ownerId: string } }).ref.ownerId).toBe(
      OWNER_B,
    );
    // Someone outside the workspace cannot issue a request for it, or read its upload back.
    await expect(issueFor(C, "home", "prepare", [upload(), 5], W)).rejects.toMatchObject({ code: "P0002" });
    await expect(issueFor(C, "home", "readback", [reservation.ref.id], C)).rejects.toMatchObject({ code: "P0002" });
    await expect(f.issue(OWNER_B, "home", "readback", [reservation.ref.id])).rejects.toMatchObject({ code: "P0002" });
  });

  it("lets a member open an Identity transaction on the workspace's brand, and refuses others", async () => {
    // Before part 2 the writer refused any person whose id was not the brand's owner
    // (identity_claim_mismatch); now membership is what it checks. The request names a
    // system that does not exist, so the transaction stops at that lookup, the same for both.
    const request = {
      systemVersionId: randomUUID(),
      expectedProjectRevision: 1,
      expectedReferenceRevision: 0,
      expectedPreferencesRevision: 0,
      expectedIdentityRevision: 0,
      acceptEarlierBasis: false,
    };
    const prepare = async (person: string) => {
      const delegation = await f.issue(person, "identity", "identity", [project, request, false]);
      try {
        await f.asSession(sharedHttpRoles.identity, () =>
          f.db.query("select public.prepare_shared_identity_request($1,$2,$3::jsonb,false)", [
            delegation.token,
            project,
            JSON.stringify(request),
          ]),
        );
        return { ok: true };
      } catch (error) {
        const failure = error as { code?: string; message: string };
        return { code: failure.code, message: failure.message };
      }
    };
    const member = await prepare(OWNER_B),
      owner = await prepare(OWNER_A);
    expect(member).toEqual(owner);
    expect(member).toEqual({ code: "P0002", message: "identity_system_not_found" });
    await expect(f.issue(C, "identity", "identity", [project, request, false])).rejects.toMatchObject({
      code: "P0002",
      message: "shared_http_scope_missing",
    });
  });
});

// The Logo write lane: a request names its brand, so its workspace is the brand's.
describe("the Logo write lane acts in the brand's workspace for a member", () => {
  let f: SharedLogoFixture;
  let W: string, C: string, project: string;

  beforeAll(async () => {
    f = await createSharedLogoFixture();
    W = randomUUID();
    C = randomUUID();
    f.sessions[C] = randomUUID();
    await f.db.query("insert into auth.users(id, email_confirmed_at) values ($1, clock_timestamp())", [C]);
    await f.db.query("insert into auth.sessions(id, user_id) values ($1, $2)", [f.sessions[C], C]);
    await f.db.query("insert into public.workspaces(id, name, created_by) values ($1, 'Logo team', $2)", [W, OWNER_A]);
    await f.db.query(
      "insert into public.workspace_members(workspace_id, user_id, role) values ($1, $2, 'owner'), ($1, $3, 'member')",
      [W, OWNER_A, OWNER_B],
    );
    project = await f.asAuth(
      OWNER_A,
      async () =>
        (
          await f.db.query<{ id: string }>(
            "select id from public.create_project('complete_brand','Logo brand',$1::jsonb,$2,$3)",
            [JSON.stringify(context), HASH, W],
          )
        ).rows[0]!.id,
    );
  }, 120_000);
  afterAll(async () => f?.db.close());

  const outcome = async (run: () => Promise<unknown>) => {
    try {
      await run();
      return { ok: true };
    } catch (error) {
      const failure = error as { code?: string; message: string };
      return { code: failure.code, message: failure.message };
    }
  };

  it("records the workspace on a member's request, answers members alike and refuses others", async () => {
    const intent = { method: "readLogoWorkspaceRequest", body: { requestKey: randomUUID() } };
    const issued = await f.issueLogo(OWNER_B, "command_read", project, intent);
    expect(issued.ownerId).toBe(OWNER_B);
    expect(
      (
        await f.db.query(
          "select owner_id, workspace_id from fluid_private.shared_logo_http_requests where token_hash = sha256(convert_to($1,'UTF8'))",
          [issued.token],
        )
      ).rows,
    ).toEqual([{ owner_id: OWNER_B, workspace_id: W }]);
    // The trusted reader answers the member as it answers the owner (the request is unknown
    // to it, which it reports as an answer, not a refusal).
    const member = await outcome(() => f.executeLogo(OWNER_B, "command_read", project, intent)),
      owner = await outcome(() => f.executeLogo(OWNER_A, "command_read", project, intent));
    expect(member).toEqual({ ok: true });
    expect(owner).toEqual({ ok: true });
    await expect(f.issueLogo(C, "command_read", project, intent)).rejects.toMatchObject({
      code: "P0002",
      message: "shared_logo_http_scope_missing",
    });
  });
});
