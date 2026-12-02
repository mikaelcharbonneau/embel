import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { randomUUID } from "node:crypto";
import type { BrandMove } from "@/domain/brand-move";
import type { AuthenticatedContext } from "@/server/auth/context";
import { admitGeneration } from "@/server/engine/runs";
import { runAccountCleanup } from "@/server/account/maintenance";
import { runBrandMove, type BrandMoveStep, type BrandMoveStore, type FileCopy } from "@/server/workspaces/brand-move";

// The server half of moving a brand (src/server/workspaces/brand-move.ts) against an in-memory store that behaves like
// the database functions and the Storage API: every step can fail once, and running the move again finishes it with
// every file in the right place.

type Step = keyof BrandMoveStore;

function world(options: { files?: number; homeFiles?: number; rekeyOutcome?: "moved" | "cancelling" } = {}) {
  const source = randomUUID(),
    target = randomUUID(),
    project = randomUUID();
  const objects = new Set<string>();
  const brandFiles: string[] = [];
  for (let index = 0; index < (options.files ?? 3); index++) {
    const path = `${source}/${project}/${randomUUID()}/${randomUUID()}`;
    brandFiles.push(path);
    objects.add(path);
  }
  for (let index = 0; index < (options.homeFiles ?? 1); index++) {
    const path = `${source}/home/${randomUUID()}/${randomUUID()}`;
    brandFiles.push(path);
    objects.add(path);
  }
  // Files that are not the brand's: another brand's, an unattached Home file.
  const others = [`${source}/${randomUUID()}/${randomUUID()}/${randomUUID()}`, `${source}/home/${randomUUID()}/x`];
  for (const other of others) objects.add(other);

  const move: BrandMove = {
    id: randomUUID(),
    projectId: project,
    sourceWorkspaceId: source,
    targetWorkspaceId: target,
    sourceWorkspaceName: "Old",
    targetWorkspaceName: "New",
    state: "copying",
    reason: null,
    filesCopied: 0,
    filesRemoved: 0,
    requestedAt: new Date().toISOString(),
    movedAt: null,
    finishedAt: null,
  };
  const relocated = (path: string, to: string) => `${to}${path.slice(36)}`;
  const brandUnder = (workspace: string) =>
    [...objects].filter((path) => brandFiles.some((file) => relocated(file, workspace) === path)).sort();
  const failures = new Map<Step, number>();
  const calls: Step[] = [];
  let rekeyed = false;

  const fail = (step: Step) => {
    calls.push(step);
    const left = failures.get(step) ?? 0;
    if (left > 0) {
      failures.set(step, left - 1);
      throw Object.assign(new Error(`injected ${step}`), { code: "injected" });
    }
  };
  const snapshot = (): BrandMoveStep => ({ ...move });

  const store: BrandMoveStore = {
    async status() {
      fail("status");
      return snapshot();
    },
    async pendingCopies() {
      fail("pendingCopies");
      if (move.state !== "copying" && move.state !== "moved") return [];
      return brandUnder(source)
        .filter((path) => !objects.has(relocated(path, target)))
        .slice(0, 2)
        .map((path) => ({ source: path, target: relocated(path, target) }));
    },
    async copyFile(file: FileCopy) {
      fail("copyFile");
      if (!objects.has(file.source)) throw new Error("missing source");
      objects.add(file.target);
    },
    async recordCopies(_id, count) {
      fail("recordCopies");
      move.filesCopied += count;
    },
    async rekey() {
      fail("rekey");
      if (move.state !== "copying") return snapshot();
      if (brandUnder(source).some((path) => !objects.has(relocated(path, target))))
        return { ...snapshot(), filesPending: true };
      if (options.rekeyOutcome === "cancelling") {
        move.state = "cancelling";
        move.reason = "brand_busy";
        return snapshot();
      }
      rekeyed = true;
      move.state = "moved";
      move.movedAt = new Date().toISOString();
      return snapshot();
    },
    async pendingRemovals() {
      fail("pendingRemovals");
      if (move.state === "moved")
        return brandUnder(source)
          .filter((path) => objects.has(relocated(path, target)))
          .slice(0, 2);
      if (move.state === "cancelling") return brandUnder(target).slice(0, 2);
      return [];
    },
    async removeFiles(paths) {
      fail("removeFiles");
      let removed = 0;
      for (const path of paths) if (objects.delete(path)) removed += 1;
      return removed;
    },
    async recordRemovals(_id, count) {
      fail("recordRemovals");
      move.filesRemoved += count;
    },
    async finish() {
      fail("finish");
      if (move.state === "moved" && !brandUnder(source).length) {
        move.state = "completed";
        move.finishedAt = new Date().toISOString();
      } else if (move.state === "cancelling" && !brandUnder(target).length) {
        move.state = "cancelled";
        move.finishedAt = new Date().toISOString();
      }
      return snapshot();
    },
  };
  return {
    store,
    move,
    objects,
    brandFiles,
    others,
    source,
    target,
    failures,
    calls,
    isRekeyed: () => rekeyed,
    relocated,
  };
}

