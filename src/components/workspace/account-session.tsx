"use client";

import { createInspirationMemory } from "@/components/inspiration/inspiration-memory";
import { createNamingBrainMemory } from "@/components/naming/naming-brain-memory";
import { createProjectScreeningMemory } from "@/components/naming/project-screening-memory";

import { createContext, useCallback, useContext, useEffect, useReducer, useRef, useState } from "react";
import { z } from "zod";
import { accountSessionSchema } from "@/domain/project-api";
import { workspacesResponseSchema, type WorkspaceSummary } from "@/domain/workspaces";
import { accountRequest, AccountRequestError, bindRequestWorkspace, workspaceHeaders } from "./account-api";
import { SESSION_STATE_HEADER } from "@/components/auth/session-state";
import { SignedOutActions } from "@/components/auth/signed-out-actions";
import { createAccountDraftMemory } from "./account-draft-memory";
import { createAccountProfileMemory } from "./account-profile-memory";
import { createAccountViewCache, type AccountViewCache } from "./account-view-cache";
import { createIdentityDraftMemory } from "@/components/identity/identity-draft-memory";
import { createLogoDraftMemory, LogoDraftMemoryProvider } from "@/components/identity/logo-draft-memory";

import { createLogoInputSession } from "@/features/logo-inputs/client/session";
import { createHomeInputSession } from "@/features/home-inputs/home-input-session";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/feedback";
import { InlineMessage } from "@/components/ui/message";
import {
  initialSessionMode,
  isCreatingAccount,
  isSigningIn,
  sessionModeReducer,
  sessionPageSentence,
  sessionView,
  signInFailure,
  type SessionActivity,
} from "./session-view";

type Session =
  | { status: "checking" | "signed_out" | "unavailable" | "error"; generation: number }
  | {
      status: "ready";
      userId: string;
      /** The workspace this tab works in: it owns the brands, files and credits shown (`owner_id`). Changing it
       * starts a new generation. */
      workspaceId: string;
      generation: number;
    };
export type VerifiedAccount = Extract<Session, { status: "ready" }>;
/** What `isCurrent` and `expire` compare: the person and the session generation (a workspace switch starts a new one). */
export type AccountFence = Pick<VerifiedAccount, "userId" | "generation">;
/** The workspace a verified session works in, from the person's list (null while the list doesn't hold it). */
export function currentWorkspace(
  account: Pick<VerifiedAccount, "workspaceId">,
  workspaces: readonly WorkspaceSummary[],
) {
  return workspaces.find((workspace) => workspace.id === account.workspaceId) ?? null;
}
type SwitchResult = { ok: true } | { ok: false; reason: "unknown" | "pending" };
type SignOutResult = { ok: true } | { ok: false; reason: "confirmation_required" | "pending" | "failed" };
type SignInResult =
  | { ok: true; confirmationRequired?: true }
  | { ok: false; reason: "pending" }
  | { ok: false; reason: "failed"; error: unknown };
