import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseExportSource } from "@/server/account/export";

// "Download my data" covers the person's own records and the workspaces they own, not those they only belong to
// (owner decision, December 1; docs/workspaces.md part 6). A first workspace with the account's id that was handed to
// someone else is one they only belong to.
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OWNED = "11111111-1111-4111-8111-111111111111";
const JOINED = "22222222-2222-4222-8222-222222222222";

function person(workspaces: { id: string; role: "owner" | "member" }[]) {
  const reads: { table: string; owners: string[] }[] = [];
  const client = {
    rpc: vi.fn(async (name: string) => {
      if (name === "list_my_workspaces") return { data: workspaces, error: null };
      if (name === "account_export_person_tables") return { data: ["account_profiles"], error: null };
      return { data: null, error: { code: "PGRST202" } };
    }),
    from: (table: string) => {
      const query = {
        select: () => query,
        in: (_column: string, owners: string[]) => {
          reads.push({ table, owners });
          return query;
        },
        order: () => query,
        range: async () => ({ data: [], error: null }),
      };
      return query;
    },
  };
  const listed: string[] = [];
  const admin = {
    rpc: vi.fn(async (_name: string, args: { p_owner: string }) => {
      listed.push(args.p_owner);
      return { data: [], error: null };
    }),
  };
  const source = supabaseExportSource(
    { client: client as unknown as SupabaseClient, userId: A },
    admin as unknown as SupabaseClient,
  );
  return { source, reads, listed };
}

describe("what Download my data reads", () => {
  it("reads the person's records for the person and workspace data for the workspaces they own only", async () => {
    const { source, reads } = person([
      { id: OWNED, role: "owner" },
      { id: JOINED, role: "member" },
    ]);
    await source.rows({ table: "account_profiles", keyColumns: ["owner_id"] }, 0, 100);
    await source.rows({ table: "projects", keyColumns: ["id"] }, 0, 100);
    expect(reads).toEqual([
      { table: "account_profiles", owners: [A] },
      { table: "projects", owners: [OWNED] },
    ]);
    expect(await source.owners!()).toEqual([OWNED]);
  });

  it("leaves out a first workspace with the account's id once it belongs to someone else, files included", async () => {
    const { source, reads, listed } = person([{ id: A, role: "member" }]);
    expect(await source.rows({ table: "projects", keyColumns: ["id"] }, 0, 100)).toEqual([]);
    expect(reads).toEqual([]);
    expect(await source.owners!()).toEqual([]);
    await expect(source.listFiles(null, A)).rejects.toThrow("account_export_file_outside_prefix");
    await expect(source.downloadFile(`${A}/project/asset/version`)).rejects.toThrow(
      "account_export_file_outside_prefix",
    );
    expect(listed).toEqual([]);
  });

  it("still includes that first workspace while the person owns it", async () => {
    const { source, reads } = person([{ id: A, role: "owner" }]);
    await source.rows({ table: "projects", keyColumns: ["id"] }, 0, 100);
    expect(reads).toEqual([{ table: "projects", owners: [A] }]);
    expect(await source.owners!()).toEqual([A]);
  });
});
