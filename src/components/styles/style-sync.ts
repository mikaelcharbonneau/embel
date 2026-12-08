"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AccountRequestError } from "@/components/workspace/account-api";
import type { SaveStyleChangesRequest } from "@/domain/custom-style-saving";
import {
  STYLE_NAME_MAX_LENGTH,
  STYLE_PROMPT_MAX_LENGTH,
  STYLE_RULE_MAX_LENGTH,
  type CustomStyle,
  type CustomStyleDetail,
  type StylePaletteColour,
  type StyleRule,
} from "@/domain/custom-styles";
import { writeStylePrompt } from "./sample-style";
import { addLibraryItem, addStockItem, addUploadItem, createStyle, saveStyleChanges } from "./style-api";
import type { BoardImage, StudioState } from "./studio-state";

/**
 * Saving as you go (docs/custom-styles.md): the screen's state is compared with the last answer from the server, and
 * the difference goes out one request at a time. The style is created when its first image lands; each new image goes
 * through its own route (stock, Library or upload); moves, notes, removals and the rule sheet go together in one
 * PATCH that names the revision it was made from.
 */

export type SyncOperation =
  { kind: "create" } | { kind: "add"; image: BoardImage } | { kind: "patch"; body: SaveStyleChangesRequest };

const clampInt = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));
export const placementOf = (image: Pick<BoardImage, "x" | "y" | "w" | "z">) => ({
  x: clampInt(image.x, -10_000, 10_000),
  y: clampInt(image.y, -10_000, 10_000),
  w: clampInt(image.w, 48, 2_000),
  z: clampInt(image.z, 0, Number.MAX_SAFE_INTEGER),
});

/** Rules as they can be saved: empty ones (being typed) are left out until they have words. */
export function savableRules(rules: readonly StyleRule[]): StyleRule[] {
  return rules
    .map((rule) => ({ ...rule, text: rule.text.trim().slice(0, STYLE_RULE_MAX_LENGTH) }))
    .filter((rule) => rule.text.length > 0);
}

const rulesKey = (rules: readonly StyleRule[]) =>
  JSON.stringify(rules.map((rule) => [rule.id, rule.heading, rule.level, rule.text, rule.inferred]));
const paletteKey = (palette: readonly StylePaletteColour[]) =>
  JSON.stringify(palette.map((colour) => [colour.hex.toLowerCase(), colour.name]));

function styleChanges(local: StudioState, saved: CustomStyle): SaveStyleChangesRequest["style"] | null {
  const changes: NonNullable<SaveStyleChangesRequest["style"]> = {};
  if ((local.boardNote ?? null) !== saved.boardNote) changes.boardNote = local.boardNote;
  if (local.status !== saved.status) changes.status = local.status;
  if (local.built) {
    const name = local.name.trim().slice(0, STYLE_NAME_MAX_LENGTH) || "Untitled style";
    if (name !== saved.name) changes.name = name;
    if (paletteKey(local.palette) !== paletteKey(saved.palette)) changes.palette = local.palette;
    const rules = savableRules(local.rules);
    if (rulesKey(rules) !== rulesKey(saved.rules)) changes.rules = rules;
    const prompt = writeStylePrompt(name, rules).trim().slice(0, STYLE_PROMPT_MAX_LENGTH) || null;
    if (prompt !== saved.stylePrompt) changes.stylePrompt = prompt;
  }
  return Object.keys(changes).length ? changes : null;
}

/** The next request that brings the server up to the screen, or null when nothing differs. */
export function nextStyleOperation(
  local: StudioState,
  server: CustomStyleDetail | null,
  skip: ReadonlySet<string> = new Set(),
): SyncOperation | null {
  if (!server) return local.board.some((image) => !skip.has(image.id)) ? { kind: "create" } : null;
  const saved = new Map(server.board.map((item) => [item.id, item]));
  const fresh = local.board.find((image) => !saved.has(image.id) && !skip.has(image.id));
  if (fresh) return { kind: "add", image: fresh };
  const onBoard = new Set(local.board.map((image) => image.id));
  const removeItemIds = server.board.filter((item) => !onBoard.has(item.id)).map((item) => item.id);
  const upsertItems = local.board.flatMap((image) => {
    const item = saved.get(image.id);
    if (!item) return [];
    const place = placementOf(image);
    const note = image.note?.trim() || null;
    const change: NonNullable<SaveStyleChangesRequest["upsertItems"]>[number] = { id: image.id };
    for (const key of ["x", "y", "w", "z"] as const) if (place[key] !== item[key]) change[key] = place[key];
    if (note !== item.note) change.note = note;
    return Object.keys(change).length > 1 ? [change] : [];
  });
  const style = styleChanges(local, server.style);
  if (!removeItemIds.length && !upsertItems.length && !style) return null;
  return {
    kind: "patch",
    body: {
      expectedRevision: server.style.revision,
      ...(style ? { style } : {}),
      ...(upsertItems.length ? { upsertItems } : {}),
      ...(removeItemIds.length ? { removeItemIds } : {}),
    },
  };
}

export type SyncStatus = "off" | "idle" | "saving" | "failed" | "conflict" | "signed_out";

