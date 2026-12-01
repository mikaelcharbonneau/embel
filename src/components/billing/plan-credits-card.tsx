"use client";

import { useEffect, useState } from "react";
import { PLAN_CATALOG, summaryWorkspace, type BillingSummary, type PlanId } from "@/domain/billing";
import { useAccountSession } from "@/components/workspace/account-session";
import { Button, ButtonLink } from "@/components/ui/button";
import { InlineMessage } from "@/components/ui/message";
import { Skeleton } from "@/components/ui/feedback";
import { creditsRenewDate } from "@/components/workspace/credits-message";
import { readBillingSummary, sessionWorkspace } from "./billing-workspace";

/** The day the monthly credits renew, as the rest of the app words it. */
const renewalDate = creditsRenewDate;

/** Settings: the plan of the workspace the person is in and the credits left this month, with the way to the
 * Plans page. Credits only, never money. */
export function PlanCreditsCard() {
  const { session } = useAccountSession();
  const workspaceId = session.status === "ready" ? sessionWorkspace(session).id : null;
  // What was read, with the workspace it is about: another workspace's plan is never shown.
  const [loaded, setLoaded] = useState<{ workspaceId: string; summary: BillingSummary } | null>(null);
  const summary = loaded && loaded.workspaceId === workspaceId ? loaded.summary : null;
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!workspaceId) return;
    const controller = new AbortController();
    readBillingSummary(controller.signal).then(
      (billing) => {
        setLoaded({ workspaceId, summary: billing });
        setFailed(false);
      },
      () => {
        if (!controller.signal.aborted) setFailed(true);
      },
    );
    return () => controller.abort();
  }, [workspaceId, attempt]);
  if (!workspaceId) return null;
  const plan = summary ? (PLAN_CATALOG[summary.planId as PlanId]?.name ?? summary.planId) : null;
  // The workspace's own allowance: 0 on Free for a workspace other than a person's first.
  const monthly = summary ? summaryWorkspace(summary).monthlyCredits || null : null;
  const renews = summary ? renewalDate(summary.periodEnd) : null;
  return (
    <section className="e-section" aria-labelledby="plan-credits-title">
      <h2 className="e-section__title" id="plan-credits-title">
        Plan and credits
      </h2>
      {failed && !summary ? (
        <InlineMessage
          tone="danger"
          actions={
            <Button
              size="sm"
              icon="rotate-ccw"
              onClick={() => {
                setFailed(false);
                setAttempt((value) => value + 1);
              }}
            >
              Try again
            </Button>
          }
        >
          Your plan couldn’t be shown. Check your connection, then try again.
        </InlineMessage>
      ) : (
        <div className="e-setting-row sg-plan">
          <div className="e-setting-row__text">
            <dl className="sg-plan__stats" aria-busy={summary ? undefined : true}>
              <div className="e-stat">
                <dt className="e-stat__label">Plan</dt>
                <dd className="e-stat__value">{plan ?? <Skeleton shape="title" className="sg-plan__skeleton" />}</dd>
              </div>
              <div className="e-stat">
                <dt className="e-stat__label">Credits left this month</dt>
                <dd className="e-stat__value">
                  {summary ? (
                    <>
                      {Math.max(summary.balance, 0).toLocaleString("en-US")}
                      {monthly !== null && <small> of {monthly.toLocaleString("en-US")}</small>}
                    </>
                  ) : (
                    <Skeleton shape="title" className="sg-plan__skeleton sg-plan__skeleton--wide" />
                  )}
                </dd>
              </div>
            </dl>
            {renews && <p className="e-section__hint">New credits arrive on {renews}.</p>}
          </div>
          <ButtonLink href="/plans" arrow>
            See plans
          </ButtonLink>
        </div>
      )}
    </section>
  );
}
