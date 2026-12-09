"use client";

import { useEffect, useRef, useState } from "react";
import { Button, IconButton } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Menu } from "@/components/ui/menu";
import { InlineMessage } from "@/components/ui/message";
import { BrandMoveDialog } from "@/components/workspaces/brand-move-dialog";
import { useAccountSession, type VerifiedAccount } from "./account-session";
import { useProjectDeletion, type LifecycleProject, type ProjectDeletionAction } from "./project-deletion-client";
import { ProjectRenameDialog } from "./project-rename-dialog";
import "@/styles/project-card-actions.css";
import { shortened } from "@/components/ui/text";

/** The card's options menu (Rename, Delete) for an active project, or its Restore button once deleted. Each opens a
 * small dialog that stays open while the change runs and shows any failure with its recovery inside it. */
export function ProjectCardActions({
  project,
  account,
  name = project.title,
  onChanged,
  onReload,
  onRenamed,
}: {
  project: LifecycleProject;
  account: VerifiedAccount;
  /** The name the card shows, which may be the chosen brand name. */
  name?: string;
  onChanged: (project: LifecycleProject, action: ProjectDeletionAction) => void;
  onReload: () => Promise<boolean>;
  /** Rename saved `name` as `revision`; the card and its lists show it from then on. */
  onRenamed?: (name: string, revision: number) => void;
}) {
  const { isCurrent, workspaces } = useAccountSession();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [moving, setMoving] = useState(false);
  // Only the owner of the brand's workspace moves it (docs/workspaces.md, part 6).
  const workspace = workspaces.find((entry) => entry.id === account.workspaceId) ?? null;
  const canMove = workspace?.role === "owner" && project.owner_id === account.workspaceId;
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const active = useRef(false);
  const refreshLock = useRef(false);
  const action: ProjectDeletionAction = project.deletion_state === "active" ? "delete" : "restore";
  // Notices about this change name the project the way its card did.
  const { change, check, pending, reconciling, failure, clearFailure } = useProjectDeletion(account, (saved, done) =>
    onChanged(saved.title === name ? saved : { ...saved, title: name }, done),
  );
  const busy = pending || refreshing;
  // A closed dialog's failure was about the revision it saw; a newer saved revision (a rename) starts clean.
  const [seenRevision, setSeenRevision] = useState(project.current_revision);
  if (seenRevision !== project.current_revision) {
    setSeenRevision(project.current_revision);
    if (failure && !dialogOpen && !busy) clearFailure();
  }

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  // The Dialog opens (and records the control to return focus to) first; then focus starts on Cancel.
  useEffect(() => {
    if (dialogOpen && !cancel.current?.disabled) cancel.current?.focus();
  }, [dialogOpen]);

  function openAction() {
    if (!isCurrent(account) || busy) return;
    setDialogOpen(true);
    setRefreshFailed(false);
    if (action === "restore" && !failure) void change(project, action);
  }
  function closeDialog() {
    if (!busy) setDialogOpen(false);
  }
  async function refresh() {
    if (refreshLock.current || pending || !isCurrent(account)) return;
    refreshLock.current = true;
    setRefreshing(true);
    setRefreshFailed(false);
    try {
      const refreshed = await onReload();
      if (!active.current || !isCurrent(account)) return;
      if (refreshed) {
        clearFailure();
        setDialogOpen(false);
      } else setRefreshFailed(true);
    } catch {
      if (active.current && isCurrent(account)) setRefreshFailed(true);
    } finally {
      refreshLock.current = false;
      if (active.current && isCurrent(account)) setRefreshing(false);
    }
  }

  return (
    <div className={action === "delete" ? "e-card__action" : undefined}>
      {action === "delete" ? (
        <Menu
          label={`Actions for ${name}`}
          items={[
            ...(onRenamed
              ? [
                  {
                    kind: "action" as const,
                    label: "Rename",
                    icon: "pencil" as const,
                    onSelect: () => {
                      if (isCurrent(account) && !busy) setRenaming(true);
                    },
                  },
                ]
              : []),
            ...(canMove
              ? [
                  {
                    kind: "action" as const,
                    label: "Move to workspace",
                    icon: "arrow-right" as const,
                    onSelect: () => {
                      if (isCurrent(account) && !busy) setMoving(true);
                    },
                  },
                ]
              : []),
            ...(onRenamed || canMove ? [{ kind: "separator" as const }] : []),
            { kind: "action", label: "Delete", icon: "trash", danger: true, onSelect: openAction },
          ]}
          trigger={(props) => (
            <IconButton
              {...props}
              icon="menu"
              label={`Project options for ${name}`}
              size="sm"
              tooltip={false}
              onKeyDown={(event) => {
                if ((event.key === "ArrowDown" || event.key === "ArrowUp") && !props["aria-expanded"]) {
                  event.preventDefault();
                  props.onClick();
                }
              }}
            />
          )}
        />
      ) : (
        <Button size="sm" icon="refresh" onClick={openAction} disabled={pending}>
          {pending ? "Restoring…" : "Restore"}
        </Button>
      )}
      {moving && workspace && (
        <BrandMoveDialog
          account={account}
          project={{ id: project.id, name }}
          source={{ id: workspace.id, name: workspace.name }}
          workspaces={workspaces}
          onClose={() => setMoving(false)}
          // The brand now belongs to another workspace: this one's lists drop it.
          onMoved={() => void onReload()}
          openHref={`/brands/account/${project.id}`}
        />
      )}
      {renaming && onRenamed && (
        <ProjectRenameDialog
          project={project}
          account={account}
          name={name}
          onClose={() => setRenaming(false)}
          onRenamed={onRenamed}
        />
      )}
      {dialogOpen && (
        <Dialog
          size="sm"
          title={
            <>
              {action === "delete" ? "Delete" : "Restore"} “{shortened(name)}”{action === "delete" ? "?" : ""}
            </>
          }
          description={
            action === "delete"
              ? "You can restore it from Deleted projects. Work already started may still finish and use credits."
              : "Restoring won’t restart cancelled AI work."
          }
          busy={busy}
          onClose={closeDialog}
          footer={
            <>
              <Button ref={cancel} disabled={busy} onClick={closeDialog}>
                {failure || action === "restore" ? "Close" : "Cancel"}
              </Button>
              {failure ? (
                <Button
                  disabled={busy}
                  loading={refreshing}
                  onClick={() => {
                    if (failure.kind === "retry") void change(project, action);
                    else if (failure.kind === "uncertain") void check(project, action);
                    else void refresh();
                  }}
                >
                  {refreshing
                    ? "Refreshing…"
                    : failure.kind === "retry"
                      ? "Try again"
                      : failure.kind === "uncertain"
                        ? "Check status"
                        : "Refresh projects"}
                </Button>
              ) : (
                action === "delete" && (
                  <Button
                    variant="danger-filled"
                    disabled={busy}
                    loading={pending}
                    onClick={() => void change(project, action)}
                  >
                    {pending ? (reconciling ? "Checking status…" : "Moving project…") : "Delete project"}
                  </Button>
                )
              )}
            </>
          }
        >
          {pending && (
            <p className="e-muted" role="status">
              {reconciling
                ? "Checking project status…"
                : action === "delete"
                  ? "Moving to Deleted projects…"
                  : "Restoring project…"}
            </p>
          )}
          {failure && (
            <InlineMessage tone="danger">
              <p>{failure.message}</p>
              {refreshFailed && <p>Projects could not be refreshed. Check your connection and try again.</p>}
            </InlineMessage>
          )}
        </Dialog>
      )}
    </div>
  );
}
