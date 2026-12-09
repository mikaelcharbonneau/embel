"use client";

import Link from "next/link";
import { useId, useState, type ReactNode } from "react";
import { DirectionTypeSample } from "./direction-type-sample";
import { Button, IconButton, Spinner } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/feedback";
import { Icon } from "@/components/ui/icon";
import { InlineMessage } from "@/components/ui/message";
import { MediaFrame } from "@/components/ui/media-frame";
import { arrivalProps, useArrivals } from "@/components/ui/arrivals";
import styles from "./visual-directions-view.module.css";

export type VisualDirectionCard = {
  id: string;
  title: string;
  summary?: string;
  swatches?: readonly { name: string; hex: string }[];
  sampleStyle?: { family: string; weight: number; style: string } | null;
  preview: ReactNode;
  selected?: boolean;
  stale?: boolean;
  pending?: boolean;
  disabledReason?: string;
  onChoose?: () => void;
  onDownload?: () => void;
  downloadBusy?: boolean;
};

export type VisualDirectionGeneration = {
  status: "idle" | "queued" | "running" | "stopping" | "partial" | "complete" | "failed" | "uncertain" | "cancelled";
  completed: number;
  error?: string | null;
  /** A quiet line about the round that is still working (updates are delayed): never an alert. */
  note?: string | null;
  /** What the error message offers: `null` for nothing (pressing would be refused again), an action of its
   * own (Try again for a Stop that couldn't be confirmed), or, when left out, Check availability. */
  errorAction?: { label: string; onClick(): void } | null;
  disabledReason?: string | null;
  /** The saved logo and directions are still being read for the first time. The controls are off as for any
   * `disabledReason`, but the reason and Check availability are not shown: they would appear above the boards for
   * a moment and push them down, then go (docs/layout-stability.md). */
  loading?: boolean;
  busy?: boolean;
  onGenerate?: () => void;
  onCheck?: () => void;
  onStop?: () => void;
};

export type VisualDirectionsViewProps = {
  brandName: string;
  logoPreview: ReactNode;
  backHref?: string;
  cards: readonly [VisualDirectionCard | null, VisualDirectionCard | null, VisualDirectionCard | null];
  generation: VisualDirectionGeneration;
  selectionCheck?: { busy: boolean; onCheck(): void };
  selectionError?: string | null;
  finalAction?: ReactNode;
  history?: ReactNode;
  /** In the project conversation, the step sits in the chat column instead of its own page frame. */
  variant?: "page" | "conversation";
  /** A Send-driven reply box moves the step on: the step hides its own message, Stop and Continue. */
  reply?: "inline" | "external";
  /** Credits in place (D-014, D-015): the Out-of-credits message or the 0-credits note, at More directions. */
  creditsNotice?: ReactNode;
};

const progressMessages: Record<VisualDirectionGeneration["status"], string | null> = {
  idle: null,
  queued: "Your directions are queued.",
  running: "Creating your directions…",
  stopping: "Stopping…",
  partial: "This set is incomplete.",
  complete: "Your directions are ready.",
  failed: "This set couldn’t finish.",
  uncertain: "Check the request before starting another.",
  cancelled: "Generation stopped.",
};

/**
 * Creative direction: three direction boards in one row, each with its name, palette swatches, the brand name in its
 * typeface and a real Choose button (decision 10: the design system's look marks the chosen one with the ring only).
 * Enlarge opens a larger view with previous, next and Choose this direction.
 * Presentation only. Callers supply verified previews, saved choices and request state.
 */
