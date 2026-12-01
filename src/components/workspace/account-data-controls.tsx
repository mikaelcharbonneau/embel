"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { InlineMessage } from "@/components/ui/message";
import { deletionBlockersResponseSchema, type DeletionBlocker } from "@/domain/workspace-transfer";
import { useAccountSession, type VerifiedAccount } from "./account-session";
import { useAccountProfile } from "./account-profile-provider";

type ErrorBody = { error?: { code?: unknown; workspaces?: unknown } };
async function errorBody(response: Response): Promise<ErrorBody["error"] | null> {
  if (response.headers.get("content-type")?.split(";", 1)[0]?.trim() !== "application/json") return null;
  try {
    const body = (await response.json()) as ErrorBody;
    return body.error && typeof body.error === "object" ? body.error : null;
  } catch {
    return null;
  }
}
async function errorCode(response: Response): Promise<string | null> {
  const code = (await errorBody(response))?.code;
  return typeof code === "string" ? code : null;
}

const exportMessages: Record<string, string> = {
  export_rate_limited: "You can download your data 3 times a day. Try again tomorrow.",
  unauthenticated: "Your session has ended. Sign in again to download your data.",
};
const deletionMessages: Record<string, string> = {
  confirmation_mismatch: "That email doesn’t match this account. Check it and try again.",
  reauthentication_required:
    "For your security, sign in again before deleting your account. Then come back to Settings.",
  deletion_incomplete: "Deletion didn’t finish. Some of your data may already be deleted. Try again to finish it.",
  workspace_has_members:
    "You own a workspace that other people use. Transfer it or remove its other members in Workspace settings first.",
  unauthenticated: "Your session has ended. Sign in again to delete your account.",
};
/** The same comparison the server makes; the server still checks it. */
const sameEmail = (typed: string, email: string) => typed.trim().toLowerCase() === email.trim().toLowerCase();

/** Settings → Account: download a copy of everything, or delete the account. */
export function AccountDataControls() {
  const { session } = useAccountSession();
  if (session.status !== "ready") return null;
  return <AccountData key={`${session.userId}:${session.generation}`} account={session} />;
}

