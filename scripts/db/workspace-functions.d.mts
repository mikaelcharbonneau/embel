// Types for scripts/db/workspace-functions.mjs (the reviewed workspace decisions), used by tests.
export type Edit = { from: string; to: string; count: number; only: "old" | "new" | null };
export type Decision = {
  mode: "person" | "manual" | "project" | "asset" | "job" | "run" | "workspace" | "edit";
  edits: Edit[];
  param?: string;
  keep?: string | null;
  generic?: boolean;
  where?: string;
};
export declare const functionDecisions: Readonly<Record<string, Decision>>;
export declare const helperFunctions: readonly string[];
export declare const workspaceTables: readonly string[];
export declare const personTables: Readonly<Record<string, string>>;
export declare const personPolicies: Readonly<Record<string, string>>;
