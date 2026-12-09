"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  billingRedirectResponseSchema,
  formatMonthlyPrice,
  PLAN_CATALOG,
  PLAN_MAX_MEMBERS,
  PLAN_MONTHLY_CREDITS,
  planMaxMembers,
  summaryWorkspace,
  type BillingSummary,
  type PlanId,
} from "@/domain/billing";
import { COMPLETE_BRAND_CREDITS, COMPLETE_BRAND_CREDITS_REQUIRED, STEP_CREDITS } from "@/domain/step-credits";
import { Button, ButtonLink } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/feedback";
import { Icon } from "@/components/ui/icon";
import { InlineMessage } from "@/components/ui/message";
import { creditsRenewDate } from "@/components/workspace/credits-message";
import { accountRequest, AccountRequestError } from "@/components/workspace/account-api";
import { useAccountSession, type VerifiedAccount } from "@/components/workspace/account-session";
import {
  overMemberLimitText,
  readBillingSummary,
  useSessionWorkspace,
  type SessionWorkspace,
} from "./billing-workspace";
import {
  initialPlansMode,
  plansModeReducer,
  plansOpening,
  type PlanAttempt,
  type PlanChoice,
  type PlansConfirmation,
  type PlansModeEvent,
} from "./plans-mode";
import "@/styles/plans.css";

export type PlansReturnState = "checkout_success" | "checkout_cancelled" | "portal_updated" | null;

const ORDER: PlanId[] = ["free", "pro", "studio"];
/** The one plan the page recommends to someone on Free or signed out. */
const RECOMMENDED: PlanId = "pro";

/** Renewal dates read like the out-of-credits message in a step ("December 1", in UTC), so both show the same
 * day for the same credit period. */
const renewalDate = creditsRenewDate;

const credits = (value: number) => Math.max(value, 0).toLocaleString("en-US");

type BillingAction = "checkout" | "portal";

/** The server refused because the person is no longer this workspace's owner (`workspace_owner_required`). */
function ownerRequired(error: unknown) {
  const code: string | undefined = error instanceof AccountRequestError ? error.code : undefined;
  return code === "workspace_owner_required";
}

/** What the page says after a request fails. Never a cost estimate. */
export function billingErrorMessage(error: unknown, action: BillingAction = "checkout") {
  const opened = action === "checkout" ? "Checkout couldn’t open" : "The plan settings couldn’t open";
  const nothing = action === "checkout" ? "Nothing was charged." : "Nothing was changed.";
  if (error instanceof AccountRequestError) {
    // Another request for this workspace (a second tab, a double press) is opening Checkout right now.
    if (error.code === "checkout_opening")
      return "Checkout is already opening for this workspace. Try again in a moment.";
    if (ownerRequired(error)) return "Only the workspace owner can change the plan.";
    if (error.status === 409) return "This workspace already has a paid plan. Use Manage plan to change or cancel it.";
    if (error.status === 401) return "Your session ended. Sign in again to continue.";
    if (error.status === 403) return "This request was blocked. Reload the page and try again.";
    if (error.status === 404) return "There’s no paid plan to manage on this workspace yet.";
    if (error.status === 503) return `${opened} because payments are unavailable right now. ${nothing}`;
  }
  return `${opened}. ${nothing}`;
}

/** Checkout was refused because an earlier payment is still being confirmed (the server's `billing_pending`).
 * That is not a failure of this press and nothing the person did wrong. */
export function paymentPending(error: unknown) {
  const code: string | undefined = error instanceof AccountRequestError ? error.code : undefined;
  return code === "billing_pending";
}
/** The server's sentence for `billing_pending`. */
const PAYMENT_PENDING = "A plan payment is still being confirmed. Check again in a few minutes.";

/** Only a failure that a second press can fix offers Try again. */
function retryable(error: unknown) {
  if (error instanceof AccountRequestError && error.code === "checkout_opening") return true;
  return !(error instanceof AccountRequestError) || ![401, 403, 404, 409].includes(error.status);
}

