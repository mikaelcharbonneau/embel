"use client";

import { useEffect, useRef, useState } from "react";
import { useAccountSession } from "./account-session";
import { isSignOutUnconfirmed, isSigningIn, isSigningOut, signOutLabel, signingInLabel } from "./session-view";
import { useSignOutFlow } from "./account-access";
import { preparePromptForSignIn } from "./prompt-recovery";
import { Button, ButtonLink } from "@/components/ui/button";
import { RecordedUsageSection } from "./recorded-usage";
import { AccountProfileEditor } from "./account-profile-editor";
import { AccountDataControls } from "./account-data-controls";
import { WorkspaceSettingsPanel } from "@/components/workspaces/workspace-settings-panel";
import { WorkspacePlanSection } from "@/components/workspaces/workspace-plan-section";
import { WorkspaceMembersSection } from "@/components/workspaces/workspace-members-section";
import { WorkspaceTransferSection } from "@/components/workspaces/workspace-transfer-section";
import { settingsTabShown, useSettingsTabRequest } from "@/components/workspaces/settings-tab-signal";

// Settings opens on Account, so links to removed categories (for example ?category=security) land there. The
// workspace switcher's "Workspace settings" (and a link with ?tab=workspace) opens Workspace.
const categories = [
  ["account", "Account"],
  ["workspace", "Workspace"],
  ["usage", "Usage"],
] as const;
type Category = (typeof categories)[number][0];
const isCategory = (value: unknown): value is Category => categories.some(([id]) => id === value);

export function SettingsWorkspace() {
  const [category, setCategory] = useState<Category>("account");
  // Usage mounts the first time it shows, however it was opened (its tab, a link or a request), and stays mounted.
  const [usageVisited, setUsageVisited] = useState(false);
  if (category === "usage" && !usageVisited) setUsageVisited(true);
  const requested = useSettingsTabRequest();
  const [handled, setHandled] = useState(0);
  if (requested && requested.serial !== handled) {
    setHandled(requested.serial);
    if (isCategory(requested.tab)) setCategory(requested.tab);
  }
  useEffect(() => {
    if (handled) settingsTabShown(handled);
  }, [handled]);
  // A link to /settings?tab=workspace opens that tab once the page runs (the server renders Account).
  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get("tab");
    if (isCategory(tab)) queueMicrotask(() => setCategory(tab));
  }, []);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  function activate(index: number) {
    setCategory(categories[index]![0]);
    tabs.current[index]?.focus();
  }
  return (
    <div className="settings-guided e-container e-page" data-category={category}>
      <header className="sg-heading">
        <h1 className="sg-heading__title">Settings</h1>
      </header>
      <div className="e-tabs sg-tabs" role="tablist" aria-label="Settings">
        {categories.map(([id, label], index) => (
          <button
            key={id}
            ref={(node) => {
              tabs.current[index] = node;
            }}
            type="button"
            role="tab"
            className="e-tab"
            id={`settings-tab-${id}`}
            aria-controls={`settings-panel-${id}`}
            aria-selected={category === id}
            tabIndex={category === id ? 0 : -1}
            onClick={() => setCategory(id)}
            onKeyDown={(event) => {
              const next =
                event.key === "ArrowRight"
                  ? (index + 1) % categories.length
                  : event.key === "ArrowLeft"
                    ? (index + categories.length - 1) % categories.length
                    : event.key === "Home"
                      ? 0
                      : event.key === "End"
                        ? categories.length - 1
                        : null;
              if (next !== null) {
                event.preventDefault();
                activate(next);
              }
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {categories.map(([id]) => {
        const active = category === id;
        return (
          <div
            key={id}
            className="sg-content e-focus-inset"
            role="tabpanel"
            id={`settings-panel-${id}`}
            aria-labelledby={`settings-tab-${id}`}
            tabIndex={active ? 0 : -1}
            hidden={!active}
            inert={!active}
            aria-hidden={!active || undefined}
          >
            {active && id === "account" && <AccountSettings />}
            {active && id === "workspace" && (
              <WorkspaceSettingsPanel
                plan={(props) => <WorkspacePlanSection {...props} />}
                // Read again when the person's role changes (a transfer of ownership): an owner's controls go.
                members={(props) => <WorkspaceMembersSection key={props.workspace.role} {...props} />}
                transfer={(props) => <WorkspaceTransferSection {...props} />}
              />
            )}
            {/* Usage stays mounted after the first visit so returning keeps its rows. */}
            {id === "usage" && usageVisited && <RecordedUsageSection active={active} />}
          </div>
        );
      })}
    </div>
  );
}

function AccountSettings() {
  return (
    <>
      <AccountProfileEditor />
      <SessionSection />
      <AccountDataControls />
    </>
  );
}

/** Sign out (or Sign in) on this device, with the unsaved-edits confirmation from `useSignOutFlow`. A failed
 * sign-out stays here as "Retry sign-out". The account check has no visible control here: when it fails, the
 * Profile section says so with a labelled "Try again". The hidden check button keeps the explicit check
 * reachable for the recorded-usage browser test, as before. */
function SessionSection() {
  const { session, refresh, activity } = useAccountSession();
  const signingIn = isSigningIn(activity);
  const signingOut = isSigningOut(activity);
  const signOutUnconfirmed = isSignOutUnconfirmed(activity);
  const { start, dialog } = useSignOutFlow();
  const signedIn = session.status === "ready" || session.status === "checking" || signingOut || signOutUnconfirmed;
  const signOutAvailable = session.status === "ready" || signingOut || signOutUnconfirmed;
  return (
    <section className="e-section sg-session" aria-label={signedIn ? "Sign out" : "Sign in"}>
      <div className="e-setting-row">
        <h2 className="e-section__title e-setting-row__text">{signedIn ? "Sign out" : "Sign in"}</h2>
        {signingIn ? (
          <Button variant="secondary" disabled>
            {signingInLabel(activity)}
          </Button>
        ) : signOutAvailable ? (
          <Button icon="log-out" variant="secondary" onClick={() => void start()} disabled={signingOut}>
            {signOutLabel(activity)}
          </Button>
        ) : session.status === "checking" ? (
          <span className="e-muted" role="status">
            Checking account…
          </span>
        ) : (
          <ButtonLink
            variant="secondary"
            href="/sign-in"
            onClick={(event) => {
              if (!preparePromptForSignIn()) event.preventDefault();
            }}
          >
            Sign in
          </ButtonLink>
        )}
        <button
          type="button"
          className="account-check"
          hidden
          onClick={refresh}
          disabled={session.status === "checking" || signingIn || signingOut}
        >
          Check account
        </button>
        {dialog}
      </div>
    </section>
  );
}
