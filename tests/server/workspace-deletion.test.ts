import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import {
  deleteOwnedWorkspace,
  resumePendingWorkspaceDeletions,
  runWorkspaceDeletion,
  type WorkspaceDeletionStore,
} from "@/server/workspaces/deletion";

// Workspaces, part 3: deleting a workspace (src/server/workspaces/deletion.ts). In-memory stores; no database,
// Storage or Stripe.
const W = "3c3c3c3c-0000-4000-8000-00000000003c";
const OTHER = "4d4d4d4d-0000-4000-8000-00000000004d";

function memoryStore(files: string[], failures: Partial<Record<keyof WorkspaceDeletionStore, number>> = {}) {
  const state = { rows: 9, files: [...files], exists: true, calls: [] as string[], recorded: 0 };
  const fail = (step: keyof WorkspaceDeletionStore) => {
    if ((failures[step] ?? 0) > 0) {
      failures[step]! -= 1;
      throw new Error(`${step} failed`);
    }
  };
  const store: WorkspaceDeletionStore = {
    async beginWorkspace() {
      state.calls.push("begin");
      fail("beginWorkspace");
    },
    async purgeWorkspace() {
      state.calls.push("purge");
      fail("purgeWorkspace");
      const n = state.rows;
      state.rows = 0;
      return n;
    },
    async listFiles(owner) {
      state.calls.push("list");
      fail("listFiles");
      return state.files.filter((name) => name.startsWith(`${owner}/`)).slice(0, 500);
    },
    async removeFiles(paths) {
      state.calls.push("remove");
      fail("removeFiles");
      const before = state.files.length;
      state.files = state.files.filter((name) => !paths.includes(name));
      return before - state.files.length;
    },
    async recordFilesRemoved(_owner, count) {
      state.recorded += count;
    },
    async completeWorkspace() {
      state.calls.push("complete");
      fail("completeWorkspace");
      if (state.rows || state.files.length) throw new Error("not purged");
      state.exists = false;
    },
  };
  return { store, state };
}
const filesOf = (owner: string, count: number) =>
  Array.from({ length: count }, (_, index) => `${owner}/project/asset/${String(index).padStart(4, "0")}`);