export function PlansWorkspace({ returnState = null }: { returnState?: PlansReturnState }) {
  const { session } = useAccountSession();
  const workspace = useSessionWorkspace();
  let body: ReactNode;
  if (session.status === "ready" && workspace)
    body = (
      <OwnedPlans
        key={`${workspace.id}:${session.generation}`}
        account={session}
        workspace={workspace}
        returnState={returnState}
      />
    );
  else if (session.status === "signed_out") body = <PlanGrid view={{ kind: "signed_out" }} />;
  else if (session.status === "checking") body = <LoadingPlans checking />;
  else
    body = (
      <>
        <InlineMessage tone="danger">
          Your account can’t be checked right now. Check your connection and try again.
        </InlineMessage>
        <PlanGrid view={{ kind: "unavailable" }} />
      </>
    );
  return (
    <div className="e-container e-page plans-page">
      <h1 className="plans-title">Plans</h1>
      {body}
      <CreditPrices />
      <p className="plans-footnote">
        Prices are in US dollars, billed monthly. Taxes are added at checkout where they apply. Payments are processed
        by Stripe through Link, which handles receipts and billing support. Each workspace has its own plan, and only
        its owner can change it. Cancel anytime with Cancel plan; the plan stays active until the end of the period paid
        for.
      </p>
    </div>
  );
}

/**
 * The plan and credits while they load, at the size they will have (docs/layout-stability.md): the same three
 * numbers and the renewal sentence. Before the account is known (`checking`), the workspace line and the summary
 * show only in a browser that was signed in last time, since a signed-out visitor gets neither.
 */
function LoadingPlans({ checking = false }: { checking?: boolean }) {
  const accountOnly = checking ? " plans-account-only" : "";
  return (
    <>
      {checking && (
        <p className="plans-workspace plans-account-only" aria-hidden="true">
          <Skeleton shape="line" className="plans-workspace__skeleton" />
        </p>
      )}
      <div
        className={`e-card e-card--pad plans-summary${accountOnly}`}
        role="status"
        aria-label="Loading this workspace’s plan"
        aria-busy="true"
      >
        <div className="plans-summary__stats">
          <div className="e-stat">
            <span className="e-stat__label">Plan</span>
            <Skeleton shape="title" className="plans-summary__skeleton" />
          </div>
          <div className="e-stat">
            <span className="e-stat__label">Credits left this month</span>
            <Skeleton shape="title" className="plans-summary__skeleton plans-summary__skeleton--short" />
          </div>
          <div className="e-stat">
            <span className="e-stat__label">People</span>
            <Skeleton shape="title" className="plans-summary__skeleton" />
          </div>
        </div>
        <Skeleton shape="line" className="plans-summary__detail-skeleton" />
      </div>
      <PlanGrid view={{ kind: "loading" }} />
    </>
  );
}

type Attempt = PlanAttempt;
/** How many times the page looks for the subscription after Checkout, 2 seconds apart. */
const CONFIRMATION_CHECKS = 15;

