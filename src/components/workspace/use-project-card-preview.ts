"use client";

import { useEffect, useState } from "react";
import { watchVisibility } from "@/components/ui/watch-visibility";
import { createAccountIdentityClient } from "@/components/identity/account-identity-client";
import { createAccountLogoClient } from "@/components/identity/account-logo-client";
import { useAccountSession, type VerifiedAccount } from "./account-session";
import { accountProjectResponseSchema } from "@/domain/project-api";
import { contextDisplayName } from "@/domain/projects";
import { accountRequest, AccountRequestError } from "./account-api";
import { readProjectCardPreview } from "./project-card-preview";
import { nextProjectAction, readProjectVisualState, type ProjectAction } from "./project-continuation";

// A collection may contain fifty cards. Lazy visibility and a shared bound keep
// private metadata/image reads from flooding the account connection pool.
let activeReads = 0;
const waiters = new Set<() => void>();
async function withPreviewSlot(signal: AbortSignal, read: () => Promise<void>) {
  while (activeReads >= 3 && !signal.aborted)
    await new Promise<void>((resolve) => {
      const wake = () => {
        waiters.delete(wake);
        signal.removeEventListener("abort", wake);
        resolve();
      };
      waiters.add(wake);
      signal.addEventListener("abort", wake, { once: true });
    });
  if (signal.aborted) return;
  activeReads++;
  try {
    await read();
  } finally {
    activeReads--;
    [...waiters].forEach((wake) => wake());
  }
}