/** Why an image could not be added; the screen takes it off the board and says so. */
export type RejectedImage = { image: BoardImage; reason: "full" | "unreadable" };

/** Waits this long after the last change, so a drag sends one save rather than many. */
const SAVE_DELAY_MS = 600;

export function useStyleSync({
  enabled,
  styleId,
  state,
  initial,
  files,
  onRejected,
}: {
  enabled: boolean;
  styleId: string;
  state: StudioState;
  /** The style as loaded, when an existing one was opened. */
  initial: CustomStyleDetail | null;
  /** The chosen files behind uploaded images, by board image key. */
  files: { readonly current: ReadonlyMap<string, File> };
  onRejected: (rejected: RejectedImage) => void;
}) {
  const [status, setStatus] = useState<SyncStatus>(enabled ? "idle" : "off");
  const server = useRef<CustomStyleDetail | null>(initial);
  const latest = useRef(state);
  const skip = useRef(new Set<string>());
  const running = useRef(false);
  const stopped = useRef<SyncStatus | null>(null);
  const timer = useRef<number | null>(null);
  const controller = useRef<AbortController | null>(null);
  const waiters = useRef<((saved: boolean) => void)[]>([]);
  const rejected = useRef(onRejected);
  useEffect(() => {
    latest.current = state;
    rejected.current = onRejected;
  });

  const settle = useCallback((saved: boolean) => {
    for (const resolve of waiters.current.splice(0)) resolve(saved);
  }, []);

  const run = useCallback(async () => {
    if (!enabled || running.current || stopped.current) return;
    // Typing in the composer or switching steps changes nothing the server keeps: no request, no "Saving…".
    if (!nextStyleOperation(latest.current, server.current, skip.current)) {
      settle(true);
      return;
    }
    running.current = true;
    setStatus("saving");
    try {
      for (;;) {
        const operation = nextStyleOperation(latest.current, server.current, skip.current);
        if (!operation) break;
        const abort = new AbortController();
        controller.current = abort;
        try {
          server.current = await perform(operation, styleId, files.current, abort.signal);
        } catch (error) {
          if (abort.signal.aborted) throw error;
          const status = error instanceof AccountRequestError ? error.status : 0;
          if (operation.kind === "add" && (status === 400 || status === 404 || status === 413 || status === 422)) {
            skip.current.add(operation.image.id);
            rejected.current({ image: operation.image, reason: "unreadable" });
            continue;
          }
          if (operation.kind === "add" && error instanceof AccountRequestError && error.code === "style_full") {
            skip.current.add(operation.image.id);
            rejected.current({ image: operation.image, reason: "full" });
            continue;
          }
          throw error;
        }
      }
      setStatus("idle");
      settle(true);
    } catch (error) {
      if (controller.current?.signal.aborted) return;
      const code = error instanceof AccountRequestError ? error.code : undefined;
      const httpStatus = error instanceof AccountRequestError ? error.status : 0;
      const next: SyncStatus = code === "style_changed" ? "conflict" : httpStatus === 401 ? "signed_out" : "failed";
      stopped.current = next;
      setStatus(next);
      settle(false);
    } finally {
      running.current = false;
      controller.current = null;
    }
  }, [enabled, files, settle, styleId]);

  // Every change waits briefly, then saves; a change made meanwhile is picked up by the same run.
  useEffect(() => {
    if (!enabled || stopped.current) return;
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void run(), SAVE_DELAY_MS);
  }, [enabled, run, state]);

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );

  /** Sends what is left now; true once the server has everything the screen shows. */
  const flush = useCallback((): Promise<boolean> => {
    if (!enabled) return Promise.resolve(false);
    if (stopped.current) return Promise.resolve(false);
    if (timer.current) window.clearTimeout(timer.current);
    if (!running.current && !nextStyleOperation(latest.current, server.current, skip.current))
      return Promise.resolve(true);
    const done = new Promise<boolean>((resolve) => waiters.current.push(resolve));
    void run();
    return done;
  }, [enabled, run]);

  /** After a failure: try the same changes again. */
  const retry = useCallback(() => {
    if (stopped.current !== "failed") return;
    stopped.current = null;
    void run();
  }, [run]);

  return {
    status,
    flush,
    retry,
    /** Whether the server has the style at all (it is created with the first image). */
    created: () => server.current !== null,
  };
}

async function perform(
  operation: SyncOperation,
  styleId: string,
  files: ReadonlyMap<string, File>,
  signal: AbortSignal,
): Promise<CustomStyleDetail> {
  if (operation.kind === "create") return createStyle(styleId, signal);
  if (operation.kind === "patch") return saveStyleChanges(styleId, operation.body, signal);
  const { image } = operation;
  const place = { id: image.id, ...placementOf(image) };
  if (image.origin === "stock") {
    if (!image.stock?.token) throw new AccountRequestError(422);
    return addStockItem(styleId, { ...place, token: image.stock.token }, signal);
  }
  if (image.origin === "library") {
    if (!image.assetVersionId) throw new AccountRequestError(422);
    return addLibraryItem(styleId, { ...place, assetVersionId: image.assetVersionId }, signal);
  }
  const file = files.get(image.key);
  if (!file) throw new AccountRequestError(422);
  return addUploadItem(styleId, place, file, signal);
}