function OwnedPlans({
  account,
  workspace: current,
  returnState,
}: {
  account: VerifiedAccount;
  /** The workspace the page shows (the one the browser acts in) and the person's role in it. */
  workspace: SessionWorkspace;
  returnState: PlansReturnState;
}) {
  const [summary, setSummary] = useState<BillingSummary | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [reload, setReload] = useState(0);
  const [mode, setMode] = useState(() => initialPlansMode(returnState === "checkout_success"));
  // The same value, readable in the turn it was set: a second press in that turn sees the first request.
  const latestMode = useRef(mode);
  const dispatch = useCallback((event: PlansModeEvent) => {
    const before = latestMode.current;
    latestMode.current = plansModeReducer(before, event);
    if (latestMode.current !== before) setMode(latestMode.current);
    return latestMode.current !== before;
  }, []);
  const busy = plansOpening(mode);
  const failure = mode.request.kind === "failed" ? mode.request : null;
  const currentPlan = summary?.subscription?.planId ?? null;

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    const check = async () => {
      try {
        const billing = await readBillingSummary(controller.signal, current.id);
        if (controller.signal.aborted) return;
        setSummary(billing);
        setLoadError(false);
        // After Checkout, Stripe confirms the payment to our server within seconds.
        const checksLeft =
          returnState === "checkout_success" && !billing.subscription && attempts < CONFIRMATION_CHECKS;
        dispatch({ type: "billing_read", subscribed: Boolean(billing.subscription), checksLeft });
        if (checksLeft) {
          attempts += 1;
          timer = setTimeout(check, 2000);
        }
      } catch {
        if (!controller.signal.aborted) {
          setLoadError(true);
          dispatch({ type: "billing_read_failed" });
        }
      }
    };
    void check();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [returnState, reload, dispatch, current.id]);

  useEffect(() => {
    // Back from Stripe, a browser may show this page exactly as it was left, with the pressed button
    // still busy. Nothing is opening any more, and the plan may have changed meanwhile.
    const restored = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      dispatch({ type: "page_restored" });
      setReload((value) => value + 1);
    };
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, [dispatch]);

  const choose = useCallback(
    async (plan: PlanId, action: PlanChoice) => {
      if (!dispatch({ type: "open_started", attempt: { plan, action } })) return;
      try {
        // Manage opens the portal home; another paid plan opens straight on that change.
        // Cancel opens straight on cancelling the current plan at the end of its paid period.
        const body =
          action === "cancel"
            ? { action: "cancel" as const }
            : action === "checkout" || (plan !== "free" && plan !== currentPlan)
              ? { plan }
              : {};
        const { url } = await accountRequest(
          action === "checkout" ? "/api/billing/checkout" : "/api/billing/portal",
          billingRedirectResponseSchema,
          {
            method: "POST",
            body,
            expectedOwnerId: account.userId,
            workspaceId: current.id,
            signal: new AbortController().signal,
          },
        );
        window.location.assign(url);
      } catch (cause) {
        // Refused for this person (for example no longer the workspace's owner, after ownership moved in the
        // meantime): read the plan again, which then shows it read-only.
        if (cause instanceof AccountRequestError && cause.status === 403) setReload((value) => value + 1);
        if (action === "checkout" && paymentPending(cause)) dispatch({ type: "payment_pending" });
        else
          dispatch({
            type: "open_failed",
            message: billingErrorMessage(cause, action === "checkout" ? "checkout" : "portal"),
            retry: retryable(cause),
            signIn: cause instanceof AccountRequestError && cause.status === 401,
          });
      }
    },
    [account.userId, current.id, currentPlan, dispatch],
  );

  const plan = summary ? planOf(summary) : null;
  const workspace = summary ? summaryWorkspace(summary) : null;
  // Only the owner changes the plan; a member sees the same page read-only (the server refuses a member either way).
  const manage = current.role !== "member";
  // A plan bought in the iPhone or iPad app is changed and cancelled with Apple, never here (docs/apple-billing.md).
  const apple = summary?.store === "apple";
  // The same for a plan bought in the Android app with Google Play (docs/google-billing.md).
  const google = summary?.store === "google";
  const store = apple || google;
  const monthly = summary && plan ? workspaceMonthlyCredits(summary, plan) : null;
  const outOfCredits = summary !== null && summary.balance <= 0;
  // Shown beside the plan in every state, out of credits included.
  const overLimit = summary?.workspace ? overMemberLimitText(summary.workspace) : null;
  const nextStep = plan && manage && !store ? upgradeFrom(plan, Boolean(summary?.subscription)) : null;
  const checkAgain = () => {
    if (dispatch({ type: "check_again" })) setReload((value) => value + 1);
  };

  return (
    <>
      {workspace?.name ? (
        <p className="plans-workspace">
          For <strong className="plans-workspace__name">{workspace.name}</strong>
        </p>
      ) : !summary && !loadError && !failure ? (
        // The line's place while the plan is read, so the plans below do not move when it arrives.
        <p className="plans-workspace" aria-hidden="true">
          <Skeleton shape="line" className="plans-workspace__skeleton" />
        </p>
      ) : null}
      {failure && (
        <InlineMessage
          tone="danger"
          actions={
            failure.retry ? (
              <Button
                size="sm"
                icon="rotate-ccw"
                loading={busy !== null}
                onClick={() => void choose(failure.attempt.plan, failure.attempt.action)}
              >
                Try again
              </Button>
            ) : failure.signIn ? (
              <ButtonLink size="sm" href="/sign-in">
                Sign in
              </ButtonLink>
            ) : undefined
          }
        >
          {failure.message}
        </InlineMessage>
      )}
      {returnState !== "checkout_success" && mode.confirmation !== "none" ? (
        // Checkout was refused while an earlier payment is being confirmed: said plainly, not as an error.
        <InlineMessage
          actions={
            // Left out while the plan itself can't be shown: that message has its own Try again.
            !loadError && (
              <Button size="sm" icon="rotate-ccw" loading={mode.confirmation === "waiting"} onClick={checkAgain}>
                Check again
              </Button>
            )
          }
        >
          {PAYMENT_PENDING}
        </InlineMessage>
      ) : (
        <ReturnNotice
          returnState={returnState}
          confirmation={mode.confirmation}
          summary={summary}
          onCheckAgain={loadError ? undefined : checkAgain}
        />
      )}
      {loadError && (
        <InlineMessage
          tone="danger"
          actions={
            <Button size="sm" icon="rotate-ccw" onClick={() => setReload((value) => value + 1)}>
              Try again
            </Button>
          }
        >
          This workspace’s plan can’t be shown right now. Check your connection and try again.
        </InlineMessage>
      )}
      {apple && (
        <InlineMessage live={false}>
          This workspace’s plan is paid through Apple. Change or cancel it in Settings on the iPhone or iPad that bought
          it: tap your name, then Subscriptions.
        </InlineMessage>
      )}
      {google && (
        <InlineMessage live={false}>
          This workspace’s plan is paid through Google Play. Change or cancel it in the Google Play Store app on
          Android: tap your profile picture, then Payments &amp; subscriptions, then Subscriptions.
        </InlineMessage>
      )}
      {summary?.subscription?.status === "past_due" && (
        <InlineMessage tone="warning" live={false}>
          {apple
            ? "The last payment through Apple didn’t go through. Apple is trying again; updating the payment method in the Apple account that pays keeps the plan."
            : google
              ? "The last payment through Google Play didn’t go through. Google is trying again; updating the payment method in Google Play keeps the plan."
              : manage
                ? "The last payment for this workspace didn’t go through. Update the payment method in Manage plan to keep the plan."
                : "The last payment for this workspace didn’t go through. The workspace owner can update the payment method to keep the plan."}
        </InlineMessage>
      )}
      {summary && plan && outOfCredits ? (
        <InlineMessage
          live={false}
          className="plans-out-of-credits"
          actions={
            nextStep ? (
              <Button
                variant="primary"
                size="sm"
                loading={busy?.plan === nextStep.plan && busy.action === nextStep.action}
                disabled={busy !== null && !(busy.plan === nextStep.plan && busy.action === nextStep.action)}
                onClick={() => void choose(nextStep.plan, nextStep.action)}
              >
                {nextStep.label}
              </Button>
            ) : undefined
          }
        >
          {outOfCreditsText(monthly ?? 0, renewalDate(summary.periodEnd))}
        </InlineMessage>
      ) : summary && plan ? (
        <CurrentPlan summary={summary} plan={plan} monthly={monthly ?? 0} />
      ) : !loadError ? (
        <LoadingPlans />
      ) : null}
      {summary && plan && !manage && (
        <InlineMessage live={false}>Only the workspace owner can change the plan.</InlineMessage>
      )}
      {summary && plan && overLimit && <InlineMessage live={false}>{overLimit}</InlineMessage>}
      {summary && plan ? (
        <PlanGrid
          view={{
            kind: "owned",
            summary,
            plan,
            manage: manage && !store,
            busy,
            onChoose: (id, action) => void choose(id, action),
          }}
        />
      ) : loadError ? (
        <PlanGrid view={{ kind: "unavailable" }} />
      ) : null}
    </>
  );
}