type AccountSession = {
  session: Session;
  /** The signed-in person's workspaces, their first workspace first; empty while nobody is verified. Kept beside the
   * session so a renamed or added workspace doesn't start a new generation. */
  workspaces: readonly WorkspaceSummary[];
  refresh: () => void;
  expire: (account: AccountFence) => void;
  isCurrent: (account: AccountFence) => boolean;
  /** Works in another of the person's workspaces from now on: publishes a new generation at once (responses that
   * started in the previous workspace are dropped, per-account caches emptied) and saves the choice for next time. */
  switchWorkspace: (workspaceId: string) => SwitchResult;
  /** A brand opened from a link belongs to another of the person's workspaces (the server answered it with its
   * owner): the tab moves there and the page reads again. Returns false when `workspaceId` is already the tab's or
   * is not one of the person's workspaces. */
  followWorkspace: (workspaceId: string) => boolean;
  /** Replaces the list after a create, rename or delete; with `workspaceId`, also moves to that workspace. */
  updateWorkspaces: (workspaces: readonly WorkspaceSummary[], workspaceId?: string) => void;
  drafts: ReturnType<typeof createAccountDraftMemory>;
  profileDrafts: ReturnType<typeof createAccountProfileMemory>;
  inspirationDrafts: ReturnType<typeof createInspirationMemory>;
  screeningDrafts: ReturnType<typeof createProjectScreeningMemory>;
  namingBrainDrafts: ReturnType<typeof createNamingBrainMemory>;
  identityDrafts: ReturnType<typeof createIdentityDraftMemory>;
  logoDrafts: ReturnType<typeof createLogoDraftMemory>;
  homeInputSession: ReturnType<typeof createHomeInputSession>;
  logoInputSession: ReturnType<typeof createLogoInputSession>;
  /** What the account's lists last showed (D-073). Optional so isolated renders can leave it out. */
  viewCache?: AccountViewCache;
  signIn: (
    attempt: () => Promise<void | "confirmation_required">,
    mode?: "sign-in" | "sign-up",
  ) => Promise<SignInResult>;
  /** What the account is doing besides its status (docs/state-machines.md, J6): the one source. Screens ask
   * it questions with the functions in `session-view.ts` (`isSigningIn`, `isSigningOut`, `signOutLabel` …). */
  activity: SessionActivity;
  /** An account was created and its email link has not been opened yet. Held beside `activity`, not read from it. */
  awaitingConfirmation: boolean;
  dismissConfirmation: () => void;
  signOut: (discardUnsaved?: boolean) => Promise<SignOutResult>;
  /** Read from `activity`, and read by no screen. Kept only because `tests/client/account-signup-session.test.tsx`
   * asserts both on the real provider; drop them when those assertions move to `activity`. */
  signingIn: boolean;
  signingUp: boolean;
};
const initialSession: Session = { status: "checking", generation: 0 };
const NO_WORKSPACES: readonly WorkspaceSummary[] = Object.freeze([]);
const SessionContext = createContext<AccountSession | null>(null);
const signedOutSchema = z.strictObject({ authenticated: z.literal(false) });
const sessionStateSchema = z.union([accountSessionSchema, signedOutSchema]);
type SessionState = z.infer<typeof sessionStateSchema>;

/** The shell's own session check, bounded like other account reads. It opts in
 * to the server's ordinary signed-out answer; a 401 still means signed out. */
function readSessionState(signal: AbortSignal): Promise<SessionState> {
  if (signal.aborted) return Promise.reject(signal.reason);
  const controller = new AbortController();
  return new Promise<SessionState>((resolve, reject) => {
    let settled = false;
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      action();
    };
    const abort = () => {
      finish(() => reject(signal.reason));
      controller.abort(signal.reason);
    };
    const timer = setTimeout(() => {
      finish(() => reject(new AccountRequestError(408)));
      controller.abort();
    }, 30_000);
    signal.addEventListener("abort", abort, { once: true });
    void fetch("/api/session", {
      method: "GET",
      credentials: "same-origin",
      mode: "same-origin",
      cache: "no-store",
      signal: controller.signal,
      // The tab's workspace: the server keeps it while the person still belongs to it.
      headers: { Accept: "application/json", [SESSION_STATE_HEADER]: "1", ...workspaceHeaders() },
    })
      .then(async (response) => {
        if (!response.ok) throw new AccountRequestError(response.status);
        const parsed = sessionStateSchema.safeParse(await response.json().catch(() => undefined));
        if (!parsed.success) throw new AccountRequestError(502);
        return parsed.data;
      })
      .then(
        (value) => finish(() => resolve(value)),
        (error) => finish(() => reject(error)),
      );
  });
}
const failureStatus = (error: unknown): "signed_out" | "unavailable" | "error" =>
  error instanceof AccountRequestError && error.status === 401
    ? "signed_out"
    : error instanceof AccountRequestError && error.status === 503
      ? "unavailable"
      : "error";

