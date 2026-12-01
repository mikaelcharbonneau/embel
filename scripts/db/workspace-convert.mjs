// Workspaces, part 2 (docs/workspaces.md): writes the generated migration
// supabase/migrations/20261202100100_workspace_access_functions.sql.
//
//   node scripts/db/workspace-convert.mjs           write the migration
//   node scripts/db/workspace-convert.mjs --check   exit 1 if the committed file differs
//
// It builds the schema from supabase/migrations with PGlite (the local test harness in
// tests/database/local-supabase.ts), stopping before the generated file, then applies the
// reviewed decisions in scripts/db/workspace-functions.mjs:
//   - each converted function is read with pg_get_functiondef, its body rewritten (auth.uid()
//     replaced by the decision's owner expression, then the listed edits, each of which must
//     match exactly as often as stated), and written back as CREATE OR REPLACE, followed by
//     a revoke from every API role and the grants it had before;
//   - functions tied to no brand also get an overload with p_workspace_id uuid appended;
//   - each row-level security policy of a workspace table that compares owner_id with
//     auth.uid() is rewritten to check membership.
// It stops if a function or policy using auth.uid() has no decision, or a table with an
// owner column is classified neither as a workspace nor a person table.
// No network, no secrets: a local, disposable database only.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  functionDecisions,
  helperFunctions,
  personPolicies,
  personTables,
  workspaceTables,
} from "./workspace-functions.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const GENERATED = "20261202100100_workspace_access_functions.sql";
export const GENERATED_PATH = path.join(root, "supabase/migrations", GENERATED);
const MEMBERS = "any ((select fluid_private.member_workspace_ids())::uuid[])";
const API_ROLES = "public, anon, authenticated, service_role";

/** The owner expression each decision mode substitutes for auth.uid(). */
export function ownerExpression(mode, param, signature = "old") {
  switch (mode) {
    case "project":
      return `coalesce(fluid_private.member_project_owner(${param}), fluid_private.first_workspace())`;
    case "asset":
      return `coalesce(fluid_private.member_asset_owner(${param}), fluid_private.first_workspace())`;
    case "job":
      return `coalesce(fluid_private.member_job_owner(${param}), fluid_private.first_workspace())`;
    case "run":
      return `coalesce(fluid_private.member_run_owner(${param}), fluid_private.first_workspace())`;
    case "workspace":
      return signature === "new" ? "fluid_private.require_member(p_workspace_id)" : "fluid_private.first_workspace()";
    default:
      return null;
  }
}

/** The new overload's signature: the existing one with uuid appended. */
export const overloadSignature = (signature) =>
  signature.replace(/\)$/u, signature.endsWith("()") ? "uuid)" : ",uuid)");

const count = (text, part) => text.split(part).length - 1;

/** Rewrites one function body. Throws when an edit does not match as often as stated. */
export function convertBody(signature, decision, body, which) {
  const owner = ownerExpression(decision.mode, decision.param, which);
  let result = body;
  if (owner && decision.generic !== false) result = result.replaceAll("auth.uid()", owner);
  for (const item of decision.edits) {
    if (item.only && item.only !== which) continue;
    const from = owner ? item.from.replaceAll("{owner}", owner) : item.from,
      to = owner ? item.to.replaceAll("{owner}", owner) : item.to;
    const found = count(result, from);
    if (found !== item.count)
      throw new Error(`${signature} (${which}): edit matched ${found} times, expected ${item.count}: ${item.from}`);
    result = result.replaceAll(from, to);
  }
  return result;
}

/** Rewrites a policy expression: owner_id compared with auth.uid() becomes membership. */
export function convertPolicyExpression(expression) {
  return expression
    .replaceAll("owner_id = ( SELECT auth.uid() AS uid)", `owner_id = ${MEMBERS}`)
    .replaceAll("( SELECT auth.uid() AS uid) = owner_id", `owner_id = ${MEMBERS}`)
    .replaceAll("owner_id = auth.uid()", `owner_id = ${MEMBERS}`);
}