/** The plan the workspace is on: a live subscription's plan, otherwise the workspace's own. */
function planOf(summary: BillingSummary): PlanId {
  const id = summary.subscription?.planId ?? summary.planId;
  return id in PLAN_CATALOG ? (id as PlanId) : "free";
}

function monthlyCredits(summary: BillingSummary | null, plan: PlanId) {
  return summary?.plans.find((item) => item.id === plan)?.monthlyCredits ?? PLAN_MONTHLY_CREDITS[plan];
}

/** The credits this workspace receives each month on a plan: Free gives them only to each person's first
 * workspace. */
function workspaceMonthlyCredits(summary: BillingSummary, plan: PlanId) {
  return plan === "free" && !summaryWorkspace(summary).freeAllowance ? 0 : monthlyCredits(summary, plan);
}

/** Why a workspace on Free has no monthly credits. */
const NO_FREE_ALLOWANCE = "Free monthly credits go to each person’s first workspace only.";

/** A zero balance in one sentence, with the renewal date and what is kept. */
function outOfCreditsText(monthly: number, date: string | null) {
  if (monthly === 0) return `This workspace has no credits on Free. ${NO_FREE_ALLOWANCE}`;
  return `This workspace has used this month’s ${credits(monthly)} credits.${date ? ` New credits arrive on ${date}.` : ""} Your work is saved.`;
}

