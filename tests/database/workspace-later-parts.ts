import { readdir } from "node:fs/promises";

// The additions later workspace parts make to part 2's reviewed lists, one module per part in
// scripts/db/person-functions/ (see its README). Read by workspace-scan.test.ts and
// workspace-isolation.test.ts; scripts/db/workspace-convert.mjs never reads them.

type LaterPart = {
  personFunctions?: Record<string, string>;
  personPolicies?: Record<string, string>;
  workspaceTables?: string[];
  personTables?: Record<string, string>;
  /** Functions only a workspace's owner may call: a member is refused like an outsider. */
  ownerOnlyFunctions?: Record<string, string>;
  /** Functions for members other than the owner (leaving): the owner is refused, a member is answered. */
  memberOnlyFunctions?: Record<string, string>;
};

/** The person functions, policies, tables and owner- or member-only functions later parts add. */
export async function laterParts() {
  const directory = new URL("../../scripts/db/person-functions/", import.meta.url);
  const merged = {
    functions: new Map<string, string>(),
    policies: {} as Record<string, string>,
    workspaceTables: [] as string[],
    personTables: {} as Record<string, string>,
    ownerOnlyFunctions: new Map<string, string>(),
    memberOnlyFunctions: new Map<string, string>(),
  };
  for (const name of (await readdir(directory)).filter((file) => file.endsWith(".mjs")).sort()) {
    const part = (await import(new URL(name, directory).href)) as LaterPart;
    for (const [signature, why] of Object.entries(part.personFunctions ?? {})) merged.functions.set(signature, why);
    Object.assign(merged.policies, part.personPolicies ?? {});
    merged.workspaceTables.push(...(part.workspaceTables ?? []));
    Object.assign(merged.personTables, part.personTables ?? {});
    for (const [signature, why] of Object.entries(part.ownerOnlyFunctions ?? {}))
      merged.ownerOnlyFunctions.set(signature, why);
    for (const [signature, why] of Object.entries(part.memberOnlyFunctions ?? {}))
      merged.memberOnlyFunctions.set(signature, why);
  }
  return merged;
}