export function VisualDirectionsView({
  brandName,
  logoPreview,
  backHref,
  cards,
  generation,
  selectionCheck,
  selectionError,
  finalAction,
  history,
  variant = "page",
  reply = "inline",
  creditsNotice,
}: VisualDirectionsViewProps) {
  const titleId = useId(),
    reasonId = useId();
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const ready = cards.filter((card) => card !== null);
  const expanded = ready.find((card) => card.id === expandedId) ?? null;
  if (expandedId && !expanded) setExpandedId(null);
  const unresolved = ["queued", "running", "stopping", "uncertain"].includes(generation.status);
  const canGenerate = Boolean(generation.onGenerate && !generation.busy && !generation.disabledReason && !unresolved);
  const shownReason = generation.loading ? null : generation.disabledReason;
  const completed = Math.max(0, Math.min(3, Math.floor(generation.completed)));
  const comparing = ready.length > 0;
  // Directions that replace their placeholders while the person watches: their words fade in one after the other,
  // and each board keeps its own reveal as its picture loads. Saved directions are simply there.
  const arrivals = useArrivals(
    ready.map((card) => card.id),
    unresolved,
  );
  const finished = generation.status === "complete" && completed === 3;
  const progress = progressMessages[generation.status];
  const chosen = ready.find((card) => card.selected && !card.stale);
  const external = reply === "external";

  function choose(card: VisualDirectionCard) {
    if (!card.selected && !card.stale && !card.pending && !card.disabledReason) card.onChoose?.();
  }
  const heading =
    unresolved && !finished
      ? "Drawing your directions"
      : chosen
        ? "Your direction"
        : comparing
          ? "Choose the direction that feels right"
          : "Creative directions";
  // The count is said while directions are still coming or some are missing, not once all three are ready.
  const subtitle = unresolved || (comparing && completed < 3) ? `${completed} of 3 ready` : "";

  // In the project conversation the brand's name is the page's heading and the step is a second-level heading.
  const StepHeading = variant === "conversation" ? "h2" : "h1";
  return (
    <section
      className={variant === "conversation" ? styles.workspace : `${styles.page} ${styles.workspace}`}
      aria-labelledby={titleId}
    >
      <StepHeading className="sr-only" id={titleId} tabIndex={-1}>
        Creative direction
      </StepHeading>
      {!external && (
        <div className="guided-assistant-message identity-conversation-message">
          <p className="guided-assistant-copy">
            Here are three ways to bring {brandName} to life, each built on your chosen logo.
          </p>
          <section className={`identity-chosen-logo-row ${styles.chosenLogo}`} aria-label="Chosen logo">
            <div className="identity-chosen-logo">{logoPreview}</div>
            <span className={styles.chosenLogoLabel}>Your logo</span>
            {backHref && (
              <Link className="e-link" href={backHref}>
                Change logo
              </Link>
            )}
          </section>
        </div>
      )}

      <section className={styles.generation} aria-label="Creative directions">
        <header className={styles.header}>
          <div className="e-stack e-stack--xs">
            <h2 className={styles.title}>{heading}</h2>
            <p className="e-muted">
              {/* Its own element: "1 of 3 ready" is read as one status. */}
              <span>{subtitle}</span>
            </p>
          </div>
          <div className={styles.actions}>
            {/* With the reply box, progress is told in the chat; Check progress stays for an uncertain request. */}
            {progress && !finished && generation.onCheck && (!external || generation.status === "uncertain") && (
              <Button variant="quiet" disabled={generation.busy} onClick={generation.onCheck}>
                Check progress
              </Button>
            )}
            {!external && progress && !finished && unresolved && generation.onStop && (
              <Button disabled={generation.busy || generation.status === "stopping"} onClick={generation.onStop}>
                {generation.status === "stopping" ? "Stop requested" : "Stop generation"}
              </Button>
            )}
            {/* After a set that could not be drawn, Try again in the chat is the one way to start again. */}
            {!(external && !comparing && generation.status === "failed") && (
              <Button
                variant={comparing || finalAction || external ? "secondary" : "primary"}
                // Until the first read says whether directions exist, the button holds its place unseen with the
                // shorter of its two names: on a phone the longer one takes a row of its own, and showing it first
                // moved the button and everything under it when the answer arrived.
                className={generation.loading ? styles.unknown : undefined}
                disabled={!canGenerate}
                aria-describedby={shownReason ? reasonId : undefined}
                onClick={() => {
                  if (canGenerate) generation.onGenerate?.();
                }}
              >
                {generation.loading
                  ? "More directions"
                  : unresolved && !external
                    ? generation.status === "stopping"
                      ? "Stopping…"
                      : generation.status === "uncertain"
                        ? "Checking request…"
                        : "Creating directions…"
                    : generation.busy
                      ? "Please wait…"
                      : generation.status === "idle"
                        ? "Create three directions"
                        : "More directions"}
              </Button>
            )}
          </div>
        </header>
        {/* With the reply box the chat says what is happening and the heading what is chosen. */}
        {!external && (
          <div className={styles.messages} role="status" aria-live="polite">
            {progress && !finished && <span className="e-muted">{progress}</span>}
          </div>
        )}
        {shownReason && (
          <p id={reasonId} className="e-muted">
            {shownReason}
          </p>
        )}
        {creditsNotice}
        {generation.note && (
          <p className="e-muted" role="status">
            {generation.note}
          </p>
        )}
        {generation.error && (
          <InlineMessage
            tone="danger"
            actions={
              generation.errorAction ? (
                <Button icon="rotate-ccw" disabled={generation.busy} onClick={generation.errorAction.onClick}>
                  {generation.errorAction.label}
                </Button>
              ) : generation.errorAction !== null && (!progress || finished) && generation.onCheck ? (
                <Button icon="refresh-cw" disabled={generation.busy} onClick={generation.onCheck}>
                  Check availability
                </Button>
              ) : undefined
            }
          >
            {generation.error}
          </InlineMessage>
        )}
        {!generation.error && (!progress || finished) && generation.onCheck && shownReason && (
          <Button variant="quiet" disabled={generation.busy} onClick={generation.onCheck}>
            Check availability
          </Button>
        )}
        {selectionCheck && comparing && (
          <Button disabled={selectionCheck.busy} onClick={selectionCheck.onCheck}>
            {selectionCheck.busy ? "Checking saved choice…" : "Check saved choice"}
          </Button>
        )}
        {selectionError && <InlineMessage tone="warning">{selectionError}</InlineMessage>}

        {!comparing && !unresolved && generation.status !== "idle" ? (
          <EmptyState
            icon="palette"
            variant="results"
            headingLevel={3}
            title="No directions yet"
            text="They appear here when the boards are drawn."
          />
        ) : (
          <div className={styles.results}>
            <div className={`${styles.cards} e-grid-results`} aria-label="Direction comparison">
              {cards.map((card, index) =>
                card ? (
                  <DirectionCard
                    key={card.id}
                    card={card}
                    index={index}
                    arrival={arrivals.get(card.id)}
                    brandName={brandName}
                    loading={Boolean(generation.loading)}
                    onChoose={() => choose(card)}
                    onEnlarge={() => setExpandedId(card.id)}
                  />
                ) : (
                  <article
                    key={`empty-${index}`}
                    className="e-choice e-choice--image"
                    aria-label={`Direction ${index + 1}`}
                    aria-busy={unresolved || undefined}
                  >
                    <div className="e-media" data-state="loading" aria-hidden="true" />
                    <div className={styles.cardBody}>
                      <div className={styles.cardTop}>
                        <span className={styles.cardTitle}>Direction {index + 1}</span>
                        {unresolved ? (
                          <span className={styles.drawing}>
                            <Spinner /> Drawing
                          </span>
                        ) : null}
                      </div>
                      {!unresolved && generation.status !== "idle" && (
                        <p className="e-muted">No board for this direction.</p>
                      )}
                    </div>
                  </article>
                ),
              )}
            </div>
          </div>
        )}
      </section>

      {!external && finalAction && <div className={styles.footer}>{finalAction}</div>}
      {history}

      {expanded ? (
        <Dialog
          size="lg"
          media
          title={expanded.title}
          onClose={() => setExpandedId(null)}
          footer={
            <>
              <Button
                icon="chevron-left"
                disabled={ready.length < 2}
                onClick={() => {
                  const at = ready.indexOf(expanded);
                  setExpandedId(ready[(at - 1 + ready.length) % ready.length]!.id);
                }}
              >
                Previous
              </Button>
              <Button
                disabled={ready.length < 2}
                onClick={() => {
                  const at = ready.indexOf(expanded);
                  setExpandedId(ready[(at + 1) % ready.length]!.id);
                }}
              >
                Next
                <Icon name="chevron-right" size="sm" />
              </Button>
              <Button
                variant={expanded.selected ? "secondary" : "primary"}
                aria-pressed={Boolean(expanded.selected && !expanded.stale)}
                disabled={!expanded.onChoose || expanded.stale || expanded.pending || Boolean(expanded.disabledReason)}
                onClick={() => {
                  choose(expanded);
                  setExpandedId(null);
                }}
              >
                {expanded.selected && !expanded.stale ? "Chosen" : "Choose this direction"}
              </Button>
            </>
          }
        >
          <div className={styles.enlarged}>{expanded.preview}</div>
          {expanded.summary && <p className="e-muted">{expanded.summary}</p>}
        </Dialog>
      ) : null}
    </section>
  );
}

