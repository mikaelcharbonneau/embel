"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, ButtonLink, Spinner } from "@/components/ui/button";
import { LoadingRegion, Skeleton } from "@/components/ui/feedback";
import { InlineMessage } from "@/components/ui/message";
import { useAccountSession } from "@/components/workspace/account-session";
import { useSignOutFlow } from "@/components/workspace/account-access";
import { isSigningOut } from "@/components/workspace/session-view";
import {
  INVITATION_FRAGMENT_KEY,
  INVITATION_TOKEN_PATTERN,
  type AcceptInvitationResponse,
  type InvitationPreview,
  type InvitationState,
} from "@/domain/workspace-members";
import { MembersRequestError, workspaceMembersApi } from "@/components/workspaces/workspace-members-client";
import { forgetInvitation, pendingInvitationToken, rememberInvitation } from "./pending-invitation";
import styles from "./invitation-page.module.css";

/**
 * `/invite#t=<token>` (docs/workspace-invitations.md). Reads the token from the address's fragment (it never
 * reaches the server's logs), keeps it in this browser for the trip through sign-in, shows who invited and to
 * which workspace, then joins on an explicit Accept and opens the workspace's Projects.
 */

type View =
  | { step: "reading" }
  | { step: "missing" }
  | { step: "invalid" }
  | { step: "error" }
  | { step: "ready"; token: string; preview: InvitationPreview };

type Accepting =
  { status: "idle" } | { status: "accepting" } | { status: "wrong_email" } | { status: "failed"; message: string };

/** The token in `#t=…`, removed from the address bar so it isn't copied or shared with the page's address. */
function takeTokenFromAddress(): string | null {
  const fragment = new URLSearchParams(window.location.hash.slice(1));
  const token = fragment.get(INVITATION_FRAGMENT_KEY);
  if (window.location.hash) window.history.replaceState(window.history.state, "", window.location.pathname);
  return token && INVITATION_TOKEN_PATTERN.test(token) ? token : null;
}

const finished: Partial<Record<string, InvitationState>> = {
  invitation_expired: "expired",
  invitation_revoked: "revoked",
  invitation_used: "used",
  workspace_full: "full",
};