/** "1 person", "Up to 3 people": how many people a plan allows in a workspace, counting the owner. */
function peopleText(count: number) {
  return count === 1 ? "1 person" : `Up to ${count.toLocaleString("en-US")} people`;
}

/** A switch to a smaller plan that waits for the renewal: the plan's name and the day it starts. */
function pendingPlan(summary: BillingSummary | null) {
  const subscription = summary?.subscription;
  const id = subscription?.pendingPlanId;
  if (!subscription || !id || subscription.cancelAtPeriodEnd || !Object.hasOwn(PLAN_CATALOG, id)) return null;
  return {
    id: id as PlanId,
    name: PLAN_CATALOG[id as PlanId].name,
    date: renewalDate(subscription.currentPeriodEnd),
    monthly: monthlyCredits(summary, id as PlanId),
  };
}

/** The next plan up and how to reach it: Checkout from Free, the portal from a paid plan. */
function upgradeFrom(plan: PlanId, subscribed: boolean) {
  if (plan === "studio") return null;
  const next: PlanId = plan === "free" ? "pro" : "studio";
  return subscribed
    ? { plan: next, action: "portal" as const, label: `Switch to ${PLAN_CATALOG[next].name}` }
    : { plan: next, action: "checkout" as const, label: `Upgrade to ${PLAN_CATALOG[next].name}` };
}

function ReturnNotice({
  returnState,
  confirmation,
  summary,
  onCheckAgain,
}: {
  returnState: PlansReturnState;
  confirmation: PlansConfirmation;
  summary: BillingSummary | null;
  /** Left out while the plan itself can't be shown: that message has its own Try again. */
  onCheckAgain?: () => void;
}) {
  if (!returnState) return null;
  if (returnState === "checkout_cancelled")
    return <InlineMessage>Checkout was cancelled. Nothing was charged.</InlineMessage>;
  if (returnState === "portal_updated") {
    const next = pendingPlan(summary);
    if (next)
      return (
        <InlineMessage>{`The plan change is saved. ${next.name} starts${next.date ? ` on ${next.date}` : " at the next renewal"}.`}</InlineMessage>
      );
    return (
      <InlineMessage>
        The plan change is saved. A larger plan’s credits appear here once the payment is confirmed; a smaller plan
        starts at the next renewal.
      </InlineMessage>
    );
  }
  // Only the billing summary says a plan is active. Until it does, nothing here claims the payment went through.
  const active = summary?.subscription ? PLAN_CATALOG[summary.subscription.planId as PlanId] : null;
  if (active)
    return (
      <InlineMessage tone="positive">{`Thank you. This workspace’s ${active.name} plan is active.`}</InlineMessage>
    );
  if (confirmation === "waiting")
    return (
      <InlineMessage tone="positive">
        Thank you. Your payment is being confirmed. The new plan and credits appear here within a few minutes.
      </InlineMessage>
    );
  return (
    <InlineMessage
      actions={
        onCheckAgain ? (
          <Button size="sm" icon="rotate-ccw" onClick={onCheckAgain}>
            Check again
          </Button>
        ) : undefined
      }
    >
      Your payment is still being confirmed, so this workspace’s plan and credits haven’t changed yet. This can take a
      few minutes.
    </InlineMessage>
  );
}

