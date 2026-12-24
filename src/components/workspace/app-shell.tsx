"use client";

import { usePathname, useSelectedLayoutSegment, useSelectedLayoutSegments } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/ui/icon";
import { Menu, type MenuItem } from "@/components/ui/menu";
import { ToastProvider } from "@/components/ui/toast";
import {
  AppSidebar,
  isActiveHref,
  SidebarAccountButton,
  sidebarAccountMenuClass,
  SidebarCredits,
  SidebarLink,
  SidebarMenuButton,
  useAppSidebar,
  type NavItem,
} from "@/components/journey/app-sidebar";
import { ProjectHeaderContext, projectDocumentTitle, type ProjectHeader } from "@/components/journey/project-header";
import { AccountSessionProvider, useAccountSession } from "./account-session";
import { useAdminAccess } from "@/components/admin/use-admin-access";
import {
  isSignOutUnconfirmed,
  isSigningIn,
  isSigningOut,
  sessionMenuLine,
  sessionView,
  signOutLabel,
} from "./session-view";
import { AccountProfileProvider, useAccountProfile } from "./account-profile-provider";
import { AccountAccessNotice, useSignOutFlow } from "./account-access";
import { ActivityDialog } from "./generation-activity";
import { preparePromptForSignIn } from "./prompt-recovery";
import {
  creditsLeft,
  nextCreditsDate,
  planName,
  useBillingSummary,
  type BillingState,
} from "@/components/billing/use-billing-summary";
import { keepPromptForSignIn } from "@/components/auth/signed-out-actions";
import { OutOfCreditsPrompt } from "@/components/billing/out-of-credits-prompt";
import { SiteFooter } from "./site-footer";
import { WorkspaceSwitcher } from "@/components/workspaces/workspace-switcher";
import { useAccountHint } from "./shell-hints";
import { counted, initials } from "@/components/ui/text";

const ACCOUNT_PAGES = ["/sign-in", "/sign-up", "/forgot-password", "/reset-password"];

// Library is the existing /assets page under the redesign's name.
const primary: NavItem[] = [
  { href: "/", label: "Home", icon: "house" },
  { href: "/brands", label: "Projects", icon: "folder" },
  { href: "/assets", label: "Library", icon: "library" },
  { href: "/styles", label: "Styles", icon: "palette" },
];

export function AppShell({ children, auth }: { children: React.ReactNode; auth: React.ReactNode }) {
  // Landing pages stand alone, without the sidebar. The segment stays "landing" while a sign-in dialog is open over
  // one, when the address already says /sign-in.
  const landing = useSelectedLayoutSegments()[0] === "landing";
  return (
    <AccountSessionProvider>
      <AccountProfileProvider>
        <ToastProvider>
          {landing ? children : <WorkspaceShell>{children}</WorkspaceShell>}
          {auth}
        </ToastProvider>
      </AccountProfileProvider>
    </AccountSessionProvider>
  );
}

/** One full-height sidebar for every page, projects included: brand, New brand, the main pages, and the account at
 * the bottom. There is no bar above the page; the page area beside the sidebar is the scroll container. */
