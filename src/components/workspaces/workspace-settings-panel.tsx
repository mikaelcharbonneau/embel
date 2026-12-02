"use client";

import { useRouter } from "next/navigation";
import { Fragment, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { TextField } from "@/components/ui/field";
import { InlineMessage } from "@/components/ui/message";
import { useToast } from "@/components/ui/toast";
import { accountProjectListSchema } from "@/domain/project-api";
import { workspaceNameSchema, type WorkspaceSummary } from "@/domain/workspaces";
import { accountRequest, AccountRequestError } from "@/components/workspace/account-api";
import { currentWorkspace, useAccountSession, type VerifiedAccount } from "@/components/workspace/account-session";
import { deleteWorkspace, renameWorkspace, workspaceErrorMessage } from "./workspace-client";
import styles from "./workspace-settings.module.css";

/** What a later section of Workspace settings receives: the person's verified session and the workspace shown. */
export type WorkspaceSectionProps = { account: VerifiedAccount; workspace: WorkspaceSummary };

/**
 * Settings → Workspace, for the workspace this tab works in: its name (the owner renames it), then the places for the
 * plan and credits (part 4), members and invitations (part 5) and transfer of ownership (part 6), then Delete
 * workspace (the owner; never their first workspace, which goes only with the account). Until a later part ships, its
 * place shows nothing.
 */
export function WorkspaceSettingsPanel({
  plan,
  members,
  transfer,
}: {
  /** Part 4: Plan and credits of this workspace. */
  plan?: (props: WorkspaceSectionProps) => ReactNode;
  /** Part 5: Members and invitations. */
  members?: (props: WorkspaceSectionProps) => ReactNode;
  /** Part 6: Transfer ownership. */
  transfer?: (props: WorkspaceSectionProps) => ReactNode;
} = {}) {
  const { session, workspaces } = useAccountSession();
  if (session.status !== "ready") return null;
  const workspace = currentWorkspace(session, workspaces);
  if (!workspace) return null;
  const props = { account: session, workspace };
  return (
    <Fragment key={`${session.userId}:${session.generation}`}>
      <WorkspaceNameSection {...props} />
      {/* Part 4 (billing per workspace): Plan and credits. */}
      {plan?.(props)}
      {/* Part 5: Members and invitations. */}
      {members?.(props)}
      {/* Part 6: Transfer ownership. */}
      {transfer?.(props)}
      {workspace.role === "owner" && <DeleteWorkspaceSection {...props} />}
    </Fragment>
  );
}

function WorkspaceNameSection({ account, workspace }: WorkspaceSectionProps) {
  const { isCurrent, expire, updateWorkspaces } = useAccountSession();
  const toast = useToast();
  const owner = workspace.role === "owner";
  const [value, setValue] = useState(workspace.name);
  const [shownFor, setShownFor] = useState(workspace.name);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const ids = { title: useId(), form: useId() };
  // A rename from another tab (or the list refreshing) shows here unless the person is editing.
  if (shownFor !== workspace.name) {
    setShownFor(workspace.name);
    if (!saving && value.trim() === shownFor) setValue(workspace.name);
  }
  useEffect(() => () => request.current?.abort(), []);
  const changed = value.trim() !== workspace.name;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving || !changed) return;
    const name = workspaceNameSchema.safeParse(value);
    if (!name.success) {
      setFieldError(value.trim() ? "Use up to 80 characters, without line breaks." : "Enter a name.");
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setSaving(true);
    setProblem(null);
    try {
      const reply = await renameWorkspace(account, workspace, name.data, controller.signal);
      if (controller.signal.aborted || !isCurrent(account)) return;
      updateWorkspaces(reply.workspaces);
      setValue(reply.workspace.name);
      toast("Workspace renamed");
    } catch (cause) {
      if (controller.signal.aborted || !isCurrent(account)) return;
      if (cause instanceof AccountRequestError && cause.status === 401) {
        expire(account);
        return;
      }
      setProblem(workspaceErrorMessage(cause, "rename"));
    } finally {
      if (request.current === controller) {
        request.current = null;
        setSaving(false);
      }
    }
  }

  return (
    <section className="e-section" aria-labelledby={ids.title}>
      <h2 className="e-section__title" id={ids.title}>
        Workspace
      </h2>
      {owner ? (
        <form id={ids.form} className={`e-stack ${styles.nameForm}`} noValidate onSubmit={(event) => void save(event)}>
          <TextField
            label="Workspace name"
            hint={
              workspace.first
                ? "Your first workspace. It receives the Free plan’s monthly credits."
                : "Everyone in the workspace sees this name."
            }
            value={value}
            maxLength={80}
            autoComplete="off"
            error={fieldError ?? undefined}
            readOnly={saving}
            onChange={(event) => {
              setValue(event.target.value);
              if (fieldError) setFieldError(null);
              if (problem) setProblem(null);
            }}
          />
          <div className="e-cluster">
            <Button type="submit" loading={saving} disabled={!saving && !changed}>
              Save name
            </Button>
          </div>
          {problem && (
            <InlineMessage tone="danger" form="field">
              {problem}
            </InlineMessage>
          )}
        </form>
      ) : (
        <div className="e-setting-row">
          <div className="e-setting-row__text">
            <p className="e-setting-row__title" translate="no">
              {workspace.name}
            </p>
            <p className="e-muted">Only the workspace’s owner can rename it.</p>
          </div>
        </div>
      )}
    </section>
  );
}