function CurrentPlan({ summary, plan, monthly }: { summary: BillingSummary; plan: PlanId; monthly: number }) {
  const subscription = summary.subscription;
  const workspace = summaryWorkspace(summary);
  const date = renewalDate(subscription?.currentPeriodEnd ?? summary.periodEnd);
  const next = pendingPlan(summary);
  let detail: string | null;
  if (subscription?.status === "past_due") detail = null;
  else if (subscription?.cancelAtPeriodEnd)
    detail = `This workspace’s plan ends${date ? ` on ${date}` : ""}. It returns to Free after that.`;
  else if (next)
    detail = `This workspace changes to ${next.name}${date ? ` on ${date}` : " at the next renewal"}, with ${credits(next.monthly)} new credits.`;
  else if (subscription)
    detail = `This workspace’s plan renews${date ? ` on ${date}` : ""} with ${credits(monthly)} new credits.`;
  else if (monthly === 0) detail = `No new credits arrive on Free. ${NO_FREE_ALLOWANCE}`;
  else detail = date ? `New credits arrive on ${date}.` : "New credits arrive next month.";
  return (
    <section className="e-card e-card--pad plans-summary" aria-label="This workspace’s plan and credits">
      <div className="plans-summary__stats">
        <div className="e-stat">
          <span className="e-stat__label">Plan</span>
          <strong className="e-stat__value">{PLAN_CATALOG[plan].name}</strong>
        </div>
        <div className="e-stat">
          <span className="e-stat__label">Credits left this month</span>
          <strong className="e-stat__value">{credits(summary.balance)}</strong>
        </div>
        {summary.workspace && (
          <div className="e-stat">
            <span className="e-stat__label">People</span>
            <strong className="e-stat__value">
              {`${workspace.memberCount.toLocaleString("en-US")} of ${workspace.maxMembers.toLocaleString("en-US")}`}
            </strong>
          </div>
        )}
      </div>
      {detail && <p className="plans-summary__detail">{detail}</p>}
    </section>
  );
}

type GridView =
  | { kind: "signed_out" }
  | { kind: "loading" }
  | { kind: "unavailable" }
  | {
      kind: "owned";
      summary: BillingSummary;
      plan: PlanId;
      /** The reader owns the workspace and may change its plan; a member sees the plans without actions. */
      manage: boolean;
      busy: Attempt | null;
      onChoose: (plan: PlanId, action: PlanChoice) => void;
    };

function PlanGrid({ view }: { view: GridView }) {
  const owned = view.kind === "owned" ? view : null;
  const current = owned?.plan ?? null;
  // A recommendation is for someone who can choose: a visitor, or the owner of a workspace on Free.
  const showRecommended = view.kind === "signed_out" || (current === "free" && owned?.manage === true);
  return (
    <ul className="plans-grid" aria-label="Plans">
      {ORDER.map((id) => {
        const catalog = PLAN_CATALOG[id];
        const monthly = owned ? workspaceMonthlyCredits(owned.summary, id) : monthlyCredits(null, id);
        const people = owned ? planMaxMembers(owned.summary, id) : PLAN_MAX_MEMBERS[id];
        const isCurrent = current === id;
        return (
          <li key={id} className="e-card e-card--pad e-plan plans-card" data-selected={isCurrent || undefined}>
            <header className="plans-card__head">
              <h2>{catalog.name}</h2>
              {isCurrent ? (
                <span className="e-badge">
                  <Icon name="check" size="sm" />
                  Current plan
                </span>
              ) : showRecommended && id === RECOMMENDED ? (
                <span className="e-badge">Recommended</span>
              ) : null}
            </header>
            <p className="e-plan__price">
              {formatMonthlyPrice(catalog.monthlyPriceCents)} <small>USD a month</small>
            </p>
            <div className="plans-card__includes">
              <p className="plans-card__credits">
                {monthly === 0 ? (
                  <>No monthly credits in this workspace</>
                ) : (
                  <>
                    <strong>{monthly.toLocaleString("en-US")}</strong> credits every month
                  </>
                )}
              </p>
              <p className="plans-card__people">{peopleText(people)}</p>
            </div>
            <PlanAction id={id} view={view} />
          </li>
        );
      })}
    </ul>
  );
}