function WorkspaceShell({ children }: { children: React.ReactNode }) {
  const currentPathname = usePathname();
  const { session } = useAccountSession();
  const [projectHeader, setProjectHeader] = useState<ProjectHeader | null>(null);
  const authSegment = useSelectedLayoutSegment("auth");
  const backgroundSegments = useSelectedLayoutSegments();
  // The children slot retains the underlying route during intercepted navigation. A direct load of /sign-in also
  // fills the auth slot, but there the page underneath is the sign-in page itself, so it is not an overlay.
  const background = `/${backgroundSegments.filter((segment) => !segment.startsWith("(")).join("/")}`;
  const intercepted =
    ["(.)sign-in", "sign-in", "(.)sign-up", "sign-up"].includes(authSegment ?? "") && background !== currentPathname;
  const pathname = intercepted ? background : currentPathname;
  const [moreBelow, setMoreBelow] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  const isHome = pathname === "/";
  const projectWorkspace = /^\/brands\/(?:account\/)?[0-9a-f-]{36}(?:\/|$)/i.test(pathname);
  const usesBottomFade = isHome;
  const accountProjectId = /^\/brands\/account\/([0-9a-f-]{36})(?:\/|$)/i.exec(pathname)?.[1]?.toLowerCase();
  // A brand page reports its name and step for the tab title; one that can't be opened reports nothing to name.
  const header =
    accountProjectId &&
    session.status === "ready" &&
    projectHeader?.projectId === accountProjectId &&
    !projectHeader.unavailable
      ? projectHeader
      : null;
  // On the account pages themselves the sidebar doesn't repeat "Sign in" and "Create account" (the card offers both).
  const accountPage = !intercepted && ACCOUNT_PAGES.includes(currentPathname);
  const documentTitle = header ? projectDocumentTitle(header) : null;
  useBrandDocumentTitle(documentTitle);
  const sidebar = useAppSidebar(currentPathname);
  useAccountHint(session.status);
  // Page classes scope each route's existing layout rules.
  const pageClass = projectWorkspace
    ? "concept-project-workspace"
    : pathname === "/sign-in" || pathname === "/sign-up"
      ? "concept-sign-in"
      : isHome
        ? "concept-home"
        : pathname === "/settings"
          ? "concept-settings"
          : pathname === "/assets"
            ? "concept-assets"
            : pathname === "/brands"
              ? "concept-projects"
              : "";

  useEffect(() => {
    const main = mainRef.current;
    if (!usesBottomFade || !main) return;
    const measure = () => setMoreBelow(main.scrollHeight - main.clientHeight - main.scrollTop > 2);
    const observer = new ResizeObserver(measure);
    observer.observe(main);
    if (main.firstElementChild) observer.observe(main.firstElementChild);
    main.addEventListener("scroll", measure, { passive: true });
    measure();
    return () => {
      observer.disconnect();
      main.removeEventListener("scroll", measure);
    };
  }, [usesBottomFade, pathname]);

  return (
    <div
      className={`app-shell concept-shell ${pageClass}`}
      suppressHydrationWarning
      data-sidebar={sidebar.collapsed ? "collapsed" : "expanded"}
      data-drawer={sidebar.drawer ? "open" : undefined}
    >
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <AppSidebar
        sidebar={sidebar}
        pathname={pathname}
        items={primary}
        switcher={<WorkspaceSwitcher />}
        footer={<WorkspaceAccount pathname={currentPathname} activePath={pathname} accountPage={accountPage} />}
      />
      {/* While the drawer is open (below 1024 px) the page behind it is inert. */}
      <div className="workspace-main" inert={sidebar.drawer}>
        <SidebarMenuButton sidebar={sidebar} />
        <AccountAccessNotice />
        <ProjectHeaderContext.Provider value={setProjectHeader}>
          <main id="main-content" ref={mainRef} tabIndex={-1}>
            {children}
            {!isHome && !projectWorkspace && <SiteFooter />}
          </main>
        </ProjectHeaderContext.Provider>
        {isHome && moreBelow && <div className="home-bottom-fade" aria-hidden="true" />}
      </div>
      {session.status === "ready" && <OutOfCreditsPrompt pathname={pathname} />}
    </div>
  );
}

/** Names the tab after the brand and its step while a brand page is open. The route's own title can be written again
 * after this runs (metadata streams in), so a change to <head> puts the brand's title back; leaving the brand restores
 * the route's title. */
function useBrandDocumentTitle(title: string | null) {
  useEffect(() => {
    if (!title) return;
    const previous = document.title;
    const apply = () => {
      if (document.title !== title) document.title = title;
    };
    apply();
    const observer = typeof MutationObserver === "undefined" ? null : new MutationObserver(apply);
    observer?.observe(document.head, { subtree: true, childList: true, characterData: true });
    return () => {
      observer?.disconnect();
      if (document.title === title) document.title = previous;
    };
  }, [title]);
}

/** The bottom of the sidebar. Signed out, the two ways in (except on the account pages, whose card already does).
 * Otherwise Settings and the credits once the account is verified, then the account menu, which also covers checking,
 * signing in and sign-out recovery. The plan and balance are read once here for both the row and the menu. */
function WorkspaceAccount({
  pathname,
  activePath,
  accountPage,
}: {
  pathname: string;
  /** The page shown under any sign-in dialog, for the current-page highlight. */
  activePath: string;
  accountPage: boolean;
}) {
  const { session } = useAccountSession();
  const billing = useBillingSummary();
  // Signed out: the two ways in, Create account (filled) last. Both keep an unsent Home prompt for after sign-in.
  if (session.status === "signed_out")
    return accountPage ? null : (
      <>
        <SidebarLink href="/sign-in" icon="arrow-right" label="Sign in" onClick={keepPromptForSignIn} />
        <SidebarLink href="/sign-up" icon="user" label="Create account" primary onClick={keepPromptForSignIn} />
      </>
    );
  return (
    <>
      {session.status === "ready" && (
        <>
          <SidebarLink
            href="/settings"
            icon="settings"
            label="Settings"
            current={isActiveHref("/settings", activePath)}
          />
          <SidebarCredits
            balance={
              billing.status === "ready"
                ? { credits: creditsLeft(billing.summary), plan: planName(billing.summary) }
                : null
            }
            current={isActiveHref("/plans", activePath)}
          />
        </>
      )}
      <WorkspaceAccountMenu pathname={pathname} billing={billing} />
    </>
  );
}

