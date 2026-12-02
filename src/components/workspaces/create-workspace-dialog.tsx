"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { TextField } from "@/components/ui/field";
import { InlineMessage } from "@/components/ui/message";
import { useToast } from "@/components/ui/toast";
import { workspaceNameSchema } from "@/domain/workspaces";
import { useAccountSession, type VerifiedAccount } from "@/components/workspace/account-session";
import { AccountRequestError } from "@/components/workspace/account-api";
import { createWorkspace, leavesBrandPage, workspaceErrorMessage } from "./workspace-client";

/**
 * "Create workspace": a name, then the new workspace opens (it becomes the one this tab and the person's next visit
 * work in). Render it only while open.
 */
export function CreateWorkspaceDialog({ account, onClose }: { account: VerifiedAccount; onClose: () => void }) {
  const { isCurrent, expire, updateWorkspaces } = useAccountSession();
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const [value, setValue] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const request = useRef<AbortController | null>(null);

  useEffect(() => {
    form.current?.querySelector("input")?.focus();
    return () => request.current?.abort();
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const name = workspaceNameSchema.safeParse(value);
    if (!name.success) {
      setFieldError(value.trim() ? "Use up to 80 characters, without line breaks." : "Enter a name.");
      form.current?.querySelector("input")?.focus();
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setSaving(true);
    setProblem(null);
    try {
      const reply = await createWorkspace(account, name.data, controller.signal);
      if (controller.signal.aborted || !isCurrent(account)) return;
      updateWorkspaces(reply.workspaces, reply.workspace.id);
      toast(`You’re now in ${reply.workspace.name}.`);
      if (leavesBrandPage(pathname)) router.push("/");
      onClose();
    } catch (cause) {
      if (controller.signal.aborted || !isCurrent(account)) return;
      if (cause instanceof AccountRequestError && cause.status === 401) {
        expire(account);
        return;
      }
      setProblem(workspaceErrorMessage(cause, "create"));
    } finally {
      if (request.current === controller) {
        request.current = null;
        setSaving(false);
      }
    }
  }

  return (
    <Dialog
      size="sm"
      title="Create workspace"
      description="Brands, credits and a plan of their own. You can rename it later."
      busy={saving}
      onClose={() => {
        if (!saving) onClose();
      }}
      footer={
        <>
          <Button disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="create-workspace" loading={saving}>
            Create workspace
          </Button>
        </>
      }
    >
      <form ref={form} id="create-workspace" noValidate onSubmit={(event) => void save(event)}>
        <TextField
          label="Workspace name"
          value={value}
          maxLength={80}
          autoComplete="off"
          placeholder="For example, Studio clients"
          error={fieldError ?? undefined}
          readOnly={saving}
          onChange={(event) => {
            setValue(event.target.value);
            if (fieldError) setFieldError(null);
          }}
        />
      </form>
      {problem && (
        <InlineMessage tone="danger">
          <p>{problem}</p>
        </InlineMessage>
      )}
    </Dialog>
  );
}