export function InvitationPage({
  openWorkspace,
}: {
  /** After joining: make the workspace the tab's current one (by default through the session). The page then opens
   * Projects. */
  openWorkspace?: (workspace: AcceptInvitationResponse["workspace"]) => Promise<void> | void;
}) {
  const router = useRouter();
  const { session, activity, refresh, updateWorkspaces } = useAccountSession();
  const signOutFlow = useSignOutFlow();
  const [view, setView] = useState<View>({ step: "reading" });
  const [accepting, setAccepting] = useState<Accepting>({ status: "idle" });
  const token = useRef<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    const current = token.current;
    if (!current) {
      setView({ step: "missing" });
      return;
    }
    setView({ step: "reading" });
    try {
      const { invitation } = await workspaceMembersApi.preview(current, signal);
      if (signal?.aborted) return;
      if (invitation.state === "open" || invitation.state === "full") rememberInvitation(current, invitation.expiresAt);
      else forgetInvitation();
      setView({ step: "ready", token: current, preview: invitation });
    } catch (error) {
      if (signal?.aborted) return;
      if (error instanceof MembersRequestError && error.status === 404) {
        forgetInvitation();
        setView({ step: "invalid" });
      } else setView({ step: "error" });
    }
  }, []);

  useEffect(() => {
    token.current = takeTokenFromAddress() ?? pendingInvitationToken();
    if (token.current) rememberInvitation(token.current);
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function accept() {
    if (view.step !== "ready" || session.status !== "ready" || accepting.status === "accepting") return;
    setAccepting({ status: "accepting" });
    try {
      const result = await workspaceMembersApi.accept(view.token, session.userId);
      forgetInvitation();
      if (openWorkspace) await openWorkspace(result.workspace);
      else {
        // The joined workspace is new to this tab's list: read the list, then work in it.
        try {
          const reply = await workspaceMembersApi.workspaces();
          updateWorkspaces(reply.workspaces, result.workspace.id);
        } catch {
          /* The database already made it the current workspace; the next session check follows. */
        }
      }
      router.push("/brands");
    } catch (error) {
      const code = error instanceof MembersRequestError ? error.code : undefined;
      const state = code ? finished[code] : undefined;
      if (state) {
        if (state !== "full") forgetInvitation();
        setView({ step: "ready", token: view.token, preview: { ...view.preview, state } });
        setAccepting({ status: "idle" });
      } else if (code === "invitation_wrong_email") setAccepting({ status: "wrong_email" });
      else if (code === "not_found") {
        forgetInvitation();
        setView({ step: "invalid" });
        setAccepting({ status: "idle" });
      } else if (code === "unauthenticated") {
        setAccepting({ status: "idle" });
        refresh();
      } else
        setAccepting({
          status: "failed",
          message:
            code === "bot_detected"
              ? "This request couldn’t be verified. Refresh the page and try again."
              : "The invitation couldn’t be accepted right now. Try again.",
        });
    }
  }

  function notNow() {
    forgetInvitation();
    router.push(session.status === "ready" ? "/brands" : "/");
  }

  if (view.step === "reading")
    return (
      <Frame title="Invitation">
        <LoadingRegion label="Reading the invitation">
          <div className="e-stack e-stack--sm">
            <Skeleton shape="title" />
            <Skeleton width={80} />
          </div>
        </LoadingRegion>
      </Frame>
    );
  if (view.step === "missing" || view.step === "invalid")
    return (
      <Frame title={view.step === "missing" ? "No invitation here" : "This invitation isn’t valid"}>
        <p>
          {view.step === "missing"
            ? "Open the invitation link from your email, or the link someone shared with you."
            : "Check that you opened the whole link. If it still doesn’t work, ask for a new invitation."}
        </p>
        <Actions>
          <ButtonLink href="/">Go to Home</ButtonLink>
        </Actions>
      </Frame>
    );
  if (view.step === "error")
    return (
      <Frame title="Invitation">
        <InlineMessage
          tone="danger"
          actions={
            <Button size="sm" onClick={() => void load()}>
              Try again
            </Button>
          }
        >
          The invitation couldn’t be read right now. Check your connection and try again.
        </InlineMessage>
      </Frame>
    );

  const { preview } = view;
  const who = preview.inviterName ? `${preview.inviterName} invited you` : "You’re invited";
  const until = new Intl.DateTimeFormat(undefined, { month: "long", day: "numeric" }).format(
    new Date(preview.expiresAt),
  );
  const asked = preview.inviterName ?? "the person who invited you";
  const signingOut = isSigningOut(activity);

  return (
    <Frame title={`Join “${preview.workspaceName}”`}>
      <p>
        {who} to join the workspace “{preview.workspaceName}” on Embel. People in a workspace build its brands together
        and share its monthly credits.
      </p>
      {preview.kind === "email" && preview.sentTo ? (
        <p className="e-muted">
          This invitation is for {preview.sentTo}. Sign in with that email address to accept it.
        </p>
      ) : null}

      {preview.state === "expired" ? (
        <InlineMessage tone="warning">This invitation has expired. Ask {asked} for a new one.</InlineMessage>
      ) : preview.state === "revoked" ? (
        <InlineMessage tone="warning">This invitation was cancelled. Ask {asked} for a new one.</InlineMessage>
      ) : preview.state === "used" ? (
        <InlineMessage tone="warning">This invitation has already been used.</InlineMessage>
      ) : preview.state === "full" ? (
        <InlineMessage tone="warning">
          “{preview.workspaceName}” has no free place on its plan right now. Ask {asked} to make room, then open this
          invitation again.
        </InlineMessage>
      ) : (
        <p className="e-muted">It works until {until}.</p>
      )}

      {accepting.status === "wrong_email" ? (
        <InlineMessage
          tone="warning"
          actions={
            <Button size="sm" loading={signingOut} onClick={() => void signOutFlow.start()}>
              Sign out
            </Button>
          }
        >
          {preview.sentTo
            ? `This invitation was sent to ${preview.sentTo}, and you’re signed in with another email address. Sign out, then sign in or create an account with that address. Your invitation is kept.`
            : "This invitation was sent to another email address. Sign out, then sign in with that address."}
        </InlineMessage>
      ) : null}
      {accepting.status === "failed" ? <InlineMessage tone="danger">{accepting.message}</InlineMessage> : null}

      {preview.state === "open" ? (
        session.status === "ready" ? (
          <Actions>
            <Button onClick={notNow} disabled={accepting.status === "accepting"}>
              Not now
            </Button>
            <Button
              variant="primary"
              loading={accepting.status === "accepting"}
              disabled={accepting.status === "wrong_email"}
              onClick={() => void accept()}
            >
              {accepting.status === "accepting" ? "Joining…" : "Accept invitation"}
            </Button>
          </Actions>
        ) : session.status === "checking" ? (
          <p className={styles.checking} role="status">
            <Spinner /> Checking your account…
          </p>
        ) : session.status === "signed_out" ? (
          <>
            <p>Sign in or create an account to accept. Your invitation is kept in this browser while you do.</p>
            <Actions>
              <ButtonLink href="/sign-up">Create account</ButtonLink>
              <ButtonLink variant="primary" href="/sign-in">
                Sign in
              </ButtonLink>
            </Actions>
          </>
        ) : (
          <InlineMessage
            tone="danger"
            actions={
              <Button size="sm" onClick={refresh}>
                Try again
              </Button>
            }
          >
            Your account couldn’t be checked right now.
          </InlineMessage>
        )
      ) : (
        <Actions>
          <ButtonLink href={session.status === "ready" ? "/brands" : "/"} onClick={() => forgetInvitation()}>
            {session.status === "ready" ? "Go to Projects" : "Go to Home"}
          </ButtonLink>
        </Actions>
      )}
      {signOutFlow.dialog}
    </Frame>
  );
}

function Frame({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="e-container e-container--reading e-page">
      <section className={styles.card} aria-labelledby="invitation-title">
        <h1 className={styles.title} id="invitation-title">
          {title}
        </h1>
        {children}
      </section>
    </div>
  );
}

function Actions({ children }: { children: React.ReactNode }) {
  return <div className={styles.actions}>{children}</div>;
}