/** A disposable PGlite database with every migration before the generated one. */
export async function buildSchema() {
  const { PGlite } = await import("@electric-sql/pglite");
  const harness = await import("../../tests/database/local-supabase.ts");
  const db = new PGlite();
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    ${harness.fixtureSchemaSql}
  `);
  await harness.installStorageOperationFixture(db);
  for (const { name, url } of await harness.migrationFiles()) {
    if (name >= GENERATED) break;
    await db.exec(await readFile(url, "utf8"));
  }
  await db.exec(harness.afterMigrationsSql);
  await db.exec("set search_path = ''");
  return db;
}

const grantsOf = (row) =>
  row.grantees.filter((grantee) => grantee !== row.owner).map((grantee) => (grantee === "-" ? "public" : grantee));

function functionStatements(signature, row, decision, which, body) {
  const header =
    which === "new"
      ? `CREATE OR REPLACE FUNCTION ${row.qualified}(${row.identity_arguments}${row.identity_arguments ? ", " : ""}p_workspace_id uuid)`
      : row.definition.slice(0, row.definition.indexOf("\n"));
  const rest = row.definition.slice(row.definition.indexOf("\n"), row.definition.indexOf(row.tag));
  const target = which === "new" ? overloadSignature(signature) : signature;
  const grants = grantsOf(row);
  const comment = `-- ${target}: ${describe(decision, which)}`;
  const lines = [`${header}${rest}${row.tag}${body}${row.tag};`, `revoke all on function ${target} from ${API_ROLES};`];
  for (const grantee of grants) lines.push(`grant execute on function ${target} to ${grantee};`);
  if (!grants.length && target.startsWith("public."))
    lines.push(`grant execute on function ${target} to ${row.owner}; -- only its owner, as before`);
  if (row.owner === "postgres") return [comment, ...lines].join("\n");
  // Owned by another role (the Identity writer). As in the baseline, postgres may act as that
  // role, and the role may create in fluid_private, only for these statements.
  return [
    comment,
    `-- Owned by ${row.owner}: replaced as that role, as the baseline created it.`,
    `grant ${row.owner} to postgres with inherit false, set true;`,
    `grant create on schema fluid_private to ${row.owner};`,
    `set local role ${row.owner};`,
    ...lines,
    "reset role;",
    `revoke create on schema fluid_private from ${row.owner};`,
    `revoke ${row.owner} from postgres granted by postgres;`,
  ].join("\n");
}

function describe(decision, which) {
  if (decision.mode === "workspace")
    return which === "new" ? "new overload, acts on p_workspace_id" : "acts on the caller's first workspace";
  if (decision.param) return `${decision.mode} ${decision.param}`;
  return decision.mode;
}

/** The generated migration's text. */
export async function generate() {
  const db = await buildSchema();
  try {
    const { rows: functions } = await db.query(`
      select p.oid::regprocedure::text as signature, n.nspname as schema,
             pg_catalog.format('%I.%I', n.nspname, p.proname) as qualified,
             pg_catalog.pg_get_userbyid(p.proowner) as owner, p.prosrc as body,
             pg_catalog.pg_get_functiondef(p.oid) as definition,
             pg_catalog.pg_get_function_identity_arguments(p.oid) as identity_arguments,
             coalesce((select pg_catalog.array_agg(case when a.grantee = 0 then '-' else pg_catalog.pg_get_userbyid(a.grantee) end order by 1)
                         from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
                        where a.privilege_type = 'EXECUTE'), '{}') as grantees
        from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('public', 'fluid_private', 'storage')`);
    const bySignature = new Map(functions.map((row) => [row.signature, row]));
    const problems = [];
    for (const row of functions)
      if (
        row.body.includes("auth.uid()") &&
        !functionDecisions[row.signature] &&
        !helperFunctions.includes(row.signature)
      )
        problems.push(`${row.signature} uses auth.uid() and has no decision in scripts/db/workspace-functions.mjs`);
    for (const signature of Object.keys(functionDecisions))
      if (!bySignature.has(signature)) problems.push(`${signature} has a decision but does not exist`);

    const blocks = [];
    const counts = {};
    for (const signature of Object.keys(functionDecisions).sort()) {
      const decision = functionDecisions[signature],
        row = bySignature.get(signature);
      counts[decision.mode] = (counts[decision.mode] ?? 0) + 1;
      if (!row || decision.mode === "person" || decision.mode === "manual") continue;
      const tag = /\nAS (\$[A-Za-z_]*\$)/u.exec(row.definition)?.[1];
      if (!tag || !row.definition.includes(`${tag}${row.body}${tag}`)) {
        problems.push(`${signature}: definition is not a dollar-quoted body`);
        continue;
      }
      const source = { ...row, tag };
      for (const which of decision.mode === "workspace" ? ["old", "new"] : ["old"]) {
        try {
          blocks.push(
            functionStatements(signature, source, decision, which, convertBody(signature, decision, row.body, which)),
          );
        } catch (error) {
          problems.push(error.message);
        }
      }
    }

    const { rows: owned } = await db.query(`
      select distinct c.oid::regclass::text as rel
        from pg_catalog.pg_class c join pg_catalog.pg_attribute a on a.attrelid = c.oid
       where c.relnamespace in ('public'::regnamespace, 'fluid_private'::regnamespace) and c.relkind in ('r', 'p')
         and a.attname in ('owner_id', 'auth_user_id') and not a.attisdropped`);
    const qualify = (rel) => (rel.includes(".") ? rel : `public.${rel}`);
    for (const { rel } of owned) {
      const table = qualify(rel);
      if (workspaceTables.includes(table) === Object.hasOwn(personTables, table))
        problems.push(`${table} must be listed exactly once, as a workspace table or a person table`);
    }

    const { rows: policies } = await db.query(`
      select pol.polrelid::regclass::text as rel, pol.polname as name,
             pg_catalog.pg_get_expr(pol.polqual, pol.polrelid) as using_expression,
             pg_catalog.pg_get_expr(pol.polwithcheck, pol.polrelid) as check_expression
        from pg_catalog.pg_policy pol
       where pol.polrelid in (select oid from pg_catalog.pg_class
                               where relnamespace in ('public'::regnamespace, 'fluid_private'::regnamespace, 'storage'::regnamespace))
       order by 1, 2`);
    const policyBlocks = [];
    for (const policy of policies) {
      const table = qualify(policy.rel),
        uses = [policy.using_expression, policy.check_expression].some((x) => x?.includes("auth.uid()"));
      if (!uses || personPolicies[`${table} ${policy.name}`]) continue;
      if (!workspaceTables.includes(table)) {
        problems.push(`policy ${policy.name} on ${table} uses auth.uid() and is not classified`);
        continue;
      }
      const using = policy.using_expression && convertPolicyExpression(policy.using_expression),
        check = policy.check_expression && convertPolicyExpression(policy.check_expression);
      if ([using, check].some((x) => x?.includes("auth.uid()")))
        problems.push(`policy ${policy.name} on ${table}: an auth.uid() comparison was not recognised`);
      policyBlocks.push(
        `alter policy ${policy.name} on ${table}` +
          (using ? `\n  using (${using})` : "") +
          (check ? `\n  with check (${check})` : "") +
          ";",
      );
    }
    if (problems.length) throw new Error(`Workspace conversion stopped:\n${problems.join("\n")}`);

    const summary = Object.entries(counts)
      .sort()
      .map(([mode, n]) => `${mode} ${n}`)
      .join(", ");
    return [
      "-- GENERATED by scripts/db/workspace-convert.mjs from scripts/db/workspace-functions.mjs.",
      "-- Do not edit: change the decisions and run `node scripts/db/workspace-convert.mjs`.",
      "--",
      "-- Workspaces, part 2: membership decides access (docs/workspaces.md). The hand-written half,",
      "-- with the helpers this file calls, is 20261202100000_workspace_access.sql.",
      "--",
      `-- Decisions: ${summary}.`,
      "-- Each function below is its previous definition with auth.uid() replaced by the owner",
      "-- expression its decision names (and the listed edits), followed by a revoke from every API",
      "-- role and the grants it had before. Functions tied to no brand keep acting on the caller's",
      "-- first workspace and gain an overload with p_workspace_id. Then the row-level security",
      "-- policies of workspace tables check membership instead of owner_id = auth.uid().",
      "--",
      "-- Rollback: see 20261202100000_workspace_access.sql.",
      "",
      "begin;",
      "",
      blocks.join("\n\n"),
      "",
      "-- Row-level security of workspace tables: members read their workspaces' rows.",
      policyBlocks.join("\n"),
      "",
      "commit;",
      "",
    ].join("\n");
  } finally {
    await db.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const sql = await generate();
  if (process.argv.includes("--check")) {
    const current = await readFile(GENERATED_PATH, "utf8").catch(() => "");
    if (current !== sql) {
      console.error(`${GENERATED} is out of date: run node scripts/db/workspace-convert.mjs`);
      process.exit(1);
    }
    console.log(`${GENERATED} is up to date.`);
  } else {
    await writeFile(GENERATED_PATH, sql);
    console.log(`Wrote supabase/migrations/${GENERATED}.`);
  }
}