describe("running a brand move", () => {
  let w: ReturnType<typeof world>;
  beforeEach(() => {
    w = world({ files: 5, homeFiles: 2 });
  });

  it("copies every file of the brand, re-keys, deletes the old files and finishes", async () => {
    const result = await runBrandMove(w.move.id, w.store);
    expect(result.state).toBe("completed");
    for (const file of w.brandFiles) {
      expect(w.objects.has(file)).toBe(false);
      expect(w.objects.has(w.relocated(file, w.target))).toBe(true);
    }
    for (const other of w.others) expect(w.objects.has(other)).toBe(true);
    expect(w.move.filesCopied).toBe(7);
    expect(w.move.filesRemoved).toBe(7);
    // Nothing old is deleted before the re-key.
    const firstRemoval = w.calls.indexOf("removeFiles");
    expect(firstRemoval).toBeGreaterThan(w.calls.indexOf("rekey"));
  });

  const steps: Step[] = [
    "status",
    "pendingCopies",
    "copyFile",
    "recordCopies",
    "rekey",
    "pendingRemovals",
    "removeFiles",
    "recordRemovals",
    "finish",
  ];
  it.each(steps)("resumes after a failure at %s, without losing a file", async (step) => {
    w.failures.set(step, 1);
    await expect(runBrandMove(w.move.id, w.store)).rejects.toThrow(`injected ${step}`);
    // Until the re-key the brand is whole in its old workspace.
    if (!w.isRekeyed()) for (const file of w.brandFiles) expect(w.objects.has(file)).toBe(true);
    // Whatever stopped, every file exists in at least one place.
    for (const file of w.brandFiles)
      expect(w.objects.has(file) || w.objects.has(w.relocated(file, w.target)), file).toBe(true);
    const result = await runBrandMove(w.move.id, w.store);
    expect(result.state).toBe("completed");
    for (const file of w.brandFiles) expect(w.objects.has(w.relocated(file, w.target))).toBe(true);
    for (const file of w.brandFiles) expect(w.objects.has(file)).toBe(false);
  });

  it("retries a re-key refused because the brand changed meanwhile", async () => {
    let refusals = 2;
    const rekey = w.store.rekey;
    w.store.rekey = async (id) => {
      if (refusals-- > 0) throw Object.assign(new Error("brand_changed"), { code: "40001" });
      return rekey(id);
    };
    expect((await runBrandMove(w.move.id, w.store)).state).toBe("completed");
  });

  it("copies files that appeared after the first copy before re-keying", async () => {
    const rekey = w.store.rekey;
    let late = true;
    w.store.rekey = async (id) => {
      if (late) {
        late = false;
        const path = `${w.source}/${w.move.projectId}/${randomUUID()}/${randomUUID()}`;
        w.brandFiles.push(path);
        w.objects.add(path);
      }
      return rekey(id);
    };
    expect((await runBrandMove(w.move.id, w.store)).state).toBe("completed");
    for (const file of w.brandFiles) expect(w.objects.has(w.relocated(file, w.target))).toBe(true);
  });

  it("deletes only its copies when the move is cancelled at the re-key", async () => {
    const cancelled = world({ files: 3, rekeyOutcome: "cancelling" });
    const result = await runBrandMove(cancelled.move.id, cancelled.store);
    expect(result).toMatchObject({ state: "cancelled", reason: "brand_busy" });
    for (const file of cancelled.brandFiles) {
      expect(cancelled.objects.has(file)).toBe(true);
      expect(cancelled.objects.has(cancelled.relocated(file, cancelled.target))).toBe(false);
    }
  });

  it("refuses a listed path outside the brand before Storage is called", async () => {
    w.store.pendingCopies = async () => [{ source: `${w.source}/${randomUUID()}/x/y`, target: `${w.target}/x` }];
    const copy = vi.spyOn(w.store, "copyFile");
    await expect(runBrandMove(w.move.id, w.store)).rejects.toThrow("brand_move_path_refused");
    expect(copy).not.toHaveBeenCalled();

    const other = world();
    other.move.state = "moved";
    other.store.pendingRemovals = async () => [`${other.target}/${other.move.projectId}/a/b`];
    const remove = vi.spyOn(other.store, "removeFiles");
    other.store.pendingCopies = async () => [];
    await expect(runBrandMove(other.move.id, other.store)).rejects.toThrow("brand_move_path_refused");
    expect(remove).not.toHaveBeenCalled();
  });

  it("stops instead of looping when Storage keeps reporting copies that never appear", async () => {
    w.store.copyFile = async () => undefined;
    await expect(runBrandMove(w.move.id, w.store)).rejects.toThrow("brand_move_files_not_copied");
    expect(w.isRekeyed()).toBe(false);
  });

  it("refuses an id that is not a move id", async () => {
    await expect(runBrandMove("not-an-id", w.store)).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("a step started while the brand's files are being copied", () => {
  it("is refused with its own answer, not as an unavailable step", async () => {
    const auth = {
      client: { rpc: async () => ({ data: null, error: { message: "brand_moving", code: "55000" } }) },
    } as unknown as AuthenticatedContext;
    const refusal = await admitGeneration(auth, randomUUID(), {
      kind: "naming.generate",
      idempotencyKey: "brand-moving-0001",
    }).catch((error: unknown) => error);
    expect(refusal).toMatchObject({ code: "brand_moving", status: 409 });
  });
});

describe("the daily clean-up", () => {
  it("finishes moves left unfinished, one failure not stopping the others, before deleting anything", async () => {
    const done = world().move;
    Object.assign(done, { state: "completed", movedAt: done.requestedAt, finishedAt: done.requestedAt });
    const broken = randomUUID();
    const calls: string[] = [];
    const admin = {
      rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
        calls.push(name);
        if (name === "brand_moves_pending") return { data: [{ move_id: broken }, { move_id: done.id }], error: null };
        if (name === "brand_move_status")
          return args.p_move === done.id
            ? { data: done, error: null }
            : { data: null, error: { code: "XX000", message: "injected" } };
        return { data: [], error: null };
      }),
      storage: { from: () => ({ remove: async () => ({ data: [], error: null }) }) },
    };
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const result = await runAccountCleanup(admin as never);
    expect(result).toMatchObject({ resumedBrandMoves: 1, failedBrandMoves: 1 });
    expect(admin.rpc).toHaveBeenCalledWith("brand_moves_pending", { p_min_age: "15 minutes", p_limit: 20 });
    // Moves first: a move from a workspace being deleted ends (or is cancelled) before that workspace's data goes.
    expect(calls.indexOf("brand_moves_pending")).toBeLessThan(calls.indexOf("workspace_deletions_pending"));
    expect(calls.indexOf("brand_moves_pending")).toBeLessThan(calls.indexOf("account_deletions_pending"));
    error.mockRestore();
  });

  it("still finishes deletions when the unfinished moves cannot be listed", async () => {
    const calls: string[] = [];
    const admin = {
      rpc: vi.fn(async (name: string) => {
        calls.push(name);
        if (name === "brand_moves_pending") return { data: null, error: { code: "42883", message: "missing" } };
        return { data: [], error: null };
      }),
      storage: { from: () => ({ remove: async () => ({ data: [], error: null }) }) },
    };
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await runAccountCleanup(admin as never)).toMatchObject({ resumedBrandMoves: 0, failedBrandMoves: 1 });
    expect(calls).toEqual(expect.arrayContaining(["workspace_deletions_pending", "account_deletions_pending"]));
    error.mockRestore();
  });
});
