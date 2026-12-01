import { readdir, readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./local-supabase";
import {
  functionDecisions,
  helperFunctions,
  personPolicies,
  personTables,
  workspaceTables,
} from "../../scripts/db/workspace-functions.mjs";
import { generate, GENERATED_PATH, overloadSignature } from "../../scripts/db/workspace-convert.mjs";

// Workspaces, part 2 (docs/workspaces.md): after the migrations, auth.uid() only ever means
// the signed-in PERSON. Access to a workspace's data goes through membership. This scan
// fails when a function or policy uses auth.uid() outside the reviewed allowlist in
// scripts/db/workspace-functions.mjs (plus the later parts' modules in
// scripts/db/person-functions/), when a table with an owner column is classified neither as
// a workspace table nor as a person table, or when the generated migration no longer matches
// its generator. PGlite only.

type LaterPart = {
  personFunctions?: Record<string, string>;
  personPolicies?: Record<string, string>;
  workspaceTables?: string[];
  personTables?: Record<string, string>;
};

/** The person functions, policies and tables later parts add, one module per part. */
async function laterParts() {
  const directory = new URL("../../scripts/db/person-functions/", import.meta.url);
  const merged = {
    functions: new Map<string, string>(),
    policies: {} as Record<string, string>,
    workspaceTables: [] as string[],
    personTables: {} as Record<string, string>,
  };
  for (const name of (await readdir(directory)).filter((file) => file.endsWith(".mjs")).sort()) {
    const part = (await import(new URL(name, directory).href)) as LaterPart;
    for (const [signature, why] of Object.entries(part.personFunctions ?? {})) merged.functions.set(signature, why);
    Object.assign(merged.policies, part.personPolicies ?? {});
    merged.workspaceTables.push(...(part.workspaceTables ?? []));
    Object.assign(merged.personTables, part.personTables ?? {});
  }
  return merged;
}

/** Part 2's table classification with the later parts' additions. */
async function classifiedTables() {
  const later = await laterParts();
  return {
    workspace: [...workspaceTables, ...later.workspaceTables],
    person: { ...personTables, ...later.personTables } as Record<string, string>,
  };
}

/** Functions where auth.uid() may stay, each with the reviewed reason. */
async function allowedFunctions() {
  const allowed = new Map<string, string>();
  for (const signature of helperFunctions) allowed.set(signature, "membership helper");
  for (const [signature, decision] of Object.entries(functionDecisions)) {
    if (!decision.keep) continue;
    allowed.set(signature, decision.keep);
    if (decision.mode === "workspace") allowed.set(overloadSignature(signature), decision.keep);
  }
  for (const [signature, why] of (await laterParts()).functions) allowed.set(signature, why);
  return allowed;
}

describe("auth.uid() means the person, and only where reviewed", () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
  }, 120_000);
  afterAll(async () => db?.close());

  /** Catalog queries with schema-qualified names (search_path empty). */
  async function catalog<T>(sql: string) {
    await db.exec("begin; set local search_path = ''");
    try {
      return (await db.query<T>(sql)).rows;
    } finally {
      await db.exec("rollback");
    }
  }

  it("finds auth.uid() in no function body outside the allowlist, and in every allowlisted one", async () => {
    const using = await catalog<{ signature: string }>(`
      select p.oid::regprocedure::text as signature
        from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('public', 'fluid_private', 'storage') and p.prosrc like '%auth.uid()%'
       order by 1`);
    const allowed = await allowedFunctions();
    expect(using.map((row) => row.signature).filter((signature) => !allowed.has(signature))).toEqual([]);
    // A stale entry would hide a later conversion: every allowlisted function still needs it.
    expect([...allowed.keys()].filter((signature) => !using.some((row) => row.signature === signature))).toEqual([]);
  });

  it("finds auth.uid() in no policy outside the person tables and the uploader checks", async () => {
    const policies = await catalog<{ rel: string; name: string; expression: string }>(`
      select c.oid::regclass::text as rel, pol.polname as name,
             concat_ws(' ', pg_catalog.pg_get_expr(pol.polqual, pol.polrelid), pg_catalog.pg_get_expr(pol.polwithcheck, pol.polrelid)) as expression
        from pg_catalog.pg_policy pol join pg_catalog.pg_class c on c.oid = pol.polrelid
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace
       where n.nspname in ('public', 'fluid_private', 'storage')
       order by 1, 2`);
    const allowed = { ...personPolicies, ...(await laterParts()).policies };
    const outside = policies.filter(
      (policy) => policy.expression.includes("auth.uid()") && !allowed[`${policy.rel} ${policy.name}`],
    );
    expect(outside).toEqual([]);
    // Every reviewed person policy exists and still names the person.
    for (const key of Object.keys(allowed))
      expect(
        policies.some((policy) => `${policy.rel} ${policy.name}` === key && policy.expression.includes("auth.uid()")),
        key,
      ).toBe(true);
    // Every policy that lets the signed-in role read a workspace table checks membership.
    const workspacePolicies = await catalog<{ rel: string; name: string; expression: string }>(`
      select c.oid::regclass::text as rel, pol.polname as name, pg_catalog.pg_get_expr(pol.polqual, pol.polrelid) as expression
        from pg_catalog.pg_policy pol join pg_catalog.pg_class c on c.oid = pol.polrelid
       where 'authenticated'::regrole = any (pol.polroles) and pol.polcmd in ('r', '*')
       order by 1, 2`);
    const tables = await classifiedTables();
    const unchecked = workspacePolicies.filter(
      (policy) =>
        tables.workspace.includes(policy.rel) && !policy.expression.includes("fluid_private.member_workspace_ids()"),
    );
    expect(unchecked).toEqual([]);
  });

  it("classifies every table with an owner column as a workspace table or a person table", async () => {
    const owned = await catalog<{ rel: string; target: string | null }>(`
      select c.oid::regclass::text as rel,
             (select k.confrelid::regclass::text from pg_catalog.pg_constraint k
               where k.conrelid = c.oid and k.contype = 'f' and k.conkey = array[a.attnum]
               order by k.conname limit 1) as target
        from pg_catalog.pg_class c join pg_catalog.pg_attribute a on a.attrelid = c.oid
       where c.relnamespace in ('public'::regnamespace, 'fluid_private'::regnamespace) and c.relkind in ('r', 'p')
         and a.attname in ('owner_id', 'auth_user_id') and not a.attisdropped
       order by 1`);
    const tables = owned.map((row) => row.rel);
    const { workspace, person } = await classifiedTables();
    const unclassified = tables.filter((table) => workspace.includes(table) === Object.hasOwn(person, table));
    expect(unclassified).toEqual([]);
    // Every classified table exists (a stale name would hide a new one).
    expect([...workspace, ...Object.keys(person)].filter((table) => !tables.includes(table))).toEqual([]);
    // An owner column with a foreign key of its own points at the same kind of owner: a
    // workspace table at public.workspaces (or another workspace table), a person table at
    // auth.users (or another person table).
    const wrong = owned.filter(
      ({ rel, target }) =>
        target &&
        (workspace.includes(rel)
          ? target !== "public.workspaces" && !workspace.includes(target)
          : target !== "auth.users" && !Object.hasOwn(person, target)),
    );
    expect(wrong).toEqual([]);
  });

  it("keeps the generated migration identical to its generator's output", async () => {
    expect(await generate()).toBe(await readFile(GENERATED_PATH, "utf8"));
  }, 120_000);
});