function DirectionCard({
  card,
  index,
  arrival,
  brandName,
  loading,
  onChoose,
  onEnlarge,
}: {
  card: VisualDirectionCard;
  index: number;
  /** Its place among the directions it arrived with, when it arrived while the person waited (`useArrivals`). */
  arrival?: number;
  brandName: string;
  /** The first read is still under way: Choose is off, and the reason is not said (see `generation.loading`). */
  loading: boolean;
  onChoose: () => void;
  onEnlarge: () => void;
}) {
  const titleId = useId();
  const selected = Boolean(card.selected && !card.stale);
  const blocked = !card.onChoose || card.stale || card.pending || Boolean(card.disabledReason);
  const arriving = arrivalProps(arrival);
  return (
    <article
      className="e-choice e-choice--image"
      data-selected={selected || undefined}
      aria-busy={card.pending || undefined}
      aria-label={`Direction ${index + 1}: ${card.title}`}
    >
      {/* The board keeps the simple blur reveal (decision 5: the drawing effect is for logo concepts only). */}
      <div className={`e-media ${styles.board}`}>{card.preview}</div>
      <span className="e-choice__enlarge">
        <IconButton
          icon="maximize-2"
          label={`Enlarge Direction ${index + 1}, ${card.title}`}
          variant="on-artwork"
          size="sm"
          onClick={onEnlarge}
        />
      </span>
      <div className={`${styles.cardBody}${arriving ? ` ${arriving.className}` : ""}`} style={arriving?.style}>
        <h3 className={styles.cardTitle} id={titleId}>
          {card.title}
        </h3>
        {!!card.swatches?.length && (
          <ul className={styles.swatches} aria-label="Color palette">
            {card.swatches.map(({ name, hex }, swatch) => (
              <li key={swatch} title={`${name} ${hex}`} style={{ backgroundColor: hex }}>
                <span className="sr-only">
                  {name} {hex}
                </span>
              </li>
            ))}
          </ul>
        )}
        {card.sampleStyle && <DirectionTypeSample style={card.sampleStyle} brandName={brandName} />}
        {card.stale && <p className="e-muted">Made for an earlier logo.</p>}
        {card.disabledReason && !card.stale && !loading && <p className="e-muted">{card.disabledReason}</p>}
        <div className={styles.cardActions}>
          <Button
            size="sm"
            aria-pressed={selected}
            aria-describedby={titleId}
            loading={card.pending}
            disabled={!selected && blocked && !card.pending}
            onClick={() => {
              if (!selected) onChoose();
            }}
          >
            {selected ? "Chosen" : "Choose"}
          </Button>
          {card.onDownload && (
            <Button size="sm" variant="quiet" disabled={card.downloadBusy} onClick={card.onDownload}>
              {card.downloadBusy ? "Preparing…" : "Download preview"}
            </Button>
          )}
        </div>
      </div>
    </article>
  );
}