/** The first words of a brief, on one line: enough for the card's few lines, never the whole brief. */
export function ideaExcerpt(description: string | null | undefined) {
  const text = (description ?? "").replace(/\s+/gu, " ").trim();
  if (!text) return null;
  if (text.length <= 240) return text;
  const cut = text.slice(0, 240);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 200)).trimEnd()}…`;
}

/** `settled` marks the end of this card's reads, including a failed or timed-out read. */
type PreviewState = {
  identity: string;
  name: string | null;
  /** The project's visible name from its saved revision (Rename, else the chosen brand name). */
  displayName: string | null;
  /** The opening of the idea the person described, which tells unnamed brands apart. */
  idea: string | null;
  url: string | null;
  action: ProjectAction | null;
  status: "loading" | "ready" | "unavailable";
  settled: boolean;
};

export function useProjectCardPreview(
  account: VerifiedAccount,
  projectId: string,
  revision: number,
  enabled: boolean,
  artwork = true,
) {
  const { session, isCurrent, expire, viewCache } = useAccountSession();
  // The element the card actually rendered. A callback ref held in state, so watching always follows the
  // committed element (skeleton, full card or none), whichever render put it there.
  const [element, target] = useState<HTMLElement | null>(null);
  const [visible, setVisible] = useState(false);
  const { userId, workspaceId, generation } = account;
  const identity = `${userId}:${workspaceId}:${generation}:${projectId}:${revision}`;
  const cacheKey = `card:${artwork ? "artwork" : "plain"}:${projectId}:${revision}`;
  // A card this tab already read for this owner and session shows what it showed, and refreshes quietly (D-073).
  const [state, setState] = useState<PreviewState | null>(() => {
    const kept = enabled ? viewCache?.get<PreviewState>(account, cacheKey) : undefined;
    return kept?.identity === identity ? kept : null;
  });
  const current =
    session.status === "ready" && session.userId === userId && session.generation === generation && isCurrent(account);
  // Clear during render, before effects release the old URL. A later return to
  // the same account must never resurrect that released private object URL.
  if (state && (!current || !enabled || state.identity !== identity)) setState(null);

  useEffect(() => {
    // Without visibility observation the honest placeholder stays; do not eagerly fetch fifty private projects.
    if (!enabled || !current || !element || visible) return;
    return watchVisibility(element, () => setVisible(true), 160);
  }, [current, element, enabled, visible]);

  useEffect(() => {
    if (!enabled || !visible || !current) return;
    const captured: VerifiedAccount = { status: "ready", userId, workspaceId, generation };
    const controller = new AbortController();
    const clients = {
      logo: artwork ? createAccountLogoClient(captured, projectId, isCurrent, expire) : null,
      identity: artwork ? createAccountIdentityClient(captured, projectId, isCurrent, expire) : null,
    };
    let active = true;
    const initial: PreviewState = {
      identity,
      name: null,
      displayName: null,
      idea: null,
      action: null,
      url: null,
      status: "loading",
      settled: false,
    };
    const kept = viewCache?.get<PreviewState>(captured, cacheKey);
    // What this read has established so far, starting from what the card already shows.
    let snapshot: PreviewState = kept?.identity === identity ? kept : initial;
    let loadingArtwork = snapshot.status === "loading";
    let preview: { url: string; release(): void } | null = null;
    const live = () => active && !controller.signal.aborted && isCurrent(captured);
    function publish(changes: Partial<PreviewState>) {
      if (!live()) return;
      if (changes.status) loadingArtwork = changes.status === "loading";
      snapshot = { ...snapshot, ...changes };
      setState((previous) => ({ ...(previous?.identity === identity ? previous : initial), ...changes }));
    }
    /** Keep the finished read for a later visit; the kept entry now owns the preview URL. */
    function keep() {
      if (!live() || !viewCache) return;
      if (preview) {
        const owned = preview;
        preview = null;
        viewCache.set(captured, cacheKey, snapshot, () => owned.release());
      } else if (!snapshot.url) viewCache.set(captured, cacheKey, snapshot);
    }
    function handleError(error: unknown) {
      if (error instanceof AccountRequestError && error.status === 401 && live()) expire(captured);
    }
    void withPreviewSlot(controller.signal, async () => {
      const deadline = setTimeout(() => {
        publish(loadingArtwork ? { status: "unavailable", settled: true } : { settled: true });
        controller.abort();
      }, 15_000);
      try {
        const { project } = await accountRequest(`/api/projects/${projectId}`, accountProjectResponseSchema, {
          signal: controller.signal,
          expectedOwnerId: userId,
        });
        if (!live()) return;
        if (project.id !== projectId || project.owner_id !== workspaceId || project.current_revision !== revision)
          throw new AccountRequestError(409);
        publish({ displayName: contextDisplayName(project.context), idea: ideaExcerpt(project.context.description) });
        const progress = await readProjectVisualState(project, clients.logo, controller.signal);
        if (!live()) return;
        // A broken thumbnail must not hide the next step, and a slow progress
        // check must not prevent the verified logo from being displayed.
        const [action, artworkResult] = await Promise.allSettled([
          nextProjectAction(project, clients, progress, controller.signal).then((action) => publish({ action })),
          (async () => {
            if (!clients.logo || !progress) {
              publish({ status: "ready", url: null });
              return;
            }
            const value = await readProjectCardPreview({
              client: clients.logo,
              ownerId: workspaceId,
              projectId,
              signal: controller.signal,
              progress,
            });
            if (!value || !live()) {
              publish({ status: "unavailable", url: null });
              return;
            }
            preview = value.receipt ? await clients.logo.previewAsset(value.receipt, controller.signal) : null;
            if (!live()) {
              preview?.release();
              preview = null;
              return;
            }
            publish({
              name: value.name,
              url: preview?.url ?? null,
              status: value.receipt && !preview ? "unavailable" : "ready",
            });
          })(),
        ]);
        if (action.status === "rejected") handleError(action.reason);
        if (artworkResult.status === "rejected") {
          handleError(artworkResult.reason);
          publish({ status: "unavailable", url: null });
        }
        publish({ settled: true });
        keep();
      } catch (error) {
        handleError(error);
        publish({ status: "unavailable", settled: true });
        // A card that could not be read shows the same on return, while its next read runs.
        keep();
      } finally {
        clearTimeout(deadline);
      }
    });
    return () => {
      active = false;
      controller.abort();
      preview?.release();
      clients.logo?.dispose();
      clients.identity?.dispose();
    };
  }, [
    artwork,
    cacheKey,
    current,
    enabled,
    expire,
    generation,
    identity,
    isCurrent,
    projectId,
    revision,
    userId,
    viewCache,
    visible,
    workspaceId,
  ]);

  function rejectImage(url: string) {
    if (viewCache?.get<PreviewState>(account, cacheKey)?.url === url) viewCache.delete(account, cacheKey);
    setState((previous) =>
      previous?.identity === identity && previous.url === url
        ? { ...previous, url: null, status: "unavailable" }
        : previous,
    );
  }
  /** After Rename saved `nextRevision`: the card keeps what it shows under that revision, with the new name, so it
   * neither falls back to its placeholder nor drops its options menu; its quiet read then confirms the revision.
   * A picture kept for this tab moves with its entry; one still owned by a running read is not carried over. */
  function renamed(name: string, nextRevision: number) {
    if (!current || !enabled || nextRevision <= revision) return;
    const nextIdentity = `${userId}:${workspaceId}:${generation}:${projectId}:${nextRevision}`;
    const nextKey = `card:${artwork ? "artwork" : "plain"}:${projectId}:${nextRevision}`;
    const change = (value: PreviewState): PreviewState => ({ ...value, identity: nextIdentity, displayName: name });
    const kept = viewCache?.get<PreviewState>(account, cacheKey);
    const moved =
      kept?.identity === identity ? viewCache?.move<PreviewState>(account, cacheKey, nextKey, change) : null;
    setState((previous) =>
      moved
        ? moved
        : previous?.identity === identity
          ? {
              ...change(previous),
              url: null,
              status: previous.url ? "loading" : previous.status,
              settled: !previous.url && previous.settled,
            }
          : previous,
    );
  }
  // Without visibility observation no read starts, so callers show the saved
  // listing instead of waiting for one. Cards only render in the browser.
  const reading = current && enabled && typeof IntersectionObserver !== "undefined";
  return {
    target,
    current,
    reading,
    rejectImage,
    renamed,
    preview: current && enabled && state?.identity === identity ? state : null,
  };
}
