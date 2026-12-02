"use client";

import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { LoadingRegion, Skeleton } from "@/components/ui/feedback";
import { SelectField } from "@/components/ui/field";
import { InlineMessage } from "@/components/ui/message";
import { useToast } from "@/components/ui/toast";
import {
  candidateLabel,
  transferCandidatesResponseSchema,
  transferResponseSchema,
  type TransferCandidate,
  type TransferResponse,
} from "@/domain/workspace-transfer";
import { workspacesResponseSchema, type WorkspaceSummary } from "@/domain/workspaces";
import { useAccountSession } from "@/components/workspace/account-session";
import type { WorkspaceSectionProps } from "./workspace-settings-panel";
import { workspaceAction, WorkspaceActionError } from "./workspace-transfer-requests";

/** The workspace as the settings panel knows it. */
export type TransferWorkspace = Pick<WorkspaceSummary, "id" | "name" | "role" | "first" | "memberCount">;

export type WorkspaceTransferSectionProps = {
  account: Pick<WorkspaceSectionProps["account"], "userId">;
  workspace: TransferWorkspace;
  /** After the transfer; the session's list of workspaces is already updated (they are now a member of this one). */
  onTransferred?: (result: TransferResponse) => void;
};

function failureMessage(error: unknown) {
  if (error instanceof WorkspaceActionError) {
    switch (error.code) {
      case "transfer_member_required":
        return "That person is no longer a member of this workspace. Choose someone else.";
      case "transfer_owner_limit":
        return "That person already owns 5 workspaces, the most anyone can own. Choose someone else.";
      case "not_found":
        return "You’re no longer the owner of this workspace, so you can’t transfer it.";
      case "unauthenticated":
        return "Your session has ended. Sign in again to transfer this workspace.";
    }
    if (error.status === 0)
      return "The connection dropped before Embel confirmed the transfer. Reload this page to see who owns the workspace.";
  }
  return "The workspace couldn’t be transferred right now. Nothing was changed. Try again in a moment.";
}

/**
 * Workspace settings → Transfer ownership (docs/workspaces.md, part 6), for the panel's `transfer` place:
 * `<WorkspaceSettingsPanel transfer={(props) => <WorkspaceTransferSection {...props} />} />`. Owner only: choose a
 * member, confirm, and they become the owner while you stay a member. Self-contained: it loads the members it can
 * offer, and afterwards updates the session's list of workspaces.
 */
export function WorkspaceTransferSection({ account, workspace, onTransferred }: WorkspaceTransferSectionProps) {
  const { updateWorkspaces } = useAccountSession();
  if (workspace.role !== "owner") return null;
  return (
    <TransferSection
      key={`${account.userId}:${workspace.id}`}
      account={account}
      workspace={workspace}
      onTransferred={(result) => {
        if (result.workspaces) updateWorkspaces(result.workspaces);
        else
          void workspaceAction("/api/workspaces", workspacesResponseSchema, { accountId: account.userId })
            // The list only: this tab stays in the workspace it shows (the person is still a member).
            .then((reply) => updateWorkspaces(reply.workspaces))
            .catch(() => undefined);
        onTransferred?.(result);
      }}
    />
  );
}

