"use client";

import Link from "next/link";
import { type ReactNode, useId, useSyncExternalStore } from "react";
import { MediaFrame } from "@/components/ui/media-frame";
import { Skeleton } from "@/components/ui/feedback";
import { JOURNEY, projectJourneyMark, type JourneyNext } from "@/domain/journey";
import { projectStrategyHref } from "@/domain/project-handoff";
import { UNTITLED_BRAND_TITLE } from "@/domain/projects";
import { useAccountSession, type VerifiedAccount } from "./account-session";
import { needsStrategyRecovery } from "./account-draft-memory";
import type { LifecycleProject } from "./project-deletion-client";
import { useProjectCardPreview } from "./use-project-card-preview";
import styles from "./project-card.module.css";

/** A placeholder in the card's exact shape, used while a card or a whole list loads. */
function SkeletonContent() {
  return (
    <>
      <div className="e-card__media" aria-hidden="true">
        <Skeleton shape="block" className={styles.fill} />
      </div>
      <div className="e-card__body" aria-hidden="true">
        <Skeleton shape="title" width={60} />
        <Skeleton shape="line" width={80} />
      </div>
    </>
  );
}

/** Placeholder cards while the project list loads; announced once by the caller. */
export function ProjectCardSkeletons({ count }: { count: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="e-card project-card-skeleton">
          <SkeletonContent />
        </div>
      ))}
    </>
  );
}

/** The four steps of the brand at card size, with their sentence beside them. */
function JourneyProgress({ id, next, sentence }: { id: string; next: JourneyNext | null; sentence: string }) {
  const mark = projectJourneyMark(next);
  const step = mark?.current ? JOURNEY.findIndex((item) => item.id === mark.current) : -1;
  return (
    <div className={styles.progress}>
      {mark && (
        <span
          className="e-journey"
          role="img"
          aria-label={
            step < 0
              ? `All ${JOURNEY.length} steps complete`
              : `Step ${step + 1} of ${JOURNEY.length}: ${JOURNEY[step]!.label}`
          }
        >
          {mark.states.map((state, index) => (
            <span key={JOURNEY[index]!.id} className="e-journey__step" data-state={state} />
          ))}
        </span>
      )}
      <span id={id} className={`e-card__next ${styles.sentence}`}>
        {sentence}
      </span>
    </div>
  );
}

/** Home and Projects share one card: the chosen logo (or the name set in type) on top, then the name, the options
 * menu, and the journey mark with the next step (a deleted card: its Restore button and deletion status). The whole
 * active card is one link, named by
 * the project's name and described by its step sentence, that opens the project at its next step. `actions` may use
 * the shown name, and calls `renamed` once Rename has saved a new revision so the card shows it at once. */
export function ProjectCard({
  project,
  account,
  headingLevel = 2,
  actions,
  deletionStatus,
  hidden = false,
}: {
  project: LifecycleProject;
  account: VerifiedAccount;
  headingLevel?: 2 | 3;
  actions: ReactNode | ((title: string, card: { renamed: (name: string, revision: number) => void }) => ReactNode);
  deletionStatus?: ReactNode;
  /** Kept mounted but not shown (a search that does not match it), so showing it again needs no new read. */
  hidden?: boolean;
}) {
  const deleted = project.deletion_state !== "active";
  const owned = project.owner_id === account.workspaceId;
  const { drafts } = useAccountSession();
  const sentenceId = useId();
  const recovering = useSyncExternalStore(
    drafts.subscribe,
    () => {
      const draft = drafts.get(project.id);
      return (
        draft?.ownerId === account.workspaceId &&
        draft.generation === account.generation &&
        needsStrategyRecovery(draft)
      );
    },
    () => false,
  );
  const { target, current, reading, preview, rejectImage, renamed } = useProjectCardPreview(
    account,
    project.id,
    project.current_revision,
    owned && !deleted,
    true,
  );
  if (!current || !owned) return null;
  const hook = headingLevel === 3 ? "home-brand-card" : "project-card";
  // Show the card's shape, not a placeholder name, until the saved project is read.
  if (reading && !preview)
    return (
      <article
        ref={target}
        className={`e-card ${hook}`}
        data-storage="account"
        data-project-id={project.id}
        aria-busy="true"
        hidden={hidden}
      >
        <SkeletonContent />
      </article>
    );

  const title = preview?.displayName || project.title;
  const artworkPending = reading && preview?.status === "loading";
  const stepPending = reading && !recovering && !preview?.action && !preview?.settled;
  const action = recovering
    ? { label: "Resume Strategy edits", href: projectStrategyHref(project.id) }
    : (preview?.action ?? { label: "Open project", href: `/brands/account/${project.id}` });
  // Only a verified next step draws the journey mark; the generic fallback says nothing about progress.
  const next = preview?.action ?? null;
  const ready = !recovering && Boolean(next?.finished);
  const Heading = headingLevel === 3 ? "h3" : "h2";
  const menu = typeof actions === "function" ? actions(title, { renamed }) : actions;
  const picture = artworkPending ? (
    <div className="e-card__media" aria-hidden="true">
      <Skeleton shape="block" className={styles.fill} />
    </div>
  ) : preview?.url ? (
    <div className={`e-card__media ${styles.logo}`} data-project-preview="selected-logo">
      {/* eslint-disable-next-line @next/next/no-img-element -- owner/hash-verified private object URL; no optimizer. */}
      <img
        src={preview.url}
        alt={`Saved selected logo${preview.name ? ` for ${preview.name}` : ""}`}
        onError={() => rejectImage(preview.url!)}
      />
    </div>
  ) : preview?.status === "unavailable" ? (
    <div className="e-card__media" data-project-preview="unavailable">
      <MediaFrame state="failed" failedText="Preview unavailable" className={styles.fill} />
    </div>
  ) : !preview?.displayName && project.title === UNTITLED_BRAND_TITLE && preview?.idea ? (
    // No name yet: the opening of the idea tells this brand from the other unnamed ones.
    <div className={`e-card__media ${styles.ideaMedia}`} data-project-preview="idea">
      <p className={styles.idea}>{preview.idea}</p>
    </div>
  ) : (
    <div className="e-card__media" data-project-preview="placeholder">
      <span className={styles.name} aria-hidden="true">
        {title}
      </span>
    </div>
  );

  if (deleted)
    return (
      <article
        ref={target}
        className={`e-card ${hook} project-card--deleted`}
        data-storage="account"
        data-project-id={project.id}
        hidden={hidden}
      >
        {picture}
        <div className="e-card__body">
          <div className={styles.row}>
            <Heading className="e-card__title e-card__title--two-line" title={title}>
              {title}
            </Heading>
            {menu}
          </div>
          {deletionStatus}
        </div>
      </article>
    );
  return (
    <article
      ref={target}
      className={`e-card e-card--interactive ${styles.card} ${hook}`}
      data-storage="account"
      data-project-id={project.id}
      aria-busy={artworkPending || stepPending || undefined}
      hidden={hidden}
    >
      {picture}
      <div className="e-card__body">
        <div className={styles.row}>
          <Heading className="e-card__title e-card__title--two-line" title={title}>
            <Link
              className="e-card__link"
              href={action.href}
              aria-describedby={stepPending ? undefined : sentenceId}
              translate="no"
            >
              {title}
            </Link>
          </Heading>
          {menu}
        </div>
        {stepPending ? (
          <Skeleton shape="line" width={80} className={styles.pendingStep} />
        ) : (
          <JourneyProgress
            id={sentenceId}
            next={recovering ? null : next}
            sentence={ready ? "Brand kit ready" : action.label}
          />
        )}
      </div>
    </article>
  );
}
