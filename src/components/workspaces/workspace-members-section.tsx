"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Badge, LoadingRegion, Skeleton } from "@/components/ui/feedback";
import { TextField } from "@/components/ui/field";
import { InlineMessage } from "@/components/ui/message";
import {
  INVITATION_DAYS,
  invitationEmailSchema,
  type EmailInvitation,
  type InviteByEmailResponse,
  type WorkspaceMember,
  type WorkspaceMembersOverview,
} from "@/domain/workspace-members";
import { useAccountSession } from "@/components/workspace/account-session";
import { membersErrorMessage, workspaceMembersApi } from "./workspace-members-client";
import styles from "./workspace-members.module.css";

/**
 * Workspace settings → Members and invitations (docs/workspace-invitations.md). Everyone sees the members (names,
 * emails, roles) and the seat count; the owner invites by email, manages the invite link and pending invitations,
 * and removes members; a member can leave. The database decides every rule; this view explains its answers.
 *
 * Self-contained: Workspace settings mounts it with the signed-in person and the workspace it shows
 * (`WorkspaceSectionProps`). After someone is removed it refreshes the person's workspace list (member counts);
 * after the person leaves it moves the tab to where they are now and opens Projects.
 */
export type WorkspaceMembersSectionProps = {
  account: { userId: string };
  workspace: { id: string; role: "owner" | "member" };
  /** After the person left the workspace. By default the tab moves to where they are now and Projects opens. */
  onLeft?: (workspaceId: string) => void;
  /** After the member list changed. By default the person's workspace list (member counts) is read again. */
  onMembersChanged?: () => void;
};

type Load =
  { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: WorkspaceMembersOverview };

type Confirm =
  | { kind: "remove"; member: WorkspaceMember }
  | { kind: "leave" }
  | { kind: "reset-link" }
  | { kind: "revoke-link"; id: string };

const dayFormat = () => new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const displayName = (member: WorkspaceMember) => member.name ?? member.email ?? "Unnamed member";
const initial = (value: string) => ([...value.trim()][0] ?? "?").toLocaleUpperCase();