function WorkspaceAccountMenu({ pathname, billing }: { pathname: string; billing: BillingState }) {
  const { session, refresh, activity } = useAccountSession();
  const signingIn = isSigningIn(activity);
  const signingOut = isSigningOut(activity);
  const signOutUnconfirmed = isSignOutUnconfirmed(activity);
  const notice = sessionView({ status: session.status, activity }).notice;
  const line = notice ? sessionMenuLine(notice) : null;
  const profile = useAccountProfile();
  const signOutFlow = useSignOutFlow();
  const [activityOpen, setActivityOpen] = useState(false);
  const ready = session.status === "ready";
  const checking = session.status === "checking" || (ready && Boolean(profile?.busy) && !profile?.workspace);
  const name = ready ? (profile?.workspace?.saved.values.fullName.trim() ?? "") : "";
  const email = ready ? (profile?.workspace?.saved.email ?? "") : "";
  const monogram = ready && !checking ? (initials(name) ?? (email ? email[0]!.toUpperCase() : null)) : null;
  const checkFailed = (session.status === "error" || session.status === "unavailable") && !signingIn && !signingOut;
  const outOfCredits = billing.status === "ready" && creditsLeft(billing.summary) === 0;

  const summary = signingIn ? (
    <span role="status">{line}</span>
  ) : checking ? (
    <span role="status">Checking your account…</span>
  ) : ready ? (
    <>
      {email && <span className="e-muted">{email}</span>}
      {billing.status === "ready" ? (
        <>
          <span className="e-menu__summary-title">{planName(billing.summary)}</span>
          <span className="e-tabular">
            {counted(creditsLeft(billing.summary), "credit", "credits")} left this month
          </span>
          {outOfCredits && nextCreditsDate(billing.summary) && (
            <span>New credits arrive on {nextCreditsDate(billing.summary)}</span>
          )}
        </>
      ) : billing.status === "failed" ? (
        <span>Your plan can’t be shown right now.</span>
      ) : (
        <span role="status">Checking your plan…</span>
      )}
    </>
  ) : (
    <span>{line}</span>
  );

  // Shown only to admin accounts (docs/admin.md); the server checks every admin request itself.
  const admin = useAdminAccess(session.status === "ready" ? session.userId : null);
  const signOutRow: MenuItem = {
    kind: "action",
    label: signOutLabel(activity),
    icon: "log-out",
    disabled: signingOut,
    onSelect: () => void signOutFlow.start(),
  };
  const items: MenuItem[] = ready
    ? [
        ...(outOfCredits ? [{ kind: "link", label: "See plans", icon: "credit-card", href: "/plans" } as const] : []),
        ...(outOfCredits ? [{ kind: "separator" } as const] : []),
        { kind: "link", label: "Settings", icon: "settings", href: "/settings" },
        ...(outOfCredits ? [] : [{ kind: "link", label: "Plans", icon: "credit-card", href: "/plans" } as const]),
        { kind: "action", label: "Activity", icon: "clock", onSelect: () => setActivityOpen(true) },
        { kind: "link", label: "Help", icon: "info", href: "/help" },
        ...(admin
          ? [{ kind: "link", label: "Admin", icon: "sliders-horizontal", href: "/admin/inspiration" } as const]
          : []),
        { kind: "separator" },
        signOutRow,
      ]
    : [
        ...(checkFailed
          ? [{ kind: "action", label: "Check account", icon: "refresh-cw", onSelect: refresh } as const]
          : []),
        ...(signingOut || signOutUnconfirmed ? [signOutRow] : []),
        ...(checkFailed && !signOutUnconfirmed
          ? [
              {
                kind: "link",
                label: "Sign in",
                icon: "arrow-right",
                href: "/sign-in",
                onClick: (event: React.MouseEvent<HTMLAnchorElement>) => {
                  if (!preparePromptForSignIn()) event.preventDefault();
                },
              } as const,
            ]
          : []),
      ];

  return (
    <>
      <Menu
        align="start"
        className={sidebarAccountMenuClass}
        closeOn={pathname}
        summary={summary}
        items={items}
        trigger={(props) => (
          <SidebarAccountButton
            trigger={props}
            checking={checking}
            avatar={monogram ?? <Icon name="user" size="sm" />}
          />
        )}
      />
      {/* The dialogs open from the menu but live outside the sidebar: below 1024 px the sidebar is a drawer that is
          hidden when closed, and a dialog must stay visible whatever the drawer does. Both only exist after a
          person's action, so they never render on the server. */}
      {activityOpen && createPortal(<ActivityDialog onClose={() => setActivityOpen(false)} />, document.body)}
      {signOutFlow.dialog && createPortal(signOutFlow.dialog, document.body)}
    </>
  );
}
