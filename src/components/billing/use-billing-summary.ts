"use client";

import { useEffect, useState } from "react";
import { billingSummaryResponseSchema, PLAN_CATALOG, type BillingSummary, type PlanId } from "@/domain/billing";
import { accountRequest } from "@/components/workspace/account-api";
import { useAccountSession } from "@/components/workspace/account-session";
import { creditsRenewDate } from "@/components/workspace/credits-message";

export type BillingState =
  { status: "signed_out" | "loading" | "failed"; summary: null } | { status: "ready"; summary: BillingSummary };

/** Sent when work that can spend credits has finished, so every credit count reads the balance again. */
export const CREDITS_CHANGED_EVENT = "embel:credits-changed";

export function notifyCreditsChanged() {
  window.dispatchEvent(new Event(CREDITS_CHANGED_EVENT));
}

/**
 * The plan and credit balance of the workspace the person works in, read once per workspace (and again when
 * `refreshKey` changes). The
 * sidebar shows it on every page, so it is read again after work that may have spent credits
 * (`notifyCreditsChanged`) and when the window comes back (another tab may have spent some). A failed re-read keeps
 * the balance already shown. Credits only, never money.
 */
export function useBillingSummary(refreshKey = 0): BillingState {
  const { session } = useAccountSession();
  const userId = session.status === "ready" ? session.userId : null;
  const workspaceId = session.status === "ready" ? session.workspaceId : undefined;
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
  const key = `${userId}:${workspaceId}:${refreshKey}`;
  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    accountRequest("/api/billing", billingSummaryResponseSchema, { signal: controller.signal, workspaceId }).then(
      ({ billing }) => setLoaded({ key, state: { status: "ready", summary: billing } }),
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
  }, [userId, workspaceId, key, reads]);
  if (!userId) return { status: session.status === "checking" ? "loading" : "signed_out", summary: null };
  return loaded?.key === key ? loaded.state : { status: "loading", summary: null };
}

export const planName = (summary: BillingSummary) => PLAN_CATALOG[summary.planId as PlanId]?.name ?? summary.planId;

export const creditsLeft = (summary: BillingSummary) => Math.max(summary.balance, 0);

/** "December 1": when the next monthly credits arrive, the same day Plans and the out-of-credits message name. */
export function nextCreditsDate(summary: BillingSummary) {
  return creditsRenewDate(summary.periodEnd);
}