function PlanAction({ id, view }: { id: PlanId; view: GridView }) {
  const name = PLAN_CATALOG[id].name;
  if (view.kind === "signed_out")
    return (
      <div className="plans-card__actions">
        <ButtonLink variant={id === RECOMMENDED ? "primary" : "secondary"} block href="/sign-up">
          {id === "free" ? "Create free account" : `Create account to choose ${name}`}
        </ButtonLink>
      </div>
    );
  if (view.kind === "loading")
    return id === "free" ? null : (
      <div className="plans-card__actions">
        <Skeleton shape="block" />
      </div>
    );
  if (view.kind === "unavailable") return null;

  const { summary, plan, manage, busy, onChoose } = view;
  const subscription = summary.subscription;
  const pending = (action: PlanChoice) => busy?.plan === id && busy.action === action;
  const blocked = (action: PlanChoice) => busy !== null && !pending(action);
  const action = (choice: PlanChoice, label: string, variant: "primary" | "secondary" | "quiet") => (
    <Button
      variant={variant}
      block
      loading={pending(choice)}
      disabled={blocked(choice)}
      onClick={() => onChoose(id, choice)}
    >
      {label}
    </Button>
  );

  if (id === "free") {
    if (!subscription) return null;
    const paid = PLAN_CATALOG[plan].name;
    return (
      <p className="plans-card__note">
        {subscription.cancelAtPeriodEnd
          ? "This workspace returns to Free when the month paid for ends."
          : `If ${paid} is cancelled, this workspace returns to Free when the month paid for ends.`}
      </p>
    );
  }
  // A member sees the plans as they are; only the owner changes them.
  if (!manage) {
    const next = pendingPlan(summary);
    return next?.id === id ? (
      <p className="plans-card__note">{`Starts${next.date ? ` on ${next.date}` : " at the next renewal"}.`}</p>
    ) : null;
  }
  if (subscription && plan === id)
    return (
      <div className="plans-card__actions">
        {action("portal", "Manage plan", "secondary")}
        {!subscription.cancelAtPeriodEnd && action("cancel", "Cancel plan", "quiet")}
      </div>
    );
  const next = pendingPlan(summary);
  if (next?.id === id)
    return (
      <p className="plans-card__note">
        {`Starts${next.date ? ` on ${next.date}` : " at the next renewal"}. To keep ${PLAN_CATALOG[plan].name}, use Manage plan.`}
      </p>
    );
  if (subscription)
    return <div className="plans-card__actions">{action("portal", `Switch to ${name}`, "secondary")}</div>;
  return (
    <div className="plans-card__actions">
      {action("checkout", `Upgrade to ${name}`, id === RECOMMENDED ? "primary" : "secondary")}
    </div>
  );
}

function CreditPrices() {
  return (
    <section className="plans-prices" aria-labelledby="plans-prices-title">
      <table className="e-table e-table--stack">
        <caption id="plans-prices-title">What a credit buys</caption>
        <thead>
          <tr>
            <th scope="col">Step</th>
            <th scope="col">What you get</th>
            <th scope="col" className="is-num">
              Credits
            </th>
          </tr>
        </thead>
        <tbody>
          {STEP_CREDITS.map((row) => (
            <tr key={`${row.step}:${row.delivers}`}>
              <td data-label="Step">{row.step}</td>
              <td data-label="What you get">{row.delivers}</td>
              <td data-label="Credits" className="is-num">
                {row.credits}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="plans-prices__note">
        A complete brand with every step done once uses {COMPLETE_BRAND_CREDITS} credits, or{" "}
        {COMPLETE_BRAND_CREDITS_REQUIRED} without a slogan. Credits pay only for what is delivered: a step that fails
        gives its credits back. Unused credits don’t carry over to the next month.
      </p>
    </section>
  );
}
