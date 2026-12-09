"use client";

import { useState } from "react";
import { Button, ButtonLink, Spinner } from "@/components/ui/button";
import { ChoiceCard, ChoiceGroup } from "@/components/ui/choice";
import { Dialog } from "@/components/ui/dialog";
import { InlineMessage } from "@/components/ui/message";
import {
  brandMoveCancelledMessage,
  brandMoveLanded,
  brandMoveResponseSchema,
  type BrandMove,
} from "@/domain/brand-move";
import { workspaceAction, WorkspaceActionError } from "./workspace-transfer-requests";
import { shortened } from "@/components/ui/text";

/** A workspace the person belongs to, as the session lists it (part 3's `WorkspaceSummary`). */
export type MoveWorkspace = { id: string; name: string; role: "owner" | "member"; memberCount: number };

export type BrandMoveDialogProps = {
  account: { userId: string };
  project: { id: string; name: string };
  /** The brand's workspace now. Only its owner sees "Move to workspace". */
  source: { id: string; name: string };
  /** Every workspace the person belongs to; the brand's own is left out of the choices. */
  workspaces: readonly MoveWorkspace[];
  onClose: () => void;
  /** The brand now belongs to the target workspace: lists drop it from the old one. */
  onMoved: (move: BrandMove) => void;
  /** The brand's page: once moved, "Open in <workspace>" goes there, and the browser follows into its new workspace. */
  openHref?: string;
};

type Phase =
  | { status: "choosing"; error: string | null; retry: boolean }
  | { status: "moving"; targetName: string }
  | { status: "moved"; move: BrandMove }
  | { status: "cancelled"; move: BrandMove };

const people = (count: number) => `${count} ${count === 1 ? "person" : "people"}`;

function failure(error: unknown): { error: string; retry: boolean } {
  if (error instanceof WorkspaceActionError) {
    switch (error.code) {
      case "brand_busy":
        return { error: "A step is running on this brand. Try again once it finishes.", retry: false };
      case "brand_deleted":
        return { error: "This brand is in the trash. Restore it before moving it.", retry: false };
      case "brand_linked_names":
        return {
          error:
            "This brand has names copied from or to another brand (for example a brand made from one of its names), so it can’t be moved on its own.",
          retry: false,
        };
      case "move_target_unavailable":
        return { error: "This brand can’t be moved to that workspace. Choose another one.", retry: false };
      case "brand_move_active":
        return { error: "This brand is already being moved. Try again in a few minutes.", retry: false };
      case "not_found":
        return { error: "Only the owner of this brand’s workspace can move it.", retry: false };
      case "unauthenticated":
        return { error: "Your session has ended. Sign in again to move this brand.", retry: false };
      case "move_incomplete":
        return {
          error: "The move didn’t finish. Your brand is safe and nothing was lost. Try again to finish it.",
          retry: true,
        };
    }
    if (error.status === 0)
      return {
        error: "The connection dropped before Embel confirmed the move. Try again: it continues where it stopped.",
        retry: true,
      };
  }
  return { error: "The brand couldn’t be moved right now. Try again in a moment.", retry: true };
}

/** Brand actions → Move to workspace (docs/workspaces.md, part 6). */
export function BrandMoveDialog({
  account,
  project,
  source,
  workspaces,
  onClose,
  onMoved,
  openHref,
}: BrandMoveDialogProps) {
  const targets = workspaces.filter((workspace) => workspace.id !== source.id);
  const [chosen, setChosen] = useState(targets.length === 1 ? targets[0]!.id : "");
  const [phase, setPhase] = useState<Phase>({ status: "choosing", error: null, retry: false });
  const target = targets.find((workspace) => workspace.id === chosen) ?? null;
  const moving = phase.status === "moving";

  async function move() {
    if (!target || moving) return;
    setPhase({ status: "moving", targetName: target.name });
    try {
      const result = await workspaceAction(`/api/projects/${project.id}/move`, brandMoveResponseSchema, {
        accountId: account.userId,
        method: "POST",
        body: { targetWorkspaceId: target.id },
      });
      const done = result.move;
      if (!done) throw new WorkspaceActionError(502);
      if (brandMoveLanded(done)) {
        setPhase({ status: "moved", move: done });
        onMoved(done);
      } else setPhase({ status: "cancelled", move: done });
    } catch (error) {
      setPhase({ status: "choosing", ...failure(error) });
    }
  }

  const title = `Move “${shortened(project.name)}”`;

  if (phase.status === "moved") {
    const targetName = phase.move.targetWorkspaceName ?? target?.name ?? "the other workspace";
    return (
      <Dialog
        size="sm"
        title={title}
        onClose={onClose}
        footer={
          <>
            <Button onClick={onClose} data-dialog-focus>
              Close
            </Button>
            {openHref && (
              <ButtonLink variant="primary" href={openHref} arrow>
                Open in {targetName}
              </ButtonLink>
            )}
          </>
        }
      >
        <InlineMessage tone="positive">
          “{shortened(project.name)}” is now in {targetName}, with its steps, results and files.
        </InlineMessage>
      </Dialog>
    );
  }

  if (phase.status === "cancelled")
    return (
      <Dialog
        size="sm"
        title={title}
        onClose={onClose}
        footer={
          <Button onClick={onClose} data-dialog-focus>
            Close
          </Button>
        }
      >
        <InlineMessage tone="warning">{brandMoveCancelledMessage(phase.move.reason)}</InlineMessage>
      </Dialog>
    );

  return (
    <Dialog
      size="md"
      title={title}
      description="Move this brand to another workspace you belong to."
      onClose={onClose}
      busy={moving}
      footer={
        <>
          <Button onClick={onClose} disabled={moving} data-dialog-focus>
            Cancel
          </Button>
          {targets.length > 0 && (
            <Button variant="primary" loading={moving} disabled={!moving && !target} onClick={() => void move()}>
              {moving ? "Moving…" : phase.status === "choosing" && phase.retry ? "Try again" : "Move brand"}
            </Button>
          )}
        </>
      }
    >
      {targets.length === 0 ? (
        <p>You don’t belong to another workspace yet. Create one, or join one through an invitation, then come back.</p>
      ) : moving ? (
        <div className="e-stack e-stack--md" role="status">
          <p>
            <Spinner /> Moving “{shortened(project.name)}” to {phase.targetName}…
          </p>
          <p className="e-muted">Copying its files and records. This can take a minute.</p>
        </div>
      ) : (
        <div className="e-stack e-stack--lg">
          <ChoiceGroup legend="Move to" hint="Choose one" columns="list">
            {targets.map((workspace) => (
              <ChoiceCard
                key={workspace.id}
                name={`move-${project.id}`}
                value={workspace.id}
                title={workspace.name}
                description={`${workspace.role === "owner" ? "You own it" : "You’re a member"} · ${people(workspace.memberCount)}`}
                checked={chosen === workspace.id}
                onChange={(checked) => {
                  if (checked) setChosen(workspace.id);
                }}
              />
            ))}
          </ChoiceGroup>
          <div className="e-stack e-stack--sm">
            <p>
              Everything in “{shortened(project.name)}” moves with it: its steps and results, names, logos, directions
              and files.
            </p>
            <p>
              Credits already spent on it stay in {source.name}’s history: moving it uses no credits and refunds none.
              People in {source.name} who aren’t members of the new workspace will no longer see it.
            </p>
          </div>
          {phase.status === "choosing" && phase.error && <InlineMessage tone="danger">{phase.error}</InlineMessage>}
        </div>
      )}
    </Dialog>
  );
}
