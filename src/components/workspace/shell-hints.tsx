"use client";

import { useEffect } from "react";
import { KIT_PREFIX, PANEL_HINT_KEY } from "./shell-signals";

/**
 * What the shell needs to know before the page runs, so it is laid out once (docs/layout-stability.md). The server
 * renders every page for nobody in particular: sidebar expanded, no account. Three things this browser remembers
 * change that layout, and a script placed first inside the sidebar applies them while the page is still being read,
 * before any of the sidebar or the page beside it can be painted (on a slow connection the HTML arrives in pieces,
 * and a script after the sidebar would run after the sidebar had been shown):
 *
 * - `embel.account`: someone was signed in here last time. The sidebar keeps room for the workspace switcher and
 *   for Settings and the credits (html[data-account], app-sidebar.module.css).
 * - `embel.sidebar`: the person collapsed the sidebar.
 * - `embel.panels`: the brand's side panel was open when it was last seen, so its conversation starts with the
 *   narrow sidebar (and whether the brand's own address opens its brand kit instead).
 *
 * Each is only a memory of the layout, never a statement about access: the account check decides what is shown.
 */
export const ACCOUNT_HINT_KEY = "embel.account";
const SIDEBAR_PREFERENCE_KEY = "embel.sidebar";

/* The same rule as journeyPanelPage (shell-signals.ts), written out for the page's first moment;
   tests/client/shell-hints.test.ts holds the two together. */
export const shellHintScript = `(function(){try{var s=window.localStorage,d=document.documentElement;
if(s.getItem(${JSON.stringify(ACCOUNT_HINT_KEY)})==="1")d.setAttribute("data-account","");
var c=s.getItem(${JSON.stringify(SIDEBAR_PREFERENCE_KEY)})==="collapsed";
var m=/^\\/brands\\/account\\/([0-9a-f-]{36})(\\/.*)?$/i.exec(location.pathname);
if(m){var r=(m[2]||"").replace(/\\/+$/,""),i=m[1].toLowerCase(),p=JSON.parse(s.getItem(${JSON.stringify(PANEL_HINT_KEY)})||"[]");
if(Array.isArray(p)&&p.indexOf(i)>-1&&(r?r.indexOf("/logo/deliverables")!==0:
/[?&]view=strategy(?:&|$)/.test(location.search)||p.indexOf(${JSON.stringify(KIT_PREFIX)}+i)<0))c=true}
if(c){var b=document.currentScript&&document.currentScript.parentElement;
if(b){b.setAttribute("data-collapsed","true");if(b.parentElement)b.parentElement.setAttribute("data-sidebar","collapsed")}}
}catch(e){}})()`;

/** Place as the sidebar's first child. It runs on a full page load only; afterwards React keeps the same layout. */
export function ShellHintScript() {
  return (
    <script
      // An inline script that React renders again in the browser must not run twice (Next.js guide "Preventing
      // flash before hydration"): it is JavaScript in the server's HTML and inert text afterwards.
      type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: shellHintScript }}
    />
  );
}

/** Keeps the account memory in step with the verified account: set once someone is signed in, cleared on sign-out.
 * While the account is being checked, or the check failed, the memory stays as it was. */
export function useAccountHint(status: string) {
  useEffect(() => {
    if (status !== "ready" && status !== "signed_out") return;
    const known = status === "ready";
    document.documentElement.toggleAttribute("data-account", known);
    try {
      if (known) window.localStorage.setItem(ACCOUNT_HINT_KEY, "1");
      else {
        // The remembered brands go with the account: a signed-out page is laid out for nobody in particular.
        window.localStorage.removeItem(ACCOUNT_HINT_KEY);
        window.localStorage.removeItem(PANEL_HINT_KEY);
      }
    } catch {
      // Storage is unavailable: the next visit simply starts without the memory.
    }
  }, [status]);
}