export function AccountSessionProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session>(initialSession);
  const [workspaces, setWorkspacesState] = useState<readonly WorkspaceSummary[]>([]);
  const workspacesRef = useRef<readonly WorkspaceSummary[]>([]);
  const setWorkspaces = useCallback((next: readonly WorkspaceSummary[]) => {
    if (JSON.stringify(next) === JSON.stringify(workspacesRef.current)) return;
    workspacesRef.current = next;
    setWorkspacesState(next);
  }, []);
  const current = useRef<Session>(initialSession);
  const request = useRef<AbortController | null>(null);
  const signOutRequest = useRef<AbortController | null>(null);
  const signInPending = useRef(false);
  /** Checks on startup and on returning to the tab are held back: the outcome of a sign-in or sign-out
   * is unknown, or an account was created and awaits its email link. Only an explicit check, a
   * confirmed sign-out or a sign-in that was plainly refused resumes them. */
  const suppressAutomaticRefresh = useRef(false);
  const previousOwner = useRef<string | null>(null);
  /** Set below: the server refused the tab's workspace, so the session checks again (see `revalidate`). */
  const workspaceRefused = useRef<() => void>(() => undefined);
  const saveChoice = useRef<AbortController | null>(null);
  const [drafts] = useState(createAccountDraftMemory);
  const [profileDrafts] = useState(createAccountProfileMemory);
  const [inspirationDrafts] = useState(createInspirationMemory);
  const [screeningDrafts] = useState(createProjectScreeningMemory);
  const [namingBrainDrafts] = useState(createNamingBrainMemory);
  const [identityDrafts] = useState(createIdentityDraftMemory);
  const [logoDrafts] = useState(createLogoDraftMemory);
  const [homeInputSession] = useState(createHomeInputSession);
  const [logoInputSession] = useState(createLogoInputSession);
  const [viewCache] = useState(createAccountViewCache);
  const [{ activity, awaitingConfirmation }, dispatch] = useReducer(sessionModeReducer, initialSessionMode);
  const dismissConfirmation = useCallback(() => dispatch({ type: "confirmation_dismissed" }), []);
  const publish = useCallback(
    (next: Session) => {
      // Fence the previous account before notifying private-memory subscribers.
      current.current = next;
      // Requests started from now on name this workspace.
      bindRequestWorkspace(
        next.status === "ready" ? { id: next.workspaceId, onUnavailable: () => workspaceRefused.current() } : null,
      );
      // Hide retained edits before any subscribers run. Reverification of the same
      // owner restores the buffer; binding a confirmed different owner clears it.
      inspirationDrafts.bind(next.status === "ready" ? next : null);
      screeningDrafts.bind(next.status === "ready" ? next : null);
      namingBrainDrafts.bind(next.status === "ready" ? next : null);
      profileDrafts.bind(next.status === "ready" ? next : null);
      homeInputSession.bind(next.status === "ready" ? next : null);
      logoInputSession.bind(next.status === "ready" ? next : null);
      logoDrafts.bind(
        next.status === "ready"
          ? { ownerId: next.workspaceId, generation: next.generation, personId: next.userId }
          : null,
      );
      viewCache.bind(next.status === "ready" ? next : null);
      if (next.status === "ready") {
        if (previousOwner.current && previousOwner.current !== next.userId) {
          drafts.clear();
          identityDrafts.clear();
        }
        previousOwner.current = next.userId;
      }
      setSession(next);
    },
    [
      drafts,
      profileDrafts,
      inspirationDrafts,
      screeningDrafts,
      namingBrainDrafts,
      identityDrafts,
      logoDrafts,
      homeInputSession,
      logoInputSession,
      viewCache,
    ],
  );
  const isCurrent = useCallback(
    (account: AccountFence) =>
      current.current.status === "ready" &&
      current.current.userId === account.userId &&
      current.current.generation === account.generation,
    [],
  );
  const refresh = useCallback(() => {
    if (signOutRequest.current || signInPending.current) return;
    suppressAutomaticRefresh.current = false;
    dispatch({ type: "check_started" });
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const generation = current.current.generation + 1;
    publish({ status: "checking", generation });
    void readSessionState(controller.signal)
      .then((state) => {
        if (controller.signal.aborted || current.current.generation !== generation) return;
        if ("authenticated" in state) {
          publish({ status: "signed_out", generation });
          return;
        }
        dispatch({ type: "account_verified" });
        setWorkspaces(state.workspaces);
        publish({ status: "ready", userId: state.user.id, workspaceId: state.workspaceId, generation });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || current.current.generation !== generation) return;
        publish({ status: failureStatus(error), generation });
      })
      .finally(() => {
        if (request.current === controller) request.current = null;
      });
  }, [publish, setWorkspaces]);
  // A routine focus check must not tear down an already verified workspace.
  // Every API still authenticates its own request and checks the expected owner.
  // Explicit authentication changes retain the hard privacy fence in refresh/signIn/signOut.
  const revalidate = useCallback(() => {
    const before = current.current;
    if (before.status !== "ready") {
      refresh();
      return;
    }
    if (signOutRequest.current || signInPending.current) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    void readSessionState(controller.signal)
      .then((state) => {
        if (controller.signal.aborted || request.current !== controller || current.current !== before) return;
        if ("authenticated" in state) {
          publish({ status: "signed_out", generation: before.generation + 1 });
          return;
        }
        const { user, workspaceId, workspaces } = state;
        setWorkspaces(workspaces);
        if (user.id !== before.userId || workspaceId !== before.workspaceId)
          publish({ status: "ready", userId: user.id, workspaceId, generation: before.generation + 1 });
        // Same owner and workspace: preserve the object, generation, drafts, focus and scroll.
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || request.current !== controller || current.current !== before) return;
        publish({ status: failureStatus(error), generation: before.generation + 1 });
      })
      .finally(() => {
        if (request.current === controller) request.current = null;
      });
  }, [publish, refresh, setWorkspaces]);
  const expire = useCallback(
    (account: AccountFence) => {
      if (!isCurrent(account)) return;
      request.current?.abort();
      publish({ status: "signed_out", generation: current.current.generation + 1 });
    },
    [isCurrent, publish],
  );

  useEffect(() => {
    workspaceRefused.current = revalidate;
  }, [revalidate]);

  const switchWorkspace = useCallback(
    (workspaceId: string): SwitchResult => {
      const before = current.current;
      if (before.status !== "ready" || signOutRequest.current || signInPending.current)
        return { ok: false, reason: "pending" };
      const id = workspaceId.toLowerCase();
      if (!workspacesRef.current.some((workspace) => workspace.id === id)) return { ok: false, reason: "unknown" };
      if (id === before.workspaceId) return { ok: true };
      // A pending check answered for the previous workspace must not move the tab back.
      request.current?.abort();
      publish({ ...before, workspaceId: id, generation: before.generation + 1 });
      // Saved for the next visit and for tabs that name no workspace. The tab already works in the chosen workspace
      // (every request names it), so a lost save changes nothing here; a refusal means it is gone: check again.
      saveChoice.current?.abort();
      const controller = new AbortController();
      saveChoice.current = controller;
      const timeout = window.setTimeout(() => controller.abort(), 30_000);
      void accountRequest("/api/workspaces/current", workspacesResponseSchema, {
        method: "PUT",
        body: { workspaceId: id },
        expectedOwnerId: before.userId,
        workspaceId: id,
        signal: controller.signal,
      })
        .then((reply) => {
          const now = current.current;
          if (now.status === "ready" && now.userId === before.userId && now.workspaceId === id)
            setWorkspaces(reply.workspaces);
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          if (error instanceof AccountRequestError && (error.status === 404 || error.status === 409)) revalidate();
        })
        .finally(() => {
          window.clearTimeout(timeout);
          if (saveChoice.current === controller) saveChoice.current = null;
        });
      return { ok: true };
    },
    [publish, revalidate, setWorkspaces],
  );

  const followWorkspace = useCallback(
    (workspaceId: string) => {
      const before = current.current;
      if (before.status !== "ready" || before.workspaceId === workspaceId.toLowerCase()) return false;
      // Only one of the person's known workspaces is followed. Any other owner is a mismatch the caller treats as
      // before (the account is checked again), never a loop of session checks.
      return switchWorkspace(workspaceId).ok;
    },
    [switchWorkspace],
  );

  const updateWorkspaces = useCallback(
    (workspaces: readonly WorkspaceSummary[], workspaceId?: string) => {
      const before = current.current;
      if (before.status !== "ready") return;
      const id = (workspaceId ?? before.workspaceId).toLowerCase();
      if (!workspaces.some((workspace) => workspace.id === id)) {
        // The tab's workspace is gone from the list (deleted): the server says where the person is now.
        revalidate();
        return;
      }
      setWorkspaces(workspaces);
      if (id !== before.workspaceId) {
        request.current?.abort();
        publish({ ...before, workspaceId: id, generation: before.generation + 1 });
      }
    },
    [publish, revalidate, setWorkspaces],
  );

  useEffect(() => {
    namingBrainDrafts.setUnauthorized((account) => expire(account));
  }, [namingBrainDrafts, expire]);

  const signIn = useCallback(
    async (
      attempt: () => Promise<void | "confirmation_required">,
      mode: "sign-in" | "sign-up" = "sign-in",
    ): Promise<SignInResult> => {
      if (signInPending.current || signOutRequest.current) return { ok: false, reason: "pending" };
      signInPending.current = true;
      suppressAutomaticRefresh.current = true;
      request.current?.abort();
      const before = current.current.status;
      const generation = current.current.generation + 1;
      publish({ status: "checking", generation });
      dispatch({ type: "sign_in_started", as: mode });
      const slowNotice = window.setTimeout(() => dispatch({ type: "sign_in_slow" }), 30_000);
      let result: SignInResult;
      let outcome: "signed_in" | "confirmation_required" | "failed" = "failed";
      let check = false;
      try {
        // Hold admission until the POST settles, even if the form unmounts. Aborting or
        // ignoring its callback cannot safely order the response's cookie side effect.
        const answer = await attempt();
        if (answer === "confirmation_required") {
          // An accepted signup is not a session. Retain the privacy fence until
          // explicit verification or a later successful sign-in; never expose an
          // earlier account whose cookies may still exist in this browser.
          outcome = "confirmation_required";
          publish({ status: "signed_out", generation });
          result = { ok: true, confirmationRequired: true };
        } else {
          outcome = "signed_in";
          check = true;
          result = { ok: true };
        }
      } catch (error: unknown) {
        if (signInFailure(error) === "unconfirmed") {
          // The request may have signed someone in: only an explicit check may show an account.
          publish({ status: "error", generation });
        } else if (before === "signed_out") {
          // Refused, for example a wrong password. Nobody was signed in before and nobody is now:
          // the form shows the reason and the rest of the app stays ordinarily signed out.
          suppressAutomaticRefresh.current = false;
          publish({ status: "signed_out", generation });
        } else check = true;
        result = { ok: false, reason: "failed", error };
      } finally {
        window.clearTimeout(slowNotice);
        signInPending.current = false;
        dispatch({ type: "sign_in_finished", outcome });
      }
      // A new session is verified afresh. So is a refusal that followed an unknown account state.
      if (check) refresh();
      return result;
    },
    [publish, refresh],
  );

  const signOut = useCallback(
    async (discardUnsaved = false): Promise<SignOutResult> => {
      if (signOutRequest.current || signInPending.current) return { ok: false, reason: "pending" };
      if (
        (drafts.hasUnsaved() ||
          profileDrafts.hasUnsaved() ||
          inspirationDrafts.hasUnsaved() ||
          screeningDrafts.hasUnsaved() ||
          namingBrainDrafts.hasUnsaved() ||
          identityDrafts.hasUnsaved() ||
          logoDrafts.hasUnsaved() ||
          homeInputSession.hasUnsaved() ||
          logoInputSession.hasUnsaved()) &&
        !discardUnsaved
      )
        return { ok: false, reason: "confirmation_required" };
      request.current?.abort();
      const controller = new AbortController();
      signOutRequest.current = controller;
      suppressAutomaticRefresh.current = true;
      const generation = current.current.generation + 1;
      // isCurrent() stops accepting outstanding private responses in this same event turn.
      publish({ status: "checking", generation });
      dispatch({ type: "sign_out_started" });
      const timeout = window.setTimeout(() => controller.abort(), 30_000);
      try {
        await accountRequest("/api/auth/sign-out", signedOutSchema, {
          method: "POST",
          body: {},
          signal: controller.signal,
        });
        if (signOutRequest.current !== controller) return { ok: false, reason: "failed" };
        if (controller.signal.aborted) throw new Error("Sign-out request interrupted");
        drafts.clear();
        profileDrafts.clear();
        inspirationDrafts.clear();
        screeningDrafts.clear();
        namingBrainDrafts.clear();
        identityDrafts.clear();
        logoDrafts.clear();
        homeInputSession.clear();
        logoInputSession.clear();
        previousOwner.current = null;
        dispatch({ type: "sign_out_confirmed" });
        suppressAutomaticRefresh.current = false;
        publish({ status: "signed_out", generation });
        return { ok: true };
      } catch {
        if (signOutRequest.current !== controller) return { ok: false, reason: "failed" };
        // Keep both the privacy fence and the owner's edits until an explicit recovery action.
        publish({ status: "error", generation });
        dispatch({
          type: "sign_out_unconfirmed",
          message:
            "Sign-out couldn’t be confirmed. Your account content stays hidden and unsaved edits remain in this tab. Retry sign-out, or use Check account in the account menu.",
        });
        return { ok: false, reason: "failed" };
      } finally {
        window.clearTimeout(timeout);
        if (signOutRequest.current === controller) signOutRequest.current = null;
      }
    },
    [
      drafts,
      profileDrafts,
      inspirationDrafts,
      screeningDrafts,
      namingBrainDrafts,
      identityDrafts,
      logoDrafts,
      homeInputSession,
      logoInputSession,
      publish,
    ],
  );

  useEffect(() => {
    // Start asynchronously so all private consumers share this one verification.
    // Focus and visibility commonly arrive together. Only events within one
    // activation share a pending check; leaving the tab invalidates its read so
    // a later return cannot restore an account verified before a cookie change.
    // Startup/explicit reads while inactive cannot consume that return fence.
    let needsActivationCheck = document.visibilityState === "hidden";
    const automaticRefresh = (activation = false) => {
      if (suppressAutomaticRefresh.current || signOutRequest.current || signInPending.current) return;
      if (request.current && !request.current.signal.aborted && !(activation && needsActivationCheck)) return;
      if (activation) needsActivationCheck = false;
      if (activation) revalidate();
      else refresh();
    };
    const onInactive = () => {
      needsActivationCheck = true;
      request.current?.abort();
    };
    const onFocus = () => {
      if (document.visibilityState === "visible") automaticRefresh(true);
    };
    const startup = window.setTimeout(() => automaticRefresh(), 0);
    const onVisible = () => {
      if (document.visibilityState === "visible") automaticRefresh(true);
      else onInactive();
    };
    const retainEdits = (event: BeforeUnloadEvent) => {
      if (
        drafts.hasUnsaved() ||
        profileDrafts.hasUnsaved() ||
        inspirationDrafts.hasUnsaved() ||
        screeningDrafts.hasUnsaved() ||
        namingBrainDrafts.hasUnsaved() ||
        identityDrafts.hasUnsaved() ||
        logoDrafts.hasUnsaved() ||
        homeInputSession.hasUnsaved() ||
        logoInputSession.hasUnsaved()
      )
        event.preventDefault();
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onInactive);
    window.addEventListener("beforeunload", retainEdits);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(startup);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onInactive);
      window.removeEventListener("beforeunload", retainEdits);
      document.removeEventListener("visibilitychange", onVisible);
      namingBrainDrafts.bind(null);
      viewCache.clear();
      bindRequestWorkspace(null);
      saveChoice.current?.abort();
      request.current?.abort();
      signOutRequest.current?.abort();
      signOutRequest.current = null;
    };
  }, [
    refresh,
    revalidate,
    drafts,
    profileDrafts,
    inspirationDrafts,
    screeningDrafts,
    namingBrainDrafts,
    identityDrafts,
    logoDrafts,
    homeInputSession,
    logoInputSession,
    viewCache,
  ]);

  return (
    <SessionContext.Provider
      value={{
        session,
        workspaces: session.status === "ready" ? workspaces : NO_WORKSPACES,
        refresh,
        expire,
        isCurrent,
        switchWorkspace,
        followWorkspace,
        updateWorkspaces,
        drafts,
        profileDrafts,
        inspirationDrafts,
        screeningDrafts,
        namingBrainDrafts,
        identityDrafts,
        logoDrafts,
        homeInputSession,
        logoInputSession,
        viewCache,
        signIn,
        activity,
        awaitingConfirmation,
        dismissConfirmation,
        signOut,
        signingIn: isSigningIn(activity),
        signingUp: isCreatingAccount(activity),
      }}
    >
      <LogoDraftMemoryProvider memory={logoDrafts}>{children}</LogoDraftMemoryProvider>
    </SessionContext.Provider>
  );
}

