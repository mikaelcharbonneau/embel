"use client";

import { useEffect, useState } from "react";
import { PLAN_CATALOG, type BillingSummary, type PlanId } from "@/domain/billing";
import { useAccountSession } from "@/components/workspace/account-session";
import { creditsRenewDate } from "@/components/workspace/credits-message";
import { readBillingSummary, sessionWorkspace } from "./billing-workspace";

export type BillingState =
  { status: "signed_out" | "loading" | "failed"; summary: null } | { status: "ready"; summary: BillingSummary };

/** Sent when work that can spend credits has finished, so every credit count reads the balance again. */
export const CREDITS_CHANGED_EVENT = "embel:credits-changed";

export function notifyCreditsChanged() {
  window.dispatchEvent(new Event(CREDITS_CHANGED_EVENT));
}

/**
 * A workspace's plan and credit balance: `workspaceId`'s, else the workspace the browser acts in. Read once per
 * workspace (a switch to another workspace reads that one's), and again when `refreshKey` changes.
 * The sidebar shows it on every page, so it is read again after work that may have spent credits
 * (`notifyCreditsChanged`) and when the window comes back (another tab or another member may have spent some).
 * A failed re-read keeps the balance already shown. Credits only, never money.
 */
export function useBillingSummary(refreshKey = 0, workspaceId?: string): BillingState {
  const { session } = useAccountSession();
  const account = session.status === "ready" ? session : null;
  const workspace = account ? (workspaceId ?? sessionWorkspace(account).id) : null;
  const [loaded, setLoaded] = useState<{ key: string; state: BillingState } | null>(null);
  const [reads, setReads] = useState(0);
  useEffect(() => {
    const again = () => {
      if (document.visibilityState === "visible") setReads((count) => count + 1);
    };
    window.addEventListener(CREDITS_CHANGED_EVENT, again);
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener(CREDITS_CHANGED_EVENT, again);
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, []);
  // Another workspace (a switch, another account) never shows what the previous one read.
  const key = `${workspace}:${refreshKey}`;
  useEffect(() => {
    if (!workspace) return;
    const controller = new AbortController();
    readBillingSummary(controller.signal, workspaceId).then(
      (summary) => setLoaded({ key, state: { status: "ready", summary } }),
      () => {
        if (controller.signal.aborted) return;
        setLoaded((current) =>
          current?.key === key && current.state.status === "ready"
            ? current
            : { key, state: { status: "failed", summary: null } },
        );
      },
    );
    return () => controller.abort();
  }, [workspace, workspaceId, key, reads]);
  if (!workspace) return { status: session.status === "checking" ? "loading" : "signed_out", summary: null };
  return loaded?.key === key ? loaded.state : { status: "loading", summary: null };
}

export const planName = (summary: BillingSummary) => PLAN_CATALOG[summary.planId as PlanId]?.name ?? summary.planId;

export const creditsLeft = (summary: BillingSummary) => Math.max(summary.balance, 0);

/** "December 1": when the next monthly credits arrive, the same day Plans and the out-of-credits message name. */
export function nextCreditsDate(summary: BillingSummary) {
  return creditsRenewDate(summary.periodEnd);
}
