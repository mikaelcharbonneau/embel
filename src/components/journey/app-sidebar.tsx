"use client";

import Link from "next/link";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { EmbelMark, Icon, type IconName } from "@/components/ui/icon";
import { useLeave } from "@/components/ui/leave";
import { ShellHintScript } from "@/components/workspace/shell-hints";
import { useJourneyPanelExpected, useJourneyPanelOpen } from "@/components/workspace/shell-signals";
import styles from "./app-sidebar.module.css";
import { counted } from "@/components/ui/text";

export type NavItem = { href: string; label: string; icon: IconName };

export const SIDEBAR_ID = "app-sidebar";
const TOGGLE_ID = "app-sidebar-toggle";
const MENU_BUTTON_ID = "app-sidebar-menu-button";
const PREFERENCE_KEY = "embel.sidebar";
const DESKTOP = "(min-width: 1024px)";

export function isActiveHref(href: string, pathname: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

/* The person's own choice (expanded or collapsed) is kept in this browser. Storage can be unavailable (a private
   window, blocked site data): the choice then lasts for this visit only. */
const preferenceListeners = new Set<() => void>();
let unstoredChoice: boolean | null = null;

function readCollapsed() {
  if (unstoredChoice !== null) return unstoredChoice;
  try {
    return window.localStorage.getItem(PREFERENCE_KEY) === "collapsed";
  } catch {
    return false;
  }
}
function storeCollapsed(collapsed: boolean) {
  try {
    window.localStorage.setItem(PREFERENCE_KEY, collapsed ? "collapsed" : "expanded");
    unstoredChoice = null;
  } catch {
    unstoredChoice = collapsed;
  }
  for (const listener of preferenceListeners) listener();
}
function subscribePreference(listener: () => void) {
  preferenceListeners.add(listener);
  const fromOtherTab = (event: StorageEvent) => {
    if (event.key === PREFERENCE_KEY || event.key === null) listener();
  };
  window.addEventListener("storage", fromOtherTab);
  return () => {
    preferenceListeners.delete(listener);
    window.removeEventListener("storage", fromOtherTab);
  };
}

function subscribeDesktop(listener: () => void) {
  if (typeof window.matchMedia !== "function") return () => undefined;
  const query = window.matchMedia(DESKTOP);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}
const readDesktop = () => (typeof window.matchMedia === "function" ? window.matchMedia(DESKTOP).matches : true);

export type AppSidebarState = ReturnType<typeof useAppSidebar>;

/**
 * The sidebar's width and, below 1024 px, its drawer. The server renders it expanded; the stored choice applies
 * before the first paint (shell-hints.tsx) and again here once the page is running. While the conversation's side panel is open the sidebar narrows by itself, unless the person
 * widened it by hand since the panel opened; that hand-made choice ends when the panel opens or closes again.
 */
export function useAppSidebar(pathname: string) {
  const storedCollapsed = useSyncExternalStore(subscribePreference, readCollapsed, () => false);
  const desktop = useSyncExternalStore(subscribeDesktop, readDesktop, () => true);
  // A brand whose panel was open when it was last seen starts narrow, before its conversation has loaded.
  const panelReported = useJourneyPanelOpen();
  const panelExpected = useJourneyPanelExpected(pathname);
  const panelOpen = panelReported || panelExpected;
  const [panelChoice, setPanelChoice] = useState<boolean | null>(null);
  const [choiceFor, setChoiceFor] = useState(panelOpen);
  if (choiceFor !== panelOpen) {
    setChoiceFor(panelOpen);
    setPanelChoice(null);
  }
  const collapsed = panelOpen ? (panelChoice ?? true) : storedCollapsed;

  // Following a link closes the drawer; so does widening the window past the drawer's breakpoint.
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerPath, setDrawerPath] = useState(pathname);
  if (drawerPath !== pathname) {
    setDrawerPath(pathname);
    setDrawerOpen(false);
  }
  if (drawerOpen && desktop) setDrawerOpen(false);
  const drawer = drawerOpen && !desktop;

  // Escape closes the drawer wherever focus is, unless something inside it (the account menu, a dialog) used it first.
  useEffect(() => {
    if (!drawer) return;
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (event.target instanceof Element && event.target.closest("dialog")) return;
      event.preventDefault();
      setDrawerOpen(false);
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [drawer]);

  // Opening the drawer moves focus into it; closing it brings focus back to "Open the menu".
  const wasDrawer = useRef(false);
  useEffect(() => {
    if (drawer) document.getElementById(TOGGLE_ID)?.focus();
    else if (wasDrawer.current) {
      const active = document.activeElement;
      if (!active || active === document.body || document.getElementById(SIDEBAR_ID)?.contains(active))
        document.getElementById(MENU_BUTTON_ID)?.focus();
    }
    wasDrawer.current = drawer;
  }, [drawer]);

  return {
    collapsed,
    /** Collapsed to the icon strip on screen (only at desktop width). */
    iconOnly: collapsed && desktop,
    drawer,
    openDrawer: () => setDrawerOpen(true),
    closeDrawer: () => setDrawerOpen(false),
    toggle: () => {
      if (drawer) setDrawerOpen(false);
      else if (panelOpen) setPanelChoice(!collapsed);
      else storeCollapsed(!collapsed);
    },
  };
}

const SidebarContext = createContext({ iconOnly: false });

/** Whether the sidebar shows only its icon strip, for rows placed in it from elsewhere (the workspace switcher). */
export function useSidebarIconOnly() {
  return useContext(SidebarContext).iconOnly;
}

/** The dimmed layer behind the drawer. It fades in with the drawer, and a copy fades out while the drawer leaves. */
function DrawerScrim({ onClick }: { onClick: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLeave(ref, { to: "fade", slow: true, inPlace: true, keepLayer: true });
  return (
    <div ref={ref} className={`e-enter-fade e-enter-fade--slow ${styles.scrim}`} aria-hidden="true" onClick={onClick} />
  );
}

/**
 * The app's full-height sidebar: the Embel mark, New brand, the main pages, and at the bottom the account area the
 * shell passes in. It is mounted once and stays the same element on every page. Below 1024 px it is a drawer.
 */
export function AppSidebar({
  sidebar,
  pathname,
  items,
  switcher,
  footer,
}: {
  sidebar: AppSidebarState;
  pathname: string;
  items: readonly NavItem[];
  /** The workspace switcher: a row under the brand, while someone is signed in. */
  switcher?: ReactNode;
  footer: ReactNode;
}) {
  const { collapsed, iconOnly, drawer, closeDrawer, toggle } = sidebar;
  const toggleLabel = drawer ? "Close the menu" : collapsed ? "Open the sidebar" : "Collapse the sidebar";
  // Following a link in the drawer closes it, also for the page already shown. Only clicks inside the sidebar itself
  // count, not those in a dialog it opened elsewhere in the page.
  const onClick = (event: MouseEvent<HTMLElement>) => {
    const target = event.target;
    if (drawer && target instanceof Element && event.currentTarget.contains(target) && target.closest("a[href]"))
      closeDrawer();
  };
  return (
    <SidebarContext.Provider value={{ iconOnly }}>
      {drawer && <DrawerScrim onClick={closeDrawer} />}
      {/* shell-hints.tsx may set data-collapsed before the page runs; this render then agrees with it. */}
      <header
        id={SIDEBAR_ID}
        className={styles.sidebar}
        suppressHydrationWarning
        data-collapsed={collapsed || undefined}
        data-drawer={drawer || undefined}
        onClick={onClick}
      >
        <ShellHintScript />
        <div className={styles.top}>
          <Link href="/" className={styles.brand} aria-label="Embel home" title={iconOnly ? "Embel home" : undefined}>
            <EmbelMark />
            <span className={styles.word} aria-hidden="true" translate="no">
              Embel
            </span>
          </Link>
          <button
            id={TOGGLE_ID}
            type="button"
            className={`e-icon-button e-icon-button--quiet e-icon-button--sm ${styles.iconButton}`}
            aria-label={toggleLabel}
            title={toggleLabel}
            aria-expanded={drawer || !collapsed}
            aria-controls={SIDEBAR_ID}
            onClick={toggle}
          >
            <Icon name={drawer || !collapsed ? "panel-left-close" : "panel-left-open"} />
          </button>
        </div>
        {/* The switcher's place is kept while a signed-in person's workspaces load (app-sidebar.module.css). */}
        <div className={styles.switcherSlot}>{switcher}</div>
        <Link
          href="/"
          className={`e-button e-button--secondary e-button--sm ${styles.newBrand}`}
          title={iconOnly ? "New brand" : undefined}
        >
          <Icon name="plus" />
          <span className={styles.label}>New brand</span>
        </Link>
        <nav className={styles.nav} aria-label="Main navigation">
          <ul>
            {items.map((item) => (
              <li key={item.href}>
                <SidebarLink {...item} current={isActiveHref(item.href, pathname)} />
              </li>
            ))}
            {/* Further pages (such as Tools, once it exists) follow Library here. */}
          </ul>
        </nav>
        <div className={styles.foot}>{footer}</div>
      </header>
    </SidebarContext.Provider>
  );
}

/** Below 1024 px the sidebar is hidden; this button at the top left of the page opens it as a drawer. */
export function SidebarMenuButton({ sidebar }: { sidebar: AppSidebarState }) {
  return (
    <button
      id={MENU_BUTTON_ID}
      type="button"
      className={`e-icon-button e-icon-button--outlined e-icon-button--sm ${styles.iconButton} ${styles.menuButton}`}
      aria-label="Open the menu"
      title="Open the menu"
      aria-expanded={sidebar.drawer}
      aria-controls={SIDEBAR_ID}
      onClick={sidebar.openDrawer}
    >
      <Icon name="panel-left-open" />
    </button>
  );
}

/** One row of the sidebar: an icon and a label, which stays the accessible name when only the icon shows. */
export function SidebarLink({
  href,
  icon,
  label,
  current = false,
  primary = false,
  onClick,
}: NavItem & {
  current?: boolean;
  /** The one filled action at the bottom of the sidebar (Create account). */
  primary?: boolean;
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  const { iconOnly } = useContext(SidebarContext);
  return (
    <Link
      href={href}
      className={primary ? `e-button e-button--primary e-button--sm ${styles.primary}` : `e-focus-inset ${styles.row}`}
      aria-current={current ? "page" : undefined}
      title={iconOnly ? label : undefined}
      onClick={onClick}
    >
      <Icon name={icon} />
      <span className={styles.label}>{label}</span>
    </Link>
  );
}

/** The credits row: "112 credits left" and the plan, or the number alone in the icon strip. Credits only, never
 * money; until the balance is known it shows no number. */
export function SidebarCredits({
  balance,
  current,
}: {
  balance: { credits: number; plan: string } | null;
  current: boolean;
}) {
  const { iconOnly } = useContext(SidebarContext);
  const credits = balance?.credits.toLocaleString("en-US");
  const left = balance ? `${counted(balance.credits, "credit", "credits")} left` : "Credits";
  const name = balance ? `${left}, ${balance.plan} plan` : "Plans and credits";
  return (
    <Link
      href="/plans"
      className={`e-focus-inset ${styles.row}`}
      aria-label={name}
      title={iconOnly ? name : undefined}
      aria-current={current ? "page" : undefined}
    >
      {/* In the icon strip the number stands in for the icon. */}
      <Icon name="zap" className={balance ? styles.creditsIcon : undefined} />
      {balance && (
        <span className={`e-tabular ${styles.number}`} aria-hidden="true">
          {credits}
        </span>
      )}
      <span className={`e-tabular ${styles.label}`}>{left}</span>
      {balance && <span className={styles.plan}>{balance.plan}</span>}
    </Link>
  );
}

/** The account row that opens the account menu upward. Spread the menu's trigger props onto it. */
export function SidebarAccountButton({
  trigger,
  checking,
  avatar,
}: {
  trigger: {
    "aria-haspopup": "menu";
    "aria-expanded": boolean;
    "aria-controls": string;
    onClick: () => void;
    ref: RefObject<HTMLButtonElement | null>;
  };
  checking: boolean;
  avatar: ReactNode;
}) {
  const { iconOnly } = useContext(SidebarContext);
  const name = checking ? "Account menu, checking your account" : "Account menu";
  return (
    <button
      {...trigger}
      type="button"
      className={`e-focus-inset ${styles.row}`}
      data-account-menu-trigger=""
      aria-label={name}
      aria-busy={checking || undefined}
      title={iconOnly ? name : undefined}
    >
      <span className={`e-avatar ${styles.avatar}`}>{avatar}</span>
      <span className={styles.label}>Account</span>
      <Icon name="chevron-up" size="sm" className={styles.chevron} />
    </button>
  );
}

/** The class for the account menu's anchor: full width, opening upward. */
export const sidebarAccountMenuClass = styles.account;