/** For a part that works without an account session (it then offers less): null outside a provider. */
export function useOptionalAccountSession() {
  return useContext(SessionContext);
}
export function useAccountSession() {
  const account = useContext(SessionContext);
  if (!account) throw new Error("Account session provider is required.");
  return account;
}

/** Shared account state for pages that need a signed-in account. Signed out,
 * it invites the visitor in; `signedOut` names what signing in shows, for
 * example "Sign in to see your projects." */
export function AccountStatus({
  retainedEdits = false,
  signedOut = "Sign in to see and save your work.",
}: {
  retainedEdits?: boolean;
  signedOut?: string;
}) {
  const { session, refresh, activity } = useAccountSession();
  const retryGeneration = useRef<number | null>(null);
  const view = sessionView({ status: session.status, activity });
  if (!view.notice) return null;
  function checkAccount() {
    // Guard repeated activation before React renders the checking state. Only
    // the existing session refresh can verify identity or release private views.
    if (!view.canCheck || retryGeneration.current === session.generation) return;
    retryGeneration.current = session.generation;
    refresh();
  }
  if (view.invite)
    return (
      <EmptyState icon="lock" title={signedOut.replace(/\.$/u, "")} action={<SignedOutActions placement="page" />} />
    );
  return (
    <InlineMessage
      tone={view.warning ? "warning" : "neutral"}
      actions={
        view.canCheck ? (
          <Button size="sm" onClick={checkAccount}>
            Check account
          </Button>
        ) : undefined
      }
    >
      <p>{sessionPageSentence(view.notice, signedOut)}</p>
      {retainedEdits && (
        <p>
          Unsaved account edits are held in this tab. Check your account after restoring the same session to recover
          them.
        </p>
      )}
    </InlineMessage>
  );
}
