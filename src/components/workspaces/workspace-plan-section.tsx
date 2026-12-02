"use client";

import { useId, useState } from "react";
import { PLAN_CATALOG, summaryWorkspace, type BillingSummary, type PlanId } from "@/domain/billing";
import { overMemberLimitText } from "@/components/billing/billing-workspace";
import { useBillingSummary } from "@/components/billing/use-billing-summary";
import { Button, ButtonLink } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/feedback";
import { InlineMessage } from "@/components/ui/message";
import { creditsRenewDate } from "@/components/workspace/credits-message";
import type { WorkspaceSectionProps } from "./workspace-settings-panel";
import "@/styles/plans.css";

const count = (value: number) => Math.max(value, 0).toLocaleString("en-US");

/** When the plan renews or ends, or why no credits arrive: one sentence, credits only. */
function renewalSentence(summary: BillingSummary) {
  const workspace = summaryWorkspace(summary);
  const subscription = summary.subscription;
  const date = creditsRenewDate(subscription?.currentPeriodEnd ?? summary.periodEnd);
  if (subscription?.cancelAtPeriodEnd)
    return `The plan ends${date ? ` on ${date}` : ""}. The workspace returns to Free after that.`;
  if (subscription) return date ? `The plan renews on ${date}.` : "The plan renews every month.";
  if (workspace.monthlyCredits === 0) return "Free monthly credits go to each person’s first workspace only.";
  return date ? `New credits arrive on ${date}.` : null;
}

/**
 * Workspace settings, Plan and credits (the panel's `plan` section): the workspace's plan, the credits left this
 * month, its people against the plan's limit and when the credits renew, with the way to the Plans page. Every member
 * sees it; only the owner changes the plan (on the Plans page). Credits only, never money.
 */
export function WorkspacePlanSection({ workspace: shown }: Pick<WorkspaceSectionProps, "workspace">) {
  const titleId = useId();
  const [attempt, setAttempt] = useState(0);
  const billing = useBillingSummary(attempt, shown.id);
  const role = shown.role;
  const summary = billing.status === "ready" ? billing.summary : null;
  const workspace = summary ? summaryWorkspace(summary) : null;
  const planId = summary ? (summary.subscription?.planId ?? summary.planId) : null;
  const plan = planId && Object.hasOwn(PLAN_CATALOG, planId) ? PLAN_CATALOG[planId as PlanId].name : planId;
  const renewal = summary ? renewalSentence(summary) : null;
  const overLimit = workspace ? overMemberLimitText(workspace) : null;
  const loading = <Skeleton shape="title" className="ws-plan__skeleton" />;
  return (
    <section className="e-section ws-plan" aria-labelledby={titleId}>
      <h2 className="e-section__title" id={titleId}>
        Plan and credits
      </h2>
      {billing.status === "failed" ? (
        <InlineMessage
          tone="danger"
          actions={
            <Button size="sm" icon="rotate-ccw" onClick={() => setAttempt((value) => value + 1)}>
              Try again
            </Button>
          }
        >
          This workspace’s plan couldn’t be shown. Check your connection, then try again.
        </InlineMessage>
      ) : (
        <div className="e-setting-row">
          <div className="e-setting-row__text">
            <dl className="ws-plan__stats" aria-busy={summary ? undefined : true}>
              <div className="e-stat">
                <dt className="e-stat__label">Plan</dt>
                <dd className="e-stat__value">{plan ?? loading}</dd>
              </div>
              <div className="e-stat">
                <dt className="e-stat__label">Credits left this month</dt>
                <dd className="e-stat__value">
                  {summary && workspace ? (
                    <>
                      {count(summary.balance)}
                      {workspace.monthlyCredits > 0 && <small> of {count(workspace.monthlyCredits)}</small>}
                    </>
                  ) : (
                    loading
                  )}
                </dd>
              </div>
              <div className="e-stat">
                <dt className="e-stat__label">People</dt>
                <dd className="e-stat__value">
                  {workspace ? (
                    <>
                      {count(workspace.memberCount)}
                      <small> of {count(workspace.maxMembers)}</small>
                    </>
                  ) : (
                    loading
                  )}
                </dd>
              </div>
            </dl>
            {renewal && <p className="e-section__hint">{renewal}</p>}
            {overLimit && <p className="e-section__hint">{overLimit}</p>}
            {role === "member" && <p className="e-section__hint">Only the workspace owner can change the plan.</p>}
          </div>
          <ButtonLink href="/plans" arrow>
            {role === "owner" ? "Change plan" : "See plans"}
          </ButtonLink>
        </div>
      )}
    </section>
  );
}