function AccountData({ account }: { account: VerifiedAccount }) {
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  async function download() {
    if (exporting) return;
    setExporting(true);
    setExportError(null);
    try {
      const response = await fetch("/api/account/export", {
        method: "POST",
        credentials: "same-origin",
        mode: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json", "X-Embel-Account": account.userId },
        body: "{}",
      });
      if (!response.ok) {
        const code = await errorCode(response);
        setExportError((code && exportMessages[code]) ?? "Your data couldn’t be prepared. Try again in a moment.");
        return;
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `embel-data-${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setExportError("The download was interrupted. Check your connection and try again.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <section className="e-section" aria-labelledby="account-data-title">
      <h2 className="e-section__title" id="account-data-title">
        Your data
      </h2>
      <div>
        <div className="e-setting-row">
          <div className="e-setting-row__text">
            <p className="e-setting-row__title">Download my data</p>
            {exportError && (
              <InlineMessage tone="danger" form="field">
                {exportError}
              </InlineMessage>
            )}
          </div>
          <Button icon="download" loading={exporting} onClick={() => void download()}>
            {exporting ? "Preparing…" : "Download"}
          </Button>
        </div>
        <div className="e-setting-row">
          <div className="e-setting-row__text">
            <p className="e-setting-row__title">Delete account</p>
          </div>
          <Button variant="danger" onClick={() => setConfirming(true)}>
            Delete account
          </Button>
        </div>
      </div>
      {confirming && <DeleteAccountDialog account={account} onClose={() => setConfirming(false)} />}
    </section>
  );
}

function DeleteAccountDialog({ account, onClose }: { account: VerifiedAccount; onClose: () => void }) {
  const { signOut } = useAccountSession();
  const profile = useAccountProfile();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [state, setState] = useState<{ status: "idle" | "deleting" | "deleted"; error: string | null }>({
    status: "idle",
    error: null,
  });
  // Workspaces the person owns that other people use block the deletion (owner decision, December 1). Checked as the
  // dialog opens; the server checks again when Delete account is pressed.
  const [blockers, setBlockers] = useState<DeletionBlocker[] | null>(null);
  const [checking, setChecking] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/account/deletion", {
      credentials: "same-origin",
      mode: "same-origin",
      cache: "no-store",
      signal: controller.signal,
      headers: { Accept: "application/json", "X-Embel-Account": account.userId },
    })
      .then(async (response) => {
        const parsed = deletionBlockersResponseSchema.safeParse(response.ok ? await response.json() : null);
        if (parsed.success) setBlockers(parsed.data.workspaces);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!controller.signal.aborted) setChecking(false);
      });
    return () => controller.abort();
  }, [account.userId]);
  const ids = { form: useId(), cancel: useId(), field: useId(), error: useId() };
  const deleting = state.status === "deleting";
  // The account's own email, when this owner's profile is loaded; otherwise the server alone compares.
  const saved = profile?.workspace?.saved;
  const accountEmail = saved && saved.ownerId === account.userId ? saved.email : null;
  const matches = accountEmail ? sameEmail(email, accountEmail) : Boolean(email.trim());

  // Focus starts on Cancel (after the dialog has opened and placed its own focus).
  useEffect(() => document.getElementById(ids.cancel)?.focus(), [ids.cancel]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (deleting || checking || !email.trim() || !matches) return;
    setState({ status: "deleting", error: null });
    try {
      const response = await fetch("/api/account/deletion", {
        method: "POST",
        credentials: "same-origin",
        mode: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json", "X-Embel-Account": account.userId },
        body: JSON.stringify({ confirmEmail: email.trim() }),
      });
      if (!response.ok) {
        const body = await errorBody(response);
        const code = typeof body?.code === "string" ? body.code : null;
        if (code === "workspace_has_members") {
          const listed = deletionBlockersResponseSchema.safeParse({ workspaces: body?.workspaces });
          setBlockers(listed.success ? listed.data.workspaces : []);
          setState({ status: "idle", error: null });
          if (listed.success && listed.data.workspaces.length) return;
        }
        setState({
          status: "idle",
          error:
            (code && deletionMessages[code]) ??
            "Your account couldn’t be deleted right now. Nothing more was changed. Try again in a moment.",
        });
        return;
      }
      setState({ status: "deleted", error: null });
      // The account is gone: clear this tab's account state and leave Settings.
      await signOut(true).catch(() => undefined);
      router.replace("/");
    } catch {
      setState({
        status: "idle",
        error: "The connection dropped before Embel confirmed the deletion. Try again to make sure it finishes.",
      });
    }
  }

  if (blockers?.length)
    return (
      <Dialog
        size="sm"
        title="Before you delete your account"
        onClose={onClose}
        footer={
          <Button id={ids.cancel} onClick={onClose}>
            Close
          </Button>
        }
      >
        <div className="e-stack e-stack--md">
          <p>
            You own {blockers.length === 1 ? "a workspace" : "workspaces"} that other people use. Each needs a new
            owner, or no other members, before your account can be deleted:
          </p>
          <ul className="e-stack e-stack--xs">
            {blockers.map((workspace) => (
              <li key={workspace.id}>
                <strong>{workspace.name}</strong>
                <span className="e-muted"> · {workspace.memberCount} people</span>
              </li>
            ))}
          </ul>
          <p>
            In Workspace settings, transfer ownership to another member, or remove its other members. Then come back
            here to delete your account.
          </p>
        </div>
      </Dialog>
    );
  if (state.status === "deleted")
    return (
      <Dialog size="sm" title="Account deleted" onClose={() => undefined} busy>
        <p role="status">Your account and data were deleted. Signing you out…</p>
      </Dialog>
    );
  return (
    <Dialog
      size="sm"
      title="Delete your account?"
      onClose={onClose}
      busy={deleting}
      footer={
        <>
          <Button id={ids.cancel} onClick={onClose} disabled={deleting}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={ids.form}
            variant="danger-filled"
            loading={deleting}
            disabled={!deleting && (!matches || checking)}
          >
            {deleting ? "Deleting…" : "Delete account"}
          </Button>
        </>
      }
    >
      <form id={ids.form} className="e-stack" onSubmit={(event) => void submit(event)}>
        <p>
          Your account, every project, and every file you made or uploaded will be deleted for good, with the workspaces
          only you belong to. This can’t be undone.
        </p>
        <p>
          Any work in progress is stopped. A record of the credits you used is kept for our accounts, without your name
          or your work.
        </p>
        <div className="e-field">
          <label className="e-field__label" htmlFor={ids.field}>
            Type your email to confirm
          </label>
          <div className="e-input">
            <input
              id={ids.field}
              name="confirm-email"
              type="email"
              autoComplete="off"
              spellCheck={false}
              placeholder={accountEmail ?? undefined}
              value={email}
              disabled={deleting}
              aria-invalid={state.error ? true : undefined}
              aria-describedby={state.error ? ids.error : undefined}
              onChange={(event) => {
                setEmail(event.target.value);
                if (state.error) setState({ status: "idle", error: null });
              }}
            />
          </div>
        </div>
        {state.error && (
          <InlineMessage id={ids.error} tone="danger">
            {state.error}
          </InlineMessage>
        )}
      </form>
    </Dialog>
  );
}