function TransferSection({ account, workspace, onTransferred }: WorkspaceTransferSectionProps) {
  const ids = { title: useId(), hint: useId() };
  const hasOthers = workspace.memberCount > 1;
  const [members, setMembers] = useState<TransferCandidate[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [chosen, setChosen] = useState("");
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!hasOthers) return;
    const controller = new AbortController();
    workspaceAction(`/api/workspaces/${workspace.id}/transfer`, transferCandidatesResponseSchema, {
      accountId: account.userId,
      signal: controller.signal,
    })
      .then((result) => {
        setMembers(result.members);
        setLoadFailed(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoadFailed(true);
      });
    return () => controller.abort();
    // Read again when the number of people changes (someone joined, left or was removed).
  }, [account.userId, workspace.id, hasOthers, workspace.memberCount, attempt]);

  const candidate = members?.find((member) => member.userId === chosen) ?? null;

  return (
    <section className="e-section" aria-labelledby={ids.title}>
      <div className="e-section__head">
        <h2 className="e-section__title" id={ids.title}>
          Transfer ownership
        </h2>
        <p className="e-section__hint" id={ids.hint}>
          Make another member the owner of {workspace.name}. You stay a member.
        </p>
      </div>
      {!hasOthers ? (
        <p className="e-muted">Invite someone to this workspace first. You can then hand it over to them.</p>
      ) : loadFailed ? (
        <InlineMessage
          tone="danger"
          actions={
            <Button
              size="sm"
              onClick={() => {
                setLoadFailed(false);
                setAttempt((value) => value + 1);
              }}
            >
              Try again
            </Button>
          }
        >
          The members of this workspace couldn’t be loaded.
        </InlineMessage>
      ) : members === null ? (
        <LoadingRegion label="Loading members">
          <Skeleton shape="block" />
        </LoadingRegion>
      ) : members.length === 0 ? (
        <p className="e-muted">Invite someone to this workspace first. You can then hand it over to them.</p>
      ) : (
        <div className="e-setting-row">
          <div className="e-setting-row__text">
            <SelectField label="New owner" value={chosen} onChange={(event) => setChosen(event.currentTarget.value)}>
              <option value="">Choose a member</option>
              {members.map((member) => (
                <option key={member.userId} value={member.userId}>
                  {member.name && member.email ? `${member.name} (${member.email})` : candidateLabel(member)}
                </option>
              ))}
            </SelectField>
          </div>
          <Button disabled={!candidate} onClick={() => setConfirming(true)}>
            Transfer ownership
          </Button>
        </div>
      )}
      {confirming && candidate && (
        <TransferDialog
          account={account}
          workspace={workspace}
          candidate={candidate}
          onClose={() => setConfirming(false)}
          onTransferred={(result) => {
            setConfirming(false);
            onTransferred?.(result);
          }}
        />
      )}
    </section>
  );
}

function TransferDialog({
  account,
  workspace,
  candidate,
  onClose,
  onTransferred,
}: {
  account: { userId: string };
  workspace: TransferWorkspace;
  candidate: TransferCandidate;
  onClose: () => void;
  onTransferred: (result: TransferResponse) => void;
}) {
  const toast = useToast();
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const name = candidateLabel(candidate);

  async function transfer() {
    if (state.busy) return;
    setState({ busy: true, error: null });
    try {
      const result = await workspaceAction(`/api/workspaces/${workspace.id}/transfer`, transferResponseSchema, {
        accountId: account.userId,
        method: "POST",
        body: { newOwnerId: candidate.userId },
      });
      toast(`${name} is now the owner of ${workspace.name}. You’re a member.`);
      onTransferred(result);
    } catch (error) {
      setState({ busy: false, error: failureMessage(error) });
    }
  }

  return (
    <Dialog
      size="sm"
      title={`Make ${name} the owner?`}
      onClose={onClose}
      busy={state.busy}
      footer={
        <>
          <Button onClick={onClose} disabled={state.busy} data-dialog-focus>
            Cancel
          </Button>
          <Button variant="primary" loading={state.busy} onClick={() => void transfer()}>
            {state.busy ? "Transferring…" : "Transfer ownership"}
          </Button>
        </>
      }
    >
      <div className="e-stack e-stack--md">
        <p>
          {name} will own {workspace.name}: they manage its plan, billing and members, and can rename, transfer or
          delete it. You stay a member and keep working on its brands. Only {name} can give it back.
        </p>
        <p>
          A paid plan stays with the workspace. {name} manages it from now on, and the payment details on file are used
          until they change them.
        </p>
        {workspace.first && (
          <p>
            This is your first workspace, which receives the Free plan’s monthly credits. After the transfer it no
            longer does; credits already in it stay.
          </p>
        )}
        {state.error && <InlineMessage tone="danger">{state.error}</InlineMessage>}
      </div>
    </Dialog>
  );
}