describe("workspace deletion steps", () => {
  it("deletes the rows, then every file under the workspace, then the workspace", async () => {
    const { store, state } = memoryStore(filesOf(W, 640));
    expect(await runWorkspaceDeletion(W.toUpperCase(), store)).toEqual({ deletedRows: 9, deletedFiles: 640 });
    expect(state).toMatchObject({ rows: 0, files: [], exists: false, recorded: 640 });
    expect(state.calls[0]).toBe("begin");
    expect(state.calls.indexOf("purge")).toBeLessThan(state.calls.indexOf("remove"));
    expect(state.calls.at(-1)).toBe("complete");
  });

  it.each(["purgeWorkspace", "removeFiles", "completeWorkspace"] as const)(
    "finishes the same deletion when run again after an interruption at %s",
    async (step) => {
      const { store, state } = memoryStore(filesOf(W, 120), { [step]: 1 });
      await expect(runWorkspaceDeletion(W, store)).rejects.toThrow(`${step} failed`);
      expect(state.exists).toBe(true);
      await runWorkspaceDeletion(W, store);
      expect(state).toMatchObject({ rows: 0, files: [], exists: false });
    },
  );

  it("never removes a file outside the workspace, and stops when Storage removes nothing", async () => {
    const outside = memoryStore([]);
    outside.store.listFiles = async () => [`${OTHER}/project/asset/1`];
    await expect(runWorkspaceDeletion(W, outside.store)).rejects.toThrow("account_file_outside_prefix");
    expect(outside.state.exists).toBe(true);
    const stuck = memoryStore(filesOf(W, 2));
    stuck.store.removeFiles = async () => 0;
    await expect(runWorkspaceDeletion(W, stuck.store)).rejects.toThrow("account_files_not_removed");
    await expect(runWorkspaceDeletion("not-a-uuid", stuck.store)).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("resumes pending deletions one by one without stopping at a failure", async () => {
    const { store, state } = memoryStore([]);
    const begin = store.beginWorkspace;
    store.beginWorkspace = vi.fn(async (id: string) => {
      if (id === OTHER) throw new Error("other fails");
      return begin(id);
    });
    expect(await resumePendingWorkspaceDeletions(async () => [OTHER, W], store)).toEqual({ finished: 1, failed: 1 });
    expect(state.exists).toBe(false);
  });
});

describe("the owner deletes a workspace", () => {
  function fakes(requestError: unknown = null) {
    const calls: string[] = [];
    const client = {
      rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
        calls.push(`${name}:${String(args.p_workspace_id ?? args.p_run_id)}`);
        if (name === "request_workspace_deletion") return { data: requestError ? null : {}, error: requestError };
        return { data: {}, error: null };
      }),
      from: () => ({
        select: () => ({
          in: (column: string, values: string[]) => {
            calls.push(`runs:${column}:${values.join(",")}`);
            return {
              in: () => ({
                limit: async () => ({ data: [{ id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }], error: null }),
              }),
            };
          },
        }),
      }),
    };
    const files = filesOf(W, 3);
    const admin = {
      rpc: vi.fn(async (name: string, args: { p_workspace?: string; p_owner?: string }) => {
        calls.push(`${name}:${args.p_workspace ?? args.p_owner}`);
        if (name === "workspace_deletion_purge") return { data: { deletedRows: 4 }, error: null };
        if (name === "account_storage_objects") return { data: files.slice(), error: null };
        return { data: {}, error: null };
      }),
      storage: {
        from: () => ({
          remove: vi.fn(async (paths: string[]) => {
            files.splice(0, files.length, ...files.filter((path) => !paths.includes(path)));
            return { data: paths.map((name) => ({ name })), error: null };
          }),
        }),
      },
    };
    const cancelBilling = vi.fn(async (_admin: unknown, owner: string) => {
      calls.push(`cancelBilling:${owner}`);
      return 1;
    });
    return { client, admin, cancelBilling, calls };
  }

  it("asks the database as the person first, then stops runs, cancels the plan and deletes with the server key", async () => {
    const f = fakes();
    await deleteOwnedWorkspace(f.client as never, W, f.admin as never, f.cancelBilling);
    expect(f.calls[0]).toBe(`request_workspace_deletion:${W}`);
    expect(f.calls).toContain(`runs:owner_id:${W}`);
    expect(f.calls).toContain("cancel_generation:cccccccc-cccc-4ccc-8ccc-cccccccccccc");
    expect(f.calls.indexOf(`cancelBilling:${W}`)).toBeLessThan(f.calls.indexOf(`workspace_deletion_purge:${W}`));
    expect(f.calls.at(-1)).toBe(`workspace_deletion_complete:${W}`);
  });

  it("does nothing more when the database refuses, and reports an unfinished deletion without detail", async () => {
    for (const [error, code] of [
      [{ code: "55000", message: "first_workspace" }, "first_workspace"],
      [{ code: "P0002", message: "not_found" }, "not_found"],
    ] as const) {
      const f = fakes(error);
      await expect(deleteOwnedWorkspace(f.client as never, W, f.admin as never, f.cancelBilling)).rejects.toMatchObject(
        {
          code,
        },
      );
      expect(f.calls).toEqual([`request_workspace_deletion:${W}`]);
    }
    const f = fakes();
    f.admin.rpc.mockImplementationOnce((async () => ({
      data: null,
      error: { code: "PRIVATE", message: "secret" },
    })) as unknown as Parameters<typeof f.admin.rpc.mockImplementationOnce>[0]);
    await expect(deleteOwnedWorkspace(f.client as never, W, f.admin as never, f.cancelBilling)).rejects.toMatchObject({
      code: "workspace_deletion_incomplete",
    });
  });
});
