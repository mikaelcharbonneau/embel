import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Workspaces, part 3 (docs/workspaces-part3-contract.md): the data belongs to a workspace, and from part 3 on a new
// account's first workspace has a random id. Code that still treats the signed-in person's id as the owner of data
// keeps passing while every workspace id equals its owner's id, and breaks for everyone else. This scan fails on
// the shapes that did that: filtering owner_id by the person, storage paths that start with the person's id, and
// owner ids built from it.

const root = path.resolve(__dirname, "../..");
const patterns: { name: string; pattern: RegExp }[] = [
  { name: "owner_id filtered by the person", pattern: /["']owner_id["']\s*,\s*(?:auth|this\.auth|context)\.userId\b/u },
  { name: "owner_id matched to the person", pattern: /\bowner_id\s*:\s*(?:auth|this\.auth|context)\.userId\b/u },
  { name: "storage path under the person's id", pattern: /`\$\{(?:auth|this\.auth|context)\.userId\}\//u },
  { name: "storage prefix under the person's id", pattern: /\$\{(?:auth\.)?userId\}\/(?:home|\$\{)/u },
  { name: "owner_id compared with the person", pattern: /\bowner_id\s*[!=]==\s*(?:auth|this\.auth)\.userId\b/u },
  { name: "ownerId compared with the person", pattern: /\.ownerId\s*[!=]==\s*(?:auth|this\.auth)\.userId\b/u },
  // An answer naming the person as the owner: the browser checks workspace data against the workspace.
  { name: "ownerId answered as the person", pattern: /\bownerId\s*:\s*(?:auth|this\.auth|context)\.userId\b/u },
];

/** Reviewed lines where an answer's ownerId really is the person (checked against the person in the browser). */
const personAnswers: Record<string, string> = {
  "src/app/api/standalone-checks/route.ts": "name checks are bound to the person (use-live-checks.ts)",
  "src/server/shared-account/runtime.ts": "a shared-lane delegation is signed for the person",
};

/** Reviewed places where owner_id really is the person: tables about a person (their profile). */
const personOwned = new Set(["src/server/data/account-profile.ts"]);

async function files(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) return entry.name === "node_modules" || entry.name.startsWith(".") ? [] : files(full);
      return /\.(?:ts|tsx|mts)$/u.test(entry.name) ? [full] : [];
    }),
  );
  return nested.flat();
}

describe("workspace owner scan", () => {
  it("finds no code in src that treats the person's id as the owner of workspace data", async () => {
    const findings: string[] = [];
    for (const file of await files(path.join(root, "src"))) {
      const relative = path.relative(root, file).split(path.sep).join("/");
      if (personOwned.has(relative)) continue;
      const lines = (await readFile(file, "utf8")).split("\n");
      lines.forEach((line, index) => {
        for (const { name, pattern } of patterns)
          if (pattern.test(line) && !(name === "ownerId answered as the person" && relative in personAnswers))
            findings.push(`${relative}:${index + 1} ${name}: ${line.trim()}`);
      });
    }
    expect(findings).toEqual([]);
  });

  it("would catch each shape it looks for", () => {
    const samples = [
      '.eq("owner_id", auth.userId)',
      "{ owner_id: auth.userId, project_id: projectId }",
      "const path = `${auth.userId}/${project}/${asset}`;",
      "const prefix = `${origin}/fluid-assets/${userId}/home/`;",
      "if (row.owner_id !== auth.userId) throw",
      "if (value.ownerId !== auth.userId) throw",
      "return privateJson({ ownerId: auth.userId.toLowerCase(), policy });",
    ];
    for (const sample of samples)
      expect(
        patterns.some(({ pattern }) => pattern.test(sample)),
        sample,
      ).toBe(true);
    expect(patterns.some(({ pattern }) => pattern.test('.eq("owner_id", auth.workspaceId)'))).toBe(false);
  });
});
