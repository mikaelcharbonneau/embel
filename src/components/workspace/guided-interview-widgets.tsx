"use client";

import { useId, type ReactNode } from "react";
import type { GuidedOption, GuidedReply, GuidedStage } from "@/domain/guided-interview";
import { competitorWebsiteSchema } from "@/domain/projects";
import { Button } from "@/components/ui/button";
import { ChoiceCard, ChoiceGroup } from "@/components/ui/choice";
import { EmptyState } from "@/components/ui/feedback";
import { Icon, type IconName } from "@/components/ui/icon";
import { CompetitorLogo } from "./competitor-logo";
import { withoutScoreScaleNote } from "./guided-interview-client";

type ChoiceReply = Extract<GuidedReply, { kind: "choices" }>;

/** The question each step asks, as its folded answer's "Change answer" names it when the asked question is gone. */
export const stageQuestions: Record<GuidedStage, string> = {
  competitors: "Which competitors should we keep in mind?",
  audience: "Who should the brand speak to first?",
  positioning: "Which positioning fits best?",
  personality: "Which personality feels right?",
  slogan: "Which slogan do you like?",
};
/** What a question with no options shows. */
const emptyStates: Record<GuidedStage, { icon: IconName; title: string }> = {
  competitors: { icon: "search", title: "No competitors yet" },
  audience: { icon: "user", title: "No audiences yet" },
  positioning: { icon: "layers", title: "No positioning yet" },
  personality: { icon: "type", title: "No personalities yet" },
  slogan: { icon: "type", title: "No slogans yet" },
};
function Tags({ items }: { items: readonly string[] }) {
  return (
    <span className="e-cluster guided-option__tags">
      {items.map((item, index) => (
        <span key={`${item}-${index}`} className="e-badge">
          {item}
        </span>
      ))}
    </span>
  );
}

/** What an audience needs, one per line. Needs are whole sentences, so they read as a list that wraps inside the
 * card, not as tags. */
function Needs({ items }: { items: readonly string[] }) {
  return (
    <span className="guided-option__needs">
      {items.map((item, index) => (
        <span key={`${item}-${index}`} className="guided-option__need">
          {item}
        </span>
      ))}
    </span>
  );
}

/** What a card shows beyond its title and description. Phrasing content only: it sits inside the card's label. */
function OptionDetails({ option }: { option: GuidedOption }) {
  if (option.stage === "audience")
    return option.payload.needs.length > 0 ? <Needs items={option.payload.needs} /> : null;
  if (option.stage === "positioning") return <Tags items={option.payload.leads} />;
  if (option.stage === "personality")
    return (
      <>
        {option.payload.traits.length > 0 && <Tags items={option.payload.traits} />}
        <span className="guided-option__tone">“{option.payload.toneExample}”</span>
      </>
    );
  return null;
}

/** A source's site, as people say it: "looka.com", not "www.looka.com" or a page title. */
function siteName(url: string) {
  return new URL(url).hostname.replace(/^www\./u, "");
}

/** Where a competitor was found: one link per site, named by the site, so a site never shows twice. */
function sourceSites(sources: readonly { url: string; title: string }[]) {
  const sites = new Map<string, { url: string; title: string }>();
  for (const source of sources) {
    if (!competitorWebsiteSchema.safeParse(source.url).success) continue;
    const site = siteName(source.url);
    if (!sites.has(site)) sites.set(site, source);
  }
  return [...sites].map(([site, source]) => ({ site, ...source }));
}

function OptionReferences({ option }: { option: GuidedOption }) {
  if (option.stage !== "competitors") return null;
  const website = competitorWebsiteSchema.safeParse(option.payload.url);
  const sources = sourceSites(option.payload.sources);
  if (!website.success && !sources.length) return null;
  return (
    <div className="e-cluster guided-option__references" role="group" aria-label={`References for ${option.label}`}>
      {website.success && (
        <a className="e-link e-link--standalone" href={website.data} target="_blank" rel="noopener noreferrer">
          Visit website
          <Icon name="external-link" size="sm" />
          <span className="e-sr"> for {option.label} (opens in a new tab)</span>
        </a>
      )}
      {sources.length > 0 && (
        <span className="guided-option__sources">
          <span className="e-muted">Found on</span>
          <ul className="e-cluster">
            {sources.map((source) => (
              <li key={source.site}>
                <a className="e-link" href={source.url} title={source.title} target="_blank" rel="noopener noreferrer">
                  {source.site}
                  <span className="e-sr"> (opens in a new tab)</span>
                </a>
              </li>
            ))}
          </ul>
        </span>
      )}
    </div>
  );
}