function DeleteWorkspaceSection({ account, workspace }: WorkspaceSectionProps) {
  const [confirming, setConfirming] = useState(false);
  const titleId = useId();
  return (
    <section className="e-section" aria-labelledby={titleId}>
      <h2 className="e-section__title" id={titleId}>
        Delete workspace
      </h2>
      <div className="e-setting-row">
        <div className="e-setting-row__text">
          {workspace.first ? (
            <p className="e-muted">
              This is your first workspace. It can only be deleted together with your account, in the Account tab.
            </p>
          ) : (
            <p className="e-muted">Deletes this workspace with its brands, files, credits and plan.</p>
          )}
        </div>
        {!workspace.first && (
          <Button variant="danger" onClick={() => setConfirming(true)}>
            Delete workspace
          </Button>
        )}
      </div>
      {confirming && (
        <DeleteWorkspaceDialog account={account} workspace={workspace} onClose={() => setConfirming(false)} />
      )}
    </section>
  );
}

type Brands = { status: "loading" } | { status: "ready"; names: string[] } | { status: "failed" };

function DeleteWorkspaceDialog({
  account,
  workspace,
  onClose,
}: WorkspaceSectionProps & {
  onClose: () => void;
}) {
  const { isCurrent, expire, updateWorkspaces } = useAccountSession();
  const toast = useToast();
  const router = useRouter();
  const [brands, setBrands] = useState<Brands>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [deleting, setDeleting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const cancelId = useId();

  // The brands that go with the workspace, named before anything is deleted.
  useEffect(() => {
    const controller = new AbortController();
    accountRequest("/api/projects", accountProjectListSchema, { signal: controller.signal, workspaceId: workspace.id })
      .then(({ projects }) => {
        if (!controller.signal.aborted) setBrands({ status: "ready", names: projects.map((project) => project.title) });
      })
      .catch(() => {
        if (!controller.signal.aborted) setBrands({ status: "failed" });
      });
    return () => controller.abort();
  }, [workspace.id, attempt]);
  useEffect(() => document.getElementById(cancelId)?.focus(), [cancelId]);
  useEffect(() => () => request.current?.abort(), []);

  async function confirm() {
    if (deleting || brands.status !== "ready") return;
    const controller = new AbortController();
    request.current = controller;
    setDeleting(true);
    setProblem(null);
    try {
      const reply = await deleteWorkspace(account, workspace, controller.signal);
      if (controller.signal.aborted || !isCurrent(account)) return;
      toast(`${workspace.name} was deleted.`);
      updateWorkspaces(reply.workspaces, reply.workspaceId);
      router.push("/");
      onClose();
    } catch (cause) {
      if (controller.signal.aborted || !isCurrent(account)) return;
      if (cause instanceof AccountRequestError && cause.status === 401) {
        expire(account);
        return;
      }
      setProblem(workspaceErrorMessage(cause, "delete"));
    } finally {
      if (request.current === controller) {
        request.current = null;
        setDeleting(false);
      }
    }
  }

  return (
    <Dialog
      size="sm"
      title={`Delete ${workspace.name}?`}
      busy={deleting}
      onClose={() => {
        if (!deleting) onClose();
      }}
      footer={
        <>
          <Button id={cancelId} onClick={onClose} disabled={deleting}>
            Cancel
          </Button>
          <Button
            variant="danger-filled"
            loading={deleting}
            disabled={!deleting && brands.status !== "ready"}
            onClick={() => void confirm()}
          >
            {deleting ? "Deleting…" : problem ? "Try again" : "Delete workspace"}
          </Button>
        </>
      }
    >
      <div className="e-stack">
        {brands.status === "loading" ? (
          <p role="status">Checking the brands in this workspace…</p>
        ) : brands.status === "failed" ? (
          <InlineMessage
            tone="warning"
            actions={
              <Button size="sm" onClick={() => setAttempt((value) => value + 1)}>
                Try again
              </Button>
            }
          >
            <p>The brands in this workspace couldn’t be listed. Nothing is deleted until they are.</p>
          </InlineMessage>
        ) : brands.names.length ? (
          <>
            <p>
              {brands.names.length === 1
                ? "This brand will be deleted for good:"
                : `These ${brands.names.length} brands will be deleted for good:`}
            </p>
            <ul className={styles.brands} translate="no">
              {brands.names.map((name, index) => (
                <li key={`${index}:${name}`}>{name}</li>
              ))}
            </ul>
          </>
        ) : (
          <p>This workspace has no brands.</p>
        )}
        <p>
          Brands in its trash, its files, its credits and any paid plan go too, and anything still being made is
          stopped. This can’t be undone.
        </p>
        {problem && <InlineMessage tone="danger">{problem}</InlineMessage>}
      </div>
    </Dialog>
  );
}
