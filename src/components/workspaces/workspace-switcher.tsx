"use client";

import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/ui/icon";
import { Menu, type MenuItem } from "@/components/ui/menu";
import { useSidebarIconOnly } from "@/components/journey/app-sidebar";
import { currentWorkspace, useAccountSession } from "@/components/workspace/account-session";
import { workspaceInitial } from "@/domain/workspaces";
import { CreateWorkspaceDialog } from "./create-workspace-dialog";
import { openSettingsTab } from "./settings-tab-signal";
import { leavesBrandPage } from "./workspace-client";
import styles from "./workspace-switcher.module.css";

/**
 * The workspace switcher, a row under the brand in the sidebar (and in the phone drawer): the current workspace's
 * initial and name. Its menu lists the person's workspaces (the current one ticked), then Create workspace and
 * Workspace settings. In the icon strip only the initial shows; the name stays its accessible name and tooltip.
 * Nothing shows until a signed-in person's workspaces are known.
 */
export function WorkspaceSwitcher() {
  const { session, workspaces, switchWorkspace } = useAccountSession();
  const iconOnly = useSidebarIconOnly();
  const pathname = usePathname();
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  if (session.status !== "ready") return null;
  const current = currentWorkspace(session, workspaces);
  if (!current) return null;

  const choose = (id: string) => {
    if (id === session.workspaceId) return;
    if (switchWorkspace(id).ok && leavesBrandPage(pathname)) router.push("/");
  };
  const items: MenuItem[] = [
    { kind: "label", label: "Workspaces" },
    ...workspaces.map((workspace): MenuItem => ({
      kind: "choice",
      label: workspace.name,
      checked: workspace.id === session.workspaceId,
      onSelect: () => choose(workspace.id),
    })),
    { kind: "separator" },
    { kind: "action", label: "Create workspace", icon: "plus", onSelect: () => setCreating(true) },
    {
      kind: "link",
      label: "Workspace settings",
      icon: "settings",
      href: "/settings",
      onClick: () => openSettingsTab("workspace"),
    },
  ];
  const name = `Workspace: ${current.name}. Switch workspace`;
  return (
    <>
      <Menu
        align="start"
        className={styles.anchor}
        closeOn={`${pathname}:${session.workspaceId}`}
        label="Workspaces"
        items={items}
        trigger={(props) => (
          <button
            {...props}
            type="button"
            className={`e-focus-inset ${styles.row}`}
            aria-label={name}
            title={iconOnly ? current.name : undefined}
            data-workspace-switcher=""
          >
            <span className={styles.initial} aria-hidden="true" translate="no">
              {workspaceInitial(current.name)}
            </span>
            <span className={styles.name} translate="no">
              {current.name}
            </span>
            <Icon name="chevron-down" size="sm" className={styles.chevron} />
          </button>
        )}
      />
      {/* Outside the sidebar: below 1024 px it is a drawer that hides when closed, and the dialog must stay. */}
      {creating &&
        createPortal(<CreateWorkspaceDialog account={session} onClose={() => setCreating(false)} />, document.body)}
    </>
  );
}