/** The most competitors one answer keeps (the conversation refuses more). */
export const COMPETITOR_LIMIT = 20;

export type GuidedChoicesProps = {
  reply: ChoiceReply;
  selectedIds: readonly string[];
  onSelectionChange: (ids: string[]) => void;
  disabled?: boolean;
  /** Add a competitor, Suggest more: secondary actions under the options. */
  additionalControls?: ReactNode;
  retainedOptions?: readonly GuidedOption[];
  /** Shows each competitor's site icon, fetched privately for this project. */
  projectId?: string;
};

/**
 * The options of the question on screen, attached to the reply box (`reply-question` blocks: the question, a hint
 * and the count, the options, then secondary actions). A single-choice question answers with its click (the caller
 * confirms it); several choices go into the reply box, and Send confirms them.
 */
export function GuidedChoices({
  reply,
  selectedIds,
  onSelectionChange,
  disabled = false,
  additionalControls,
  retainedOptions = [],
  projectId,
}: GuidedChoicesProps) {
  const id = useId();
  const single = reply.selectionMode === "single";
  const options = [...reply.options, ...retainedOptions];
  const selected = selectedOptions(reply, retainedOptions, selectedIds).map((option) => option.id);
  // A badge on every card says nothing; it marks recommendations only among others.
  const markRecommended = options.some((option) => !option.recommended);
  const competitors = reply.stage === "competitors";
  // The count is of the cards shown; the most competitors kept is said only once there are more cards than that.
  const capped = competitors && options.length > COMPETITOR_LIMIT;

  function select(optionId: string, checked: boolean) {
    if (disabled) return;
    if (single) {
      if (checked) onSelectionChange([optionId]);
      return;
    }
    onSelectionChange(
      checked
        ? [...selectedIds.filter((selectedId) => selectedId !== optionId), optionId]
        : selectedIds.filter((selectedId) => selectedId !== optionId),
    );
  }

  return (
    <>
      <div className="reply-question__head">
        <div className="reply-question__heading">
          <h2 className="reply-question__title" id={`${id}-title`}>
            {reply.question}
          </h2>
          <p className="reply-question__hint">
            {single
              ? "Choose one."
              : competitors
                ? "Choose any that apply, or add your own."
                : "Choose any that apply, then press Send."}
          </p>
        </div>
        {!single && options.length > 0 && (
          <span className="reply-question__meta">
            {capped
              ? `${selected.length} selected · up to ${COMPETITOR_LIMIT}`
              : `${selected.length} of ${options.length} selected`}
          </span>
        )}
      </div>
      <div className="reply-question__body">
        {options.length > 0 ? (
          <ChoiceGroup legend={reply.question} hideLegend className={`guided-choices guided-choices--${reply.stage}`}>
            {options.map((option) => {
              const card = (
                <ChoiceCard
                  key={option.id}
                  name={`${id}-choices`}
                  value={option.id}
                  multiple={!single}
                  checked={selected.includes(option.id)}
                  disabled={disabled}
                  leading={
                    projectId && option.stage === "competitors" ? (
                      <CompetitorLogo
                        projectId={projectId}
                        name={option.payload.name}
                        url={option.payload.url}
                        size={40}
                      />
                    ) : undefined
                  }
                  title={option.label}
                  badge={
                    option.recommended && markRecommended ? (
                      <span className="e-badge guided-option__recommended">Recommended</span>
                    ) : undefined
                  }
                  description={
                    option.stage === "positioning"
                      ? option.payload.statement
                      : option.stage === "personality"
                        ? withoutScoreScaleNote(option.description)
                        : option.description
                  }
                  onChange={(checked) => select(option.id, checked)}
                >
                  <OptionDetails option={option} />
                </ChoiceCard>
              );
              return competitors ? (
                <div key={option.id} className="guided-option">
                  {card}
                  <OptionReferences option={option} />
                </div>
              ) : (
                card
              );
            })}
          </ChoiceGroup>
        ) : (
          <EmptyState
            variant="results"
            icon={emptyStates[reply.stage].icon}
            title={emptyStates[reply.stage].title}
            text="You can reply in your own words below."
          />
        )}
      </div>
      {additionalControls ? <div className="reply-question__foot">{additionalControls}</div> : null}
    </>
  );
}