/**
 * A finished brand (IMG-021): "Your brand" with the chosen direction's board large, marked as chosen by its ring,
 * and the chosen logo beside it. Change direction on the folded entry in the chat brings the three boards back.
 * Presentation only: callers supply verified previews.
 */
export function ChosenBrandView({
  title,
  board,
  enlarged,
  logo,
}: {
  /** The chosen direction's name ("Editorial Soft Shapes"). */
  title: string;
  board: ReactNode;
  /** The whole board for the larger view. */
  enlarged: ReactNode;
  logo: { url: string | null; failed: boolean };
}) {
  const titleId = useId();
  const [open, setOpen] = useState(false);
  return (
    <section className={styles.workspace} aria-labelledby={titleId}>
      <h2 className={styles.title} id={titleId} tabIndex={-1}>
        Your brand
      </h2>
      <div className={styles.brand}>
        <article className="e-choice e-choice--image" data-selected aria-label={`Chosen direction: ${title}`}>
          <div className={`e-media ${styles.board}`}>{board}</div>
          <span className="e-choice__enlarge">
            <IconButton
              icon="maximize-2"
              label={`Enlarge ${title}`}
              variant="on-artwork"
              size="sm"
              onClick={() => setOpen(true)}
            />
          </span>
          <div className={styles.brandFooter}>
            <span className={styles.cardTitle}>{title}</span>
          </div>
        </article>
        <div className={styles.brandLogo}>
          <MediaFrame
            ratio="16x9"
            contain
            inset
            src={logo.url ?? undefined}
            alt="Your logo"
            state={logo.url ? "loaded" : logo.failed ? "failed" : "loading"}
            failedText="Your logo couldn’t be shown. It is still saved."
          />
        </div>
      </div>
      {open ? (
        <Dialog size="lg" media title={title} onClose={() => setOpen(false)}>
          <div className={styles.enlarged}>{enlarged}</div>
        </Dialog>
      ) : null}
    </section>
  );
}