export function WorkspaceMembersSection({
  account,
  workspace,
  onLeft,
  onMembersChanged,
}: WorkspaceMembersSectionProps) {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "positive" | "danger"; text: string } | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [linkUrl, setLinkUrl] = useState<string | null>(null);
  const [lastInvite, setLastInvite] = useState<InviteByEmailResponse | null>(null);
  const controller = useRef<AbortController | null>(null);
  const titleId = useId();
  const router = useRouter();
  const { updateWorkspaces } = useAccountSession();

  /** Reads the person's workspaces again; `move` follows the server to where the person is now. A failure is
   * harmless: the list catches up at the next session check. */
  const syncWorkspaces = useCallback(
    async (move: boolean) => {
      try {
        const reply = await workspaceMembersApi.workspaces();
        updateWorkspaces(reply.workspaces, move ? reply.workspaceId : undefined);
      } catch {
        /* Kept as it is until the next check. */
      }
    },
    [updateWorkspaces],
  );

  const reload = useCallback(async () => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    try {
      const data = await workspaceMembersApi.list(workspace.id, current.signal);
      if (!current.signal.aborted) setLoad({ status: "ready", data });
    } catch (error) {
      if (!current.signal.aborted) setLoad({ status: "error", message: membersErrorMessage(error, "load") });
    }
  }, [workspace.id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the first load of this workspace's members
    void reload();
    return () => controller.current?.abort();
  }, [reload]);

  /** Runs one change at a time, then reads the list again (the database is the truth). Leaving skips the read:
   * the workspace is no longer the person's to read. */
  async function change(
    key: string,
    action: () => Promise<void>,
    failure: Parameters<typeof membersErrorMessage>[1],
    after: "reload" | "none" = "reload",
  ) {
    if (busy) return false;
    setBusy(key);
    setNotice(null);
    let ok = false;
    try {
      await action();
      ok = true;
    } catch (error) {
      setNotice({ tone: "danger", text: membersErrorMessage(error, failure) });
    }
    setBusy(null);
    if (!ok || after === "reload") void reload();
    return ok;
  }

  const ready = load.status === "ready" ? load.data : null;
  const owner = (ready?.workspace.role ?? workspace.role) === "owner";
  const seats = ready?.seats;
  const used = seats ? seats.members + seats.pending : 0;
  const full = seats ? used >= seats.limit : false;

  return (
    <section className="e-section" aria-labelledby={titleId}>
      <div className="e-section__head">
        <h2 className="e-section__title" id={titleId}>
          Members
        </h2>
        {seats && ready ? (
          <p className="e-section__hint" data-testid="workspace-seats">
            {used} of {seats.limit} {seats.limit === 1 ? "person" : "people"} on the {ready.plan.name} plan
            {seats.pending > 0
              ? `, including ${seats.pending} pending ${seats.pending === 1 ? "invitation" : "invitations"}`
              : ""}
          </p>
        ) : null}
      </div>

      {load.status === "loading" ? (
        <LoadingRegion label="Loading members">
          <div className="e-stack e-stack--sm">
            <Skeleton />
            <Skeleton width={60} />
          </div>
        </LoadingRegion>
      ) : load.status === "error" ? (
        <InlineMessage
          tone="danger"
          actions={
            <Button size="sm" onClick={() => void reload()}>
              Try again
            </Button>
          }
        >
          {load.message}
        </InlineMessage>
      ) : (
        <>
          {notice ? (
            <InlineMessage tone={notice.tone} onDismiss={() => setNotice(null)}>
              {notice.text}
            </InlineMessage>
          ) : null}
          <ul className={styles.list} aria-label="Members">
            {load.data.members.map((member) => {
              const you = member.userId.toLowerCase() === account.userId.toLowerCase();
              const name = displayName(member);
              return (
                <li key={member.userId} className={styles.row}>
                  <span className="e-avatar" aria-hidden="true">
                    {initial(name)}
                  </span>
                  <div className={styles.text}>
                    <p className={styles.name}>
                      {name}
                      {you ? <span className="e-muted"> (you)</span> : null}
                    </p>
                    {member.name && member.email ? <p className={styles.detail}>{member.email}</p> : null}
                  </div>
                  <div className={styles.actions}>
                    {member.role === "owner" ? <Badge>Owner</Badge> : null}
                    {owner && member.role === "member" ? (
                      <Button
                        size="sm"
                        variant="danger"
                        aria-label={`Remove ${name}`}
                        disabled={busy !== null}
                        onClick={() => setConfirm({ kind: "remove", member })}
                      >
                        Remove
                      </Button>
                    ) : null}
                    {!owner && you ? (
                      <Button
                        size="sm"
                        variant="danger"
                        disabled={busy !== null}
                        onClick={() => setConfirm({ kind: "leave" })}
                      >
                        Leave workspace
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>

          {owner ? (
            <>
              <PlanRoom seats={load.data.seats} />
              <InviteByEmail
                disabled={busy !== null}
                full={full}
                sending={busy === "invite"}
                result={lastInvite}
                onInvite={(email) => {
                  setLastInvite(null);
                  return change(
                    "invite",
                    async () => setLastInvite(await workspaceMembersApi.invite(workspace.id, email, account.userId)),
                    "invite",
                  );
                }}
              />
              <PendingInvitations
                invitations={load.data.invitations ?? []}
                busy={busy}
                onResend={(invitation) => {
                  setLastInvite(null);
                  void change(
                    `resend:${invitation.id}`,
                    async () =>
                      setLastInvite(await workspaceMembersApi.invite(workspace.id, invitation.email, account.userId)),
                    "invite",
                  );
                }}
                onRevoke={(invitation) =>
                  void change(
                    `revoke:${invitation.id}`,
                    async () => {
                      await workspaceMembersApi.revoke(workspace.id, invitation.id, account.userId);
                      setNotice({ tone: "positive", text: `The invitation to ${invitation.email} was cancelled.` });
                    },
                    "revoke",
                  )
                }
              />
              <InviteLink
                link={load.data.link}
                url={linkUrl}
                full={full}
                busy={busy}
                onCreate={() =>
                  void change(
                    "link",
                    async () => {
                      setLinkUrl((await workspaceMembersApi.createLink(workspace.id, account.userId)).url);
                    },
                    "link",
                  )
                }
                onReset={() => setConfirm({ kind: "reset-link" })}
                onRevoke={(id) => setConfirm({ kind: "revoke-link", id })}
              />
            </>
          ) : null}
        </>
      )}

      {confirm ? (
        <ConfirmChange
          confirm={confirm}
          busy={busy !== null}
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            if (confirm.kind === "remove") {
              const ok = await change(
                "remove",
                async () => {
                  await workspaceMembersApi.remove(workspace.id, confirm.member.userId, account.userId);
                  setNotice({ tone: "positive", text: `${displayName(confirm.member)} was removed.` });
                },
                "remove",
              );
              if (ok) {
                if (onMembersChanged) onMembersChanged();
                else void syncWorkspaces(false);
              }
            } else if (confirm.kind === "leave") {
              const ok = await change(
                "leave",
                async () => void (await workspaceMembersApi.remove(workspace.id, account.userId, account.userId)),
                "leave",
                "none",
              );
              if (ok) {
                setConfirm(null);
                if (onLeft) onLeft(workspace.id);
                else {
                  await syncWorkspaces(true);
                  router.push("/brands");
                }
                return;
              }
            } else if (confirm.kind === "reset-link") {
              await change(
                "link",
                async () => setLinkUrl((await workspaceMembersApi.createLink(workspace.id, account.userId)).url),
                "link",
              );
            } else {
              const id = confirm.id;
              await change(
                "link",
                async () => {
                  await workspaceMembersApi.revoke(workspace.id, id, account.userId);
                  setLinkUrl(null);
                },
                "revoke",
              );
            }
            setConfirm(null);
          }}
        />
      ) : null}
    </section>
  );
}

/** What the plan allows, when it stops the owner from inviting. Credits and plan names only, never prices. */
function PlanRoom({ seats }: { seats: WorkspaceMembersOverview["seats"] }) {
  const used = seats.members + seats.pending;
  if (seats.members > seats.limit)
    return (
      <InlineMessage tone="warning" live={false}>
        This workspace has more people than its plan includes. Nobody is removed, but you can’t invite anyone until it
        fits. <PlansLink />
      </InlineMessage>
    );
  if (seats.limit === 1)
    return (
      <InlineMessage live={false}>
        Your plan is for one person. To invite people, choose a plan with more places. <PlansLink />
      </InlineMessage>
    );
  if (used >= seats.limit)
    return (
      <InlineMessage live={false}>
        Every place on your plan is taken, counting pending invitations. Remove someone or cancel an invitation to
        invite someone else, or choose a plan with more places. <PlansLink />
      </InlineMessage>
    );
  return null;
}

function PlansLink() {
  return (
    <Link className="e-link" href="/plans">
      See plans
    </Link>
  );
}

function InviteByEmail({
  disabled,
  full,
  sending,
  result,
  onInvite,
}: {
  disabled: boolean;
  full: boolean;
  sending: boolean;
  result: InviteByEmailResponse | null;
  onInvite: (email: string) => Promise<boolean>;
}) {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const fieldId = useId();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (disabled || full) return;
    const parsed = invitationEmailSchema.safeParse(email);
    if (!parsed.success) {
      setError("Enter a valid email address, like name@example.com.");
      document.getElementById(fieldId)?.focus();
      return;
    }
    setError(null);
    if (await onInvite(parsed.data)) setEmail("");
  }

  return (
    <div className="e-stack e-stack--sm">
      <h3 className={styles.subtitle}>Invite by email</h3>
      <form className={styles.inviteForm} onSubmit={(event) => void submit(event)} noValidate>
        <TextField
          id={fieldId}
          label="Email address"
          type="email"
          autoComplete="off"
          spellCheck={false}
          value={email}
          error={error ?? undefined}
          disabled={full}
          onChange={(event) => {
            setEmail(event.target.value);
            if (error) setError(null);
          }}
          hint={`They’ll get an email with a link that works for ${INVITATION_DAYS} days, for this address only.`}
        />
        <Button type="submit" variant="primary" loading={sending} disabled={full || (disabled && !sending)}>
          {sending ? "Sending…" : "Send invitation"}
        </Button>
      </form>
      {result ? <InviteResult result={result} /> : null}
    </div>
  );
}

function InviteResult({ result }: { result: InviteByEmailResponse }) {
  const to = result.invitation.email;
  if (result.delivery === "sent")
    return (
      <InlineMessage tone="positive">
        Invitation sent to {to}. It works for {INVITATION_DAYS} days.
      </InlineMessage>
    );
  return (
    <InlineMessage tone="warning">
      <div className="e-stack e-stack--sm">
        <p>
          {result.delivery === "unavailable"
            ? `Embel can’t send email here. Copy this invitation link and send it to ${to} yourself.`
            : `The email couldn’t be sent. Copy this invitation link and send it to ${to} yourself, or send the invitation again.`}{" "}
          It works only for that address, for {INVITATION_DAYS} days.
        </p>
        {result.url ? <CopyLink url={result.url} label={`Invitation link for ${to}`} /> : null}
      </div>
    </InlineMessage>
  );
}

function PendingInvitations({
  invitations,
  busy,
  onResend,
  onRevoke,
}: {
  invitations: EmailInvitation[];
  busy: string | null;
  onResend: (invitation: EmailInvitation) => void;
  onRevoke: (invitation: EmailInvitation) => void;
}) {
  if (invitations.length === 0) return null;
  const format = dayFormat();
  return (
    <div className="e-stack e-stack--sm">
      <h3 className={styles.subtitle}>Pending invitations</h3>
      <ul className={styles.list} aria-label="Pending invitations">
        {invitations.map((invitation) => (
          <li key={invitation.id} className={styles.row}>
            <span className="e-avatar" aria-hidden="true">
              {initial(invitation.email)}
            </span>
            <div className={styles.text}>
              <p className={styles.name}>{invitation.email}</p>
              <p className={styles.detail}>
                {invitation.expired ? "Expired" : `Expires ${format.format(new Date(invitation.expiresAt))}`}
              </p>
            </div>
            <div className={styles.actions}>
              <Button
                size="sm"
                aria-label={`Send the invitation to ${invitation.email} again`}
                loading={busy === `resend:${invitation.id}`}
                disabled={busy !== null && busy !== `resend:${invitation.id}`}
                onClick={() => onResend(invitation)}
              >
                Send again
              </Button>
              <Button
                size="sm"
                variant="quiet"
                aria-label={`Cancel the invitation to ${invitation.email}`}
                loading={busy === `revoke:${invitation.id}`}
                disabled={busy !== null && busy !== `revoke:${invitation.id}`}
                onClick={() => onRevoke(invitation)}
              >
                Cancel
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function InviteLink({
  link,
  url,
  full,
  busy,
  onCreate,
  onReset,
  onRevoke,
}: {
  link: WorkspaceMembersOverview["link"];
  url: string | null;
  full: boolean;
  busy: string | null;
  onCreate: () => void;
  onReset: () => void;
  onRevoke: (id: string) => void;
}) {
  const format = dayFormat();
  const live = link && !link.expired ? link : null;
  let body: ReactNode;
  if (!live) {
    body = (
      <div className={styles.linkRow}>
        <p className={styles.detail}>
          {link?.expired
            ? `The last invite link expired on ${format.format(new Date(link.expiresAt))}.`
            : `Anyone with the link can join until it expires, ${INVITATION_DAYS} days after it’s made.`}
        </p>
        <Button
          icon="link"
          loading={busy === "link"}
          disabled={full || (busy !== null && busy !== "link")}
          onClick={onCreate}
        >
          Create invite link
        </Button>
      </div>
    );
  } else {
    body = (
      <div className="e-stack e-stack--sm">
        {url ? (
          <CopyLink url={url} label="Invite link" />
        ) : (
          <p className={styles.detail}>
            An invite link is on. Embel shows a link only when it’s made, to keep it safe. To copy one, make a new link;
            the current one then stops working.
          </p>
        )}
        <div className={styles.linkRow}>
          <p className={styles.detail}>Works until {format.format(new Date(live.expiresAt))}.</p>
          <div className={styles.actions}>
            <Button size="sm" disabled={full || busy !== null} onClick={onReset}>
              Make a new link
            </Button>
            <Button size="sm" variant="quiet" disabled={busy !== null} onClick={() => onRevoke(live.id)}>
              Turn off link
            </Button>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="e-stack e-stack--sm">
      <h3 className={styles.subtitle}>Invite link</h3>
      {body}
    </div>
  );
}

/** A read-only link with a Copy button. If the clipboard is refused, the link is selected for copying by hand. */
export function CopyLink({ url, label }: { url: string; label: string }) {
  const [copied, setCopied] = useState<"yes" | "manual" | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const id = useId();
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied("yes");
    } catch {
      field.current?.select();
      setCopied("manual");
    }
  }
  return (
    <div className="e-stack e-stack--xs">
      <label className="e-sr" htmlFor={id}>
        {label}
      </label>
      <div className={styles.copyRow}>
        <div className="e-input e-input--readonly">
          <input
            ref={field}
            id={id}
            readOnly
            value={url}
            spellCheck={false}
            onFocus={(event) => event.currentTarget.select()}
          />
        </div>
        <Button icon="copy" onClick={() => void copy()}>
          Copy link
        </Button>
      </div>
      <p className={styles.detail} role="status">
        {copied === "yes"
          ? "Link copied."
          : copied === "manual"
            ? "The link is selected. Copy it with your keyboard."
            : ""}
      </p>
    </div>
  );
}

function ConfirmChange({
  confirm,
  busy,
  onClose,
  onConfirm,
}: {
  confirm: Confirm;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const copy: Record<Confirm["kind"], { title: string; body: string; action: string }> = {
    remove: {
      title: confirm.kind === "remove" ? `Remove ${displayName(confirm.member)}?` : "",
      body: "They lose access to this workspace’s brands and credits right away. Brands and files they made stay in the workspace.",
      action: "Remove",
    },
    leave: {
      title: "Leave this workspace?",
      body: "You lose access to its brands and credits right away. Brands and files you made stay in the workspace. To come back, you’ll need a new invitation.",
      action: "Leave workspace",
    },
    "reset-link": {
      title: "Make a new invite link?",
      body: "The current link stops working. People who already joined stay.",
      action: "Make a new link",
    },
    "revoke-link": {
      title: "Turn off the invite link?",
      body: "Nobody can join with it anymore. People who already joined stay.",
      action: "Turn off link",
    },
  };
  const text = copy[confirm.kind];
  const destructive = confirm.kind === "remove" || confirm.kind === "leave";
  return (
    <Dialog
      size="sm"
      title={text.title}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button data-dialog-focus onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant={destructive ? "danger-filled" : "primary"} loading={busy} onClick={() => void onConfirm()}>
            {text.action}
          </Button>
        </>
      }
    >
      <p>{text.body}</p>
    </Dialog>
  );
}