/** The options a selection refers to, in the order shown; stale ids are left out. */
export function selectedOptions(
  reply: ChoiceReply,
  retainedOptions: readonly GuidedOption[],
  selectedIds: readonly string[],
) {
  const chosen = [...reply.options, ...retainedOptions].filter((option) => selectedIds.includes(option.id));
  return reply.selectionMode === "single" ? chosen.slice(0, 1) : chosen;
}

/** A step of Strategy that is no longer confirmed although the conversation has moved past it. */
export type StrategyReviewStep = "brief" | Exclude<GuidedStage, "slogan">;
const reviewActions: Record<StrategyReviewStep, string> = {
  brief: "Edit brief",
  competitors: "Review competitors",
  audience: "Review audience",
  positioning: "Review positioning",
  personality: "Review personality",
};
/** Shown under the messages when Strategy has no confirmation although the conversation moved on: it says so and offers
 * the step to reopen, instead of waiting for a response nobody asked for. A brief edit used to cause this and no
 * longer does (owner decision, November 14, 2026); projects edited before that are still in this state. */
export function GuidedStrategyReview({
  step,
  disabled,
  onReview,
}: {
  step: StrategyReviewStep;
  disabled?: boolean;
  onReview: () => void;
}) {
  const title = "Your strategy needs another look";
  return (
    <section className="e-stack e-stack--lg conversation-step" aria-label={title}>
      <EmptyState
        variant="results"
        icon="rotate-ccw"
        title={title}
        action={
          <Button variant="primary" size="sm" disabled={disabled} onClick={onReview}>
            {reviewActions[step]}
          </Button>
        }
      />
    </section>
  );
}

/** One answer inside a folded group (Strategy, Voice), with its own Edit button. */
export function FoldedPart({
  label,
  answers,
  editLabel = "Change answer",
  editName,
  disabled,
  onEdit,
}: {
  label: string;
  answers: readonly string[];
  editLabel?: string;
  editName?: string;
  disabled?: boolean;
  onEdit: () => void;
}) {
  return (
    <div className="e-stack e-stack--xs conversation-folded__part">
      <span className="e-answer__question">{label}</span>
      <p>{answers.length ? answers.join(", ") : "Skipped"}</p>
      <div>
        <Button size="sm" disabled={disabled} aria-label={editName} onClick={onEdit}>
          {editLabel}
        </Button>
      </div>
    </div>
  );
}

/**
 * A finished step in the chat: one line with the step's name and its answer as badges. Opening it shows what was
 * decided and its Edit button; while it is folded its controls are out of the keyboard order.
 */
export function FoldedAnswer({
  id,
  label,
  answers,
  thumbnail,
  editLabel = "Change answer",
  editName,
  onEdit,
  editDisabled,
  open,
  onToggle,
  children,
}: {
  id?: string;
  label: string;
  /** An entry with `pending` stands for answers that are still being read: a quiet bar holds their place, so the
   * line never says "Skipped" about a step that was answered. */
  answers: readonly { text: string; icon?: IconName; pending?: boolean }[];
  thumbnail?: ReactNode;
  editLabel?: string;
  /** The Edit button's accessible name when the visible label is not enough. */
  editName?: string;
  onEdit?: () => void;
  editDisabled?: boolean;
  open?: boolean;
  onToggle?: (open: boolean) => void;
  children?: ReactNode;
}) {
  return (
    <details
      id={id}
      className="e-disclosure e-answer conversation-folded"
      open={open}
      onToggle={(event) => onToggle?.(event.currentTarget.open)}
    >
      <summary>
        <Icon name="chevron-right" className="e-disclosure__chevron" />
        <span className="e-answer__question">{label}</span>
        {thumbnail}
        {answers.length ? (
          answers.map((answer, index) =>
            answer.pending ? (
              <span key={`pending-${index}`} className="e-badge conversation-folded__pending" aria-hidden="true" />
            ) : (
              <span key={`${answer.text}-${index}`} className="e-badge">
                <Icon name={answer.icon ?? "check"} size="sm" />
                {answer.text}
              </span>
            ),
          )
        ) : (
          <span className="e-badge">Skipped</span>
        )}
      </summary>
      <div className="e-disclosure__content">
        {children}
        {onEdit && (
          <div>
            <Button size="sm" disabled={editDisabled} aria-label={editName} onClick={onEdit}>
              {editLabel}
            </Button>
          </div>
        )}
      </div>
    </details>
  );
}
